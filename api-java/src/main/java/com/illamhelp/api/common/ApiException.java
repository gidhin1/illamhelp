package com.illamhelp.api.common;

import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {
  private final HttpStatus status;

  private final String code;

  public ApiException(HttpStatus status, String message) {
    this(status, message, null);
  }

  public ApiException(HttpStatus status, String message, String code) {
    super(message);
    this.status = status;
    this.code = code;
  }

  public String code() { return code; }

  public HttpStatus status() {
    return status;
  }
}
