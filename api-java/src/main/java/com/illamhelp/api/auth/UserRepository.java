package com.illamhelp.api.auth;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface UserRepository extends JpaRepository<UserEntity, UUID> {
  Optional<UserEntity> findByUsernameIgnoreCase(String username);

  @Query(value = """
      SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(cast(:userId AS text), 41))
      """, nativeQuery = true)
  int lockIdentity(@Param("userId") UUID userId);

  @Query(value = """
      SELECT EXISTS (
        SELECT 1 FROM account_deletions
        WHERE subject_hash = encode(digest(cast(:userId AS text), 'sha256'), 'hex')
      )
      """, nativeQuery = true)
  boolean isDeleted(@Param("userId") UUID userId);

  @Query(value = """
      SELECT EXISTS (
        SELECT FROM users u JOIN profiles p ON p.user_id=u.id
        WHERE u.id=:id AND u.role IN ('both','seeker','provider')
          AND NOT EXISTS (SELECT FROM account_deletions WHERE subject_hash=encode(digest(cast(:id AS text),'sha256'),'hex'))
          AND EXISTS (SELECT FROM policy_acceptances WHERE user_id=u.id AND document_type='terms' AND version=:terms)
          AND EXISTS (SELECT FROM policy_acceptances WHERE user_id=u.id AND document_type='privacy_policy' AND version=:privacy)
      )
      """, nativeQuery = true)
  boolean activeMember(@Param("id") UUID id, @Param("terms") String terms, @Param("privacy") String privacy);

  @Query(value = """
      SELECT EXISTS (SELECT FROM users WHERE id=:id AND cast(role AS text)=:role
        AND NOT EXISTS (SELECT FROM account_deletions WHERE subject_hash=encode(digest(cast(:id AS text),'sha256'),'hex')))
      """, nativeQuery = true)
  boolean activeStaff(@Param("id") UUID id, @Param("role") String role);

  @Query(value = """
      SELECT cast(role AS text) FROM users WHERE id=:id
        AND NOT EXISTS (SELECT FROM account_deletions WHERE subject_hash=encode(digest(cast(:id AS text),'sha256'),'hex'))
      FOR SHARE
      """, nativeQuery = true)
  String lockStaffRole(@Param("id") UUID id);

  @Query(value = "SELECT duty FROM staff_review_grants WHERE user_id=:id ORDER BY duty FOR SHARE", nativeQuery = true)
  java.util.List<String> lockReviewDuties(@Param("id") UUID id);

  @Modifying
  @Query(value = "INSERT INTO users (id,role,username) VALUES (:id,'pending_email',:name) ON CONFLICT DO NOTHING", nativeQuery = true)
  int reserveMember(@Param("id") UUID id, @Param("name") String name);

  @Query(value = "SELECT EXISTS (SELECT FROM users WHERE id=:id AND role='pending_email')", nativeQuery = true)
  boolean pendingEmail(@Param("id") UUID id);

  @Modifying
  @Query(value = "UPDATE users SET role='both',updated_at=now() WHERE id=:id AND role='pending_email'", nativeQuery = true)
  int confirmMember(@Param("id") UUID id);

  @Modifying
  @Query(value = """
      INSERT INTO users (id, role, username)
      VALUES (:userId, 'both', :username)
      ON CONFLICT DO NOTHING
      """, nativeQuery = true)
  int createMemberIfAbsent(@Param("userId") UUID userId, @Param("username") String username);

  @Query(value = "SELECT * FROM users WHERE id = :userId FOR UPDATE", nativeQuery = true)
  Optional<UserEntity> lockMember(@Param("userId") UUID userId);

  @Modifying
  @Query(value = """
      INSERT INTO users (id, role, username)
      VALUES (:userId, cast(:role as user_role), :username)
      ON CONFLICT DO NOTHING
      """, nativeQuery = true)
  int createStaffIfAbsent(@Param("userId") UUID userId, @Param("role") String role, @Param("username") String username);
}
