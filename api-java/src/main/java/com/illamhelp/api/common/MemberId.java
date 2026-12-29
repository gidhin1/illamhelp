package com.illamhelp.api.common;

/** A public member handle. Authentication subjects and staff timeline IDs use separate contracts. */
public final class MemberId {
  public static final int MIN = 3;
  public static final int MAX = 64;
  public static final String FORMAT = "^[a-zA-Z0-9._-]+$";

  private MemberId() {}

  public static boolean valid(String value) {
    return value != null && value.length() >= MIN && value.length() <= MAX && value.matches(FORMAT);
  }
}
