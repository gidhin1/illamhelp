package com.illamhelp.api.health;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import java.sql.Connection;
import java.sql.SQLException;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.boot.availability.*;

class HealthControllerTest {
  @Test void separatesStartupLivenessAndCachedReadiness() throws Exception {
    var availability = mock(ApplicationAvailability.class);
    var db = mock(DataSource.class);
    var conn = mock(Connection.class);
    var health = new HealthController(availability,db);
    when(availability.getLivenessState()).thenReturn(LivenessState.CORRECT);
    when(availability.getReadinessState()).thenReturn(ReadinessState.ACCEPTING_TRAFFIC);
    assertThat(health.startup().getStatusCode().value()).isEqualTo(503);
    assertThat(health.live().getStatusCode().value()).isEqualTo(200);
    assertThat(health.health().getStatusCode().value()).isEqualTo(503);
    verifyNoInteractions(db);
    when(db.getConnection()).thenReturn(conn).thenThrow(new SQLException());
    when(conn.isValid(1)).thenReturn(true);
    health.checkDatabase();
    assertThat(health.health().getBody().dependencyStatus()).isEqualTo("UP");
    when(availability.getReadinessState()).thenReturn(ReadinessState.REFUSING_TRAFFIC);
    assertThat(health.health().getStatusCode().value()).isEqualTo(503);
    health.checkDatabase();
    when(availability.getReadinessState()).thenReturn(ReadinessState.ACCEPTING_TRAFFIC);
    assertThat(health.health().getBody().dependencyStatus()).isEqualTo("DOWN");
    health.start();
    assertThat(health.startup().getStatusCode().value()).isEqualTo(200);
    health.stop();
  }
}
