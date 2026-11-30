package com.illamhelp.api.common;

import jakarta.validation.ConstraintViolationException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class ApiExceptionHandler {
  @ExceptionHandler(org.springframework.security.access.AccessDeniedException.class)
  ResponseEntity<ApiErrorPayload> handleAccessDenied() {
    return error(HttpStatus.FORBIDDEN, "Access denied");
  }

  @ExceptionHandler(ApiException.class)
  ResponseEntity<ApiErrorPayload> handleApiException(ApiException exception) {
    var status = exception.status();
    return ResponseEntity.status(status).body(new ApiErrorPayload(status.value(), exception.getMessage(), status.getReasonPhrase(), exception.code()));
  }

  @ExceptionHandler(MissingRequestHeaderException.class)
  ResponseEntity<ApiErrorPayload> handleMissingHeader(MissingRequestHeaderException exception) {
    return error(HttpStatus.BAD_REQUEST, "Missing required header " + exception.getHeaderName());
  }

  @ExceptionHandler(MethodArgumentNotValidException.class)
  ResponseEntity<ApiErrorPayload> handleValidation(MethodArgumentNotValidException exception) {
    List<String> messages = exception.getBindingResult().getFieldErrors().stream()
        .map(this::formatFieldError)
        .toList();
    return ResponseEntity.badRequest()
        .body(new ApiErrorPayload(400, messages, "Bad Request"));
  }

  @ExceptionHandler(ConstraintViolationException.class)
  ResponseEntity<ApiErrorPayload> handleConstraintViolation(ConstraintViolationException exception) {
    return error(HttpStatus.BAD_REQUEST, exception.getMessage());
  }

  @ExceptionHandler({org.springframework.dao.QueryTimeoutException.class,
      org.springframework.dao.CannotAcquireLockException.class,
      org.springframework.dao.DataAccessResourceFailureException.class,
      org.springframework.transaction.CannotCreateTransactionException.class})
  ResponseEntity<ApiErrorPayload> handleDatabaseUnavailable() {
    return ResponseEntity.status(503).header("Retry-After", "1")
        .body(new ApiErrorPayload(503, "The service is busy. Try again shortly.", "Service Unavailable"));
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<ApiErrorPayload> handleUnhandled(Exception exception) {
    return error(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error");
  }

  private String formatFieldError(FieldError error) {
    return error.getField() + " " + (error.getDefaultMessage() == null ? "is invalid" : error.getDefaultMessage());
  }

  private ResponseEntity<ApiErrorPayload> error(HttpStatus status, String message) {
    return ResponseEntity.status(status)
        .body(new ApiErrorPayload(status.value(), message, status.getReasonPhrase()));
  }

  public record ApiErrorPayload(int statusCode, Object message, String error,
      @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String code) {
    public ApiErrorPayload(int statusCode, Object message, String error) { this(statusCode, message, error, null); }
  }
}
