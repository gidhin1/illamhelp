package com.illamhelp.api.profiles;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Check involvement only inside staff operations. Intake never resolves a supplied reference. */
@Component
final class SafetyConflicts {
  record Subject(String type, String value) {
    @Override public String toString() { return "Private report reference"; }
  }

  private final JdbcClient db;

  SafetyConflicts(JdbcClient db) {
    this.db = db;
  }

  Set<Subject> involved(UUID staff, List<Subject> references) {
    Set<Subject> blocked = new HashSet<>();
    if (references.isEmpty()) return blocked;
    String name = db.sql("SELECT username FROM users WHERE id=?").param(staff).query(String.class).single();
    var objects = new HashSet<UUID>();
    for (var ref : references) {
      if ("member".equals(ref.type())) {
        if (name.equalsIgnoreCase(ref.value())) blocked.add(ref);
      } else {
        objects.add(UUID.fromString(ref.value()));
      }
    }
    if (objects.isEmpty()) return blocked;
    // Only the supplied, bounded set. A missing object must not prevent handling a report.
    var ids = db.sql("""
        SELECT id FROM jobs WHERE id IN (:objects) AND :staff IN (seeker_user_id,assigned_provider_user_id)
        UNION ALL
        SELECT job_id FROM job_applications WHERE job_id IN (:objects) AND provider_user_id=:staff
        UNION ALL
        SELECT m.id FROM media_assets m LEFT JOIN jobs j ON j.id=m.job_id
          WHERE m.id IN (:objects) AND :staff IN (m.owner_user_id,m.profile_user_id,j.seeker_user_id,j.assigned_provider_user_id)
        UNION ALL
        SELECT m.id FROM media_assets m JOIN job_applications a ON a.job_id=m.job_id
          WHERE m.id IN (:objects) AND a.provider_user_id=:staff
        UNION ALL
        SELECT id FROM connections WHERE id IN (:objects) AND :staff IN (user_a_id,user_b_id)
        UNION ALL
        SELECT invitation_id FROM connections WHERE invitation_id IN (:objects) AND :staff IN (user_a_id,user_b_id)
        UNION ALL
        SELECT r.invitation_id FROM retired_invitation_references r JOIN connections c ON c.id=r.connection_id
          WHERE r.invitation_id IN (:objects) AND :staff IN (c.user_a_id,c.user_b_id)
        UNION ALL
        SELECT a.id FROM job_applications a JOIN jobs j ON j.id=a.job_id
          WHERE a.id IN (:objects) AND :staff IN (a.provider_user_id,j.seeker_user_id)
        """).param("staff", staff).param("objects", objects).query(UUID.class).list();
    var involved = new HashSet<>(ids);
    for (var ref : references) {
      if (!"member".equals(ref.type()) && involved.contains(UUID.fromString(ref.value()))) blocked.add(ref);
    }
    return blocked;
  }
}
