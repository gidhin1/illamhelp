package com.illamhelp.api.health;

import jakarta.annotation.PreDestroy;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.LivenessState;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController {
  private final ApplicationAvailability availability;
  private final DataSource database;
  private final ScheduledExecutorService checks = Executors.newSingleThreadScheduledExecutor(
      Thread.ofPlatform().name("api-readiness").daemon().factory());
  private volatile boolean started;
  private volatile long lastDatabaseSuccess;

  public HealthController(ApplicationAvailability availability, DataSource database) {
    this.availability = availability;
    this.database = database;
  }

  @EventListener(ApplicationReadyEvent.class)
  void start() {
    started = true;
    checks.scheduleWithFixedDelay(this::checkDatabase, 0, 1, TimeUnit.SECONDS);
  }

  void checkDatabase() {
    try (var connection = database.getConnection()) {
      lastDatabaseSuccess = connection.isValid(1) ? System.nanoTime() : 0;
    } catch (SQLException | RuntimeException unavailable) {
      lastDatabaseSuccess = 0;
    }
  }

  @GetMapping("/health/startup")
  public ResponseEntity<HealthResponse> startup() { return response(started); }

  @GetMapping("/health/live")
  public ResponseEntity<HealthResponse> live() {
    return response(availability.getLivenessState() == LivenessState.CORRECT);
  }

  @GetMapping("/health")
  public ResponseEntity<HealthResponse> health() {
    long success = lastDatabaseSuccess;
    return response(availability.getReadinessState() == ReadinessState.ACCEPTING_TRAFFIC
        && success != 0 && System.nanoTime() - success < Duration.ofSeconds(4).toNanos());
  }

  private ResponseEntity<HealthResponse> response(boolean up) {
    return ResponseEntity.status(up ? 200 : 503).cacheControl(CacheControl.noStore()).body(
        new HealthResponse(up ? "ok" : "error", "illamhelp-api", Instant.now().toString(), up ? "UP" : "DOWN"));
  }

  @PreDestroy
  void stop() { checks.shutdownNow(); }

  public record HealthResponse(String status, String service, String timestamp, String dependencyStatus) {}
}
