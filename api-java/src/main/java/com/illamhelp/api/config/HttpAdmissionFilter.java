package com.illamhelp.api.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.illamhelp.api.common.ApiExceptionHandler.ApiErrorPayload;
import org.springframework.http.HttpStatus;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.springframework.core.annotation.Order;
import org.springframework.core.Ordered;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 20)
class HttpAdmissionFilter extends OncePerRequestFilter {
  private static final ObjectMapper ERRORS = new ObjectMapper();
  static final int MAX_BYTES = 256 * 1024;
  private final RequestCapacity capacity;

  HttpAdmissionFilter(RequestCapacity capacity) { this.capacity = capacity; }

  @Override
  protected boolean shouldNotFilter(HttpServletRequest request) {
    String path = request.getRequestURI();
    return "GET".equals(request.getMethod()) && (path.equals("/api/health")
        || path.equals("/api/health/live") || path.equals("/api/health/startup"));
  }

  @Override
  protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    long length = request.getContentLengthLong();
    if (length > MAX_BYTES) {
      oversized(response);
      return;
    }
    var lane = capacity.httpLane(request.getMethod(), request.getRequestURI());
    if (!capacity.acquire(lane, "http")) {
      busy(response);
      return;
    }
    try {
      if (length < 0) {
        byte[] bytes = request.getInputStream().readNBytes(MAX_BYTES + 1);
        if (bytes.length > MAX_BYTES) {
          oversized(response);
          return;
        }
        request = new BufferedRequest(request, bytes);
      }
      chain.doFilter(request, response);
    } catch (org.springframework.dao.DataAccessResourceFailureException |
             org.springframework.transaction.CannotCreateTransactionException |
             org.springframework.dao.QueryTimeoutException failure) {
      // Authorization also reads the database before MVC exception handling starts.
      if (response.isCommitted()) throw failure;
      busy(response);
    } finally {
      capacity.release(lane);
    }
  }

  private static void busy(HttpServletResponse response) throws IOException {
    response.setHeader("Retry-After", "1");
    error(response, 503, "SERVICE_BUSY", "The service is busy. Try again shortly.");
  }

  private static void oversized(HttpServletResponse response) throws IOException {
    error(response, 413, "REQUEST_TOO_LARGE", "The request is too large. Reduce its size and try again.");
  }

  static void error(HttpServletResponse response, int status, String code, String message) throws IOException {
    response.setStatus(status);
    response.setContentType("application/json");
    response.setHeader("Cache-Control", "no-store");
    response.getWriter().write(ERRORS.writeValueAsString(
        new ApiErrorPayload(status, message, HttpStatus.valueOf(status).getReasonPhrase(), code)));
  }

  /** The MVC API accepts synchronous JSON. Unknown-length bodies are bounded before deserialization. */
  private static final class BufferedRequest extends HttpServletRequestWrapper {
    private final byte[] bytes;
    BufferedRequest(HttpServletRequest request, byte[] bytes) { super(request); this.bytes = bytes; }
    @Override public int getContentLength() { return bytes.length; }
    @Override public long getContentLengthLong() { return bytes.length; }
    @Override public BufferedReader getReader() {
      return new BufferedReader(new InputStreamReader(getInputStream(), StandardCharsets.UTF_8));
    }
    @Override public ServletInputStream getInputStream() {
      var input = new ByteArrayInputStream(bytes);
      return new ServletInputStream() {
        @Override public int read() { return input.read(); }
        @Override public int read(byte[] b, int off, int len) { return input.read(b, off, len); }
        @Override public boolean isFinished() { return input.available() == 0; }
        @Override public boolean isReady() { return true; }
        @Override public void setReadListener(ReadListener listener) { throw new UnsupportedOperationException(); }
      };
    }
  }
}
