package com.illamhelp.api.profiles;

import com.illamhelp.api.common.ApiException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Locale;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;

/** A separate encryption domain per purpose and authenticated context per field. */
final class ProfileContacts {
  private static final int NONCE_BYTES = 12;
  private static final int TAG_BITS = 128;
  private static final SecureRandom RANDOM = new SecureRandom();
  private final SecretKeySpec key;

  ProfileContacts(String material) {
    this(material, "illamhelp/profile-contacts");
  }

  static ProfileContacts forReports(String material) {
    return new ProfileContacts(material, "illamhelp/safety-reports");
  }

  private ProfileContacts(String material, String purpose) {
    if (material == null || material.strip().length() < 16) {
      throw new IllegalStateException("PROFILE_PII_ENCRYPTION_KEY is required and must be at least 16 characters");
    }
    try {
      var digest = MessageDigest.getInstance("SHA-256");
      digest.update((purpose + "\0").getBytes(StandardCharsets.UTF_8));
      key = new SecretKeySpec(digest.digest(material.getBytes(StandardCharsets.UTF_8)), "AES");
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Unable to configure contact protection", e);
    }
  }

  private Cipher cipher(int operation, String owner, String field, byte[] nonce) throws GeneralSecurityException {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(operation, key, new GCMParameterSpec(TAG_BITS, nonce, 0, NONCE_BYTES));
    cipher.updateAAD((owner.toLowerCase(Locale.ROOT) + "\0" + field).getBytes(StandardCharsets.UTF_8));
    return cipher;
  }

  byte[] encrypt(String owner, String field, String value) {
    if (value == null || value.isBlank()) return null;
    byte[] bytes = value.strip().getBytes(StandardCharsets.UTF_8);
    try {
      byte[] nonce = new byte[NONCE_BYTES];
      RANDOM.nextBytes(nonce);
      byte[] sealed = cipher(Cipher.ENCRYPT_MODE, owner, field, nonce).doFinal(bytes);
      return ByteBuffer.allocate(nonce.length + sealed.length).put(nonce).put(sealed).array();
    } catch (GeneralSecurityException e) {
      throw unavailable();
    } finally {
      Arrays.fill(bytes, (byte) 0);
    }
  }

  String decrypt(String owner, String field, byte[] sealed) {
    if (sealed == null) return null;
    if (sealed.length <= NONCE_BYTES + TAG_BITS / 8) throw unavailable();
    try {
      byte[] bytes = cipher(Cipher.DECRYPT_MODE, owner, field, sealed)
          .doFinal(sealed, NONCE_BYTES, sealed.length - NONCE_BYTES);
      try {
        return new String(bytes, StandardCharsets.UTF_8);
      } finally {
        Arrays.fill(bytes, (byte) 0);
      }
    } catch (GeneralSecurityException e) {
      throw unavailable();
    }
  }

  private static ApiException unavailable() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
        "Contact details are temporarily unavailable. Try again later.", "CONTACT_UNAVAILABLE");
  }
}
