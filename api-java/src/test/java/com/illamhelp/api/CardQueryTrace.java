package com.illamhelp.api;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.web.filter.OncePerRequestFilter;

/** Counts application JDBC executions on a single synchronous test request, including JPA permission reads. */
@TestConfiguration(proxyBeanMethods = false)
public class CardQueryTrace {
  public static final String HEADER = "X-Test-Card-Trace";
  private static final ThreadLocal<Counts> active = new ThreadLocal<>();

  public record Sample(HttpResponse<String> response, int reads, int setup, int other) {}

  @FunctionalInterface
  public interface Request {
    HttpResponse<String> send(String id) throws Exception;
  }

  @Bean Recorder cardQueryRecorder() { return new Recorder(); }

  // Start before Spring Security. The client can finish reading the body before the filter unwinds.
  @Order(Ordered.HIGHEST_PRECEDENCE)
  public static final class Recorder extends OncePerRequestFilter {
    private final ConcurrentHashMap<String, CompletableFuture<Counts>> pending = new ConcurrentHashMap<>();

    public Sample capture(Request request) throws Exception {
      String id = UUID.randomUUID().toString();
      var result = new CompletableFuture<Counts>();
      pending.put(id, result);
      try {
        var response = request.send(id);
        var counts = result.get(5, TimeUnit.SECONDS);
        return new Sample(response, counts.reads, counts.setup, counts.other);
      } finally {
        pending.remove(id);
      }
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
        FilterChain chain) throws ServletException, IOException {
      String id = request.getHeader(HEADER);
      var result = id == null ? null : pending.remove(id);
      if (result == null) {
        chain.doFilter(request, response);
        return;
      }
      var counts = new Counts();
      active.set(counts);
      try {
        chain.doFilter(request, response);
      } finally {
        active.remove();
        if (request.isAsyncStarted()) result.completeExceptionally(new IllegalStateException("Async card request"));
        else result.complete(counts);
      }
    }
  }

  @Bean static BeanPostProcessor traceCardDataSource() {
    return new BeanPostProcessor() {
      @Override public Object postProcessAfterInitialization(Object bean, String name) {
        if (!(bean instanceof DataSource source)) return bean;
        return new DelegatingDataSource(source) {
          @Override public Connection getConnection() throws SQLException {
            return trace(super.getConnection());
          }
          @Override public Connection getConnection(String user, String password) throws SQLException {
            return trace(super.getConnection(user, password));
          }
        };
      }
    };
  }

  private static final class Counts {
    int reads, setup, other;
  }

  private enum Kind { READ, SETUP, OTHER }
  private static final Pattern READ = Pattern.compile("(?i)^\\s*(SELECT|WITH)\\b");
  private static final Pattern WRITE = Pattern.compile("(?i)\\b(INSERT|UPDATE|DELETE|MERGE)\\b");

  // Classify at preparation time without retaining text or bind values. Plain statements pass SQL at execution.
  private static Kind kind(Object[] args) {
    if (args == null || args.length == 0 || !(args[0] instanceof String sql)) return Kind.OTHER;
    if (sql.stripLeading().startsWith("SET LOCAL statement_timeout")) return Kind.SETUP;
    return READ.matcher(sql).find() && !WRITE.matcher(sql).find() ? Kind.READ : Kind.OTHER;
  }

  private static Connection trace(Connection connection) {
    Counts counts = active.get();
    if (counts == null) return connection;
    var loader = Connection.class.getClassLoader();
    return (Connection) Proxy.newProxyInstance(loader, new Class<?>[]{Connection.class}, (proxy, method, args) -> {
      Object value = invoke(connection, method, args);
      if (!Statement.class.isAssignableFrom(method.getReturnType())) return value;
      Kind prepared = kind(args);
      return Proxy.newProxyInstance(loader, new Class<?>[]{method.getReturnType()}, (p, operation, params) -> {
        if (operation.getName().startsWith("execute")) {
          Kind execution = operation.getName().endsWith("Batch") ? Kind.OTHER : params == null ? prepared : kind(params);
          switch (execution) {
            case READ -> counts.reads++;
            case SETUP -> counts.setup++;
            case OTHER -> counts.other++;
          }
        }
        return invoke(value, operation, params);
      });
    });
  }

  private static Object invoke(Object target, Method method, Object[] args) throws Throwable {
    try {
      return method.invoke(target, args);
    } catch (InvocationTargetException ex) {
      throw ex.getCause();
    }
  }
}
