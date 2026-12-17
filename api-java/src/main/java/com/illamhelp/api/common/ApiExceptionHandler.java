package com.illamhelp.api.common;

import jakarta.validation.ConstraintViolationException;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class ApiExceptionHandler {
  @ExceptionHandler(org.springframework.security.access.AccessDeniedException.class)
  ResponseEntity<ApiErrorPayload> handleAccessDenied() {
    return error(HttpStatus.FORBIDDEN, "Access denied", "ACCESS_DENIED");
  }

  @ExceptionHandler({NoHandlerFoundException.class, NoResourceFoundException.class})
  ResponseEntity<ApiErrorPayload> handleNotFound() {
    return error(HttpStatus.NOT_FOUND, "Resource not found", "NOT_FOUND");
  }

  @ExceptionHandler(ApiException.class)
  ResponseEntity<ApiErrorPayload> handleApiException(ApiException exception) {
    var status = exception.status();
    return ResponseEntity.status(status).body(new ApiErrorPayload(status.value(), exception.getMessage(), status.getReasonPhrase(), exception.code()));
  }

  @ExceptionHandler({ServletRequestBindingException.class, HttpMessageNotReadableException.class,
      MethodArgumentTypeMismatchException.class})
  ResponseEntity<ApiErrorPayload> handleMalformedRequest() {
    return error(HttpStatus.BAD_REQUEST, "Check the request format and required fields.", "INVALID_REQUEST");
  }

  @ExceptionHandler(MethodArgumentNotValidException.class)
  ResponseEntity<ApiErrorPayload> handleValidation(MethodArgumentNotValidException exception) {
    List<String> messages = exception.getBindingResult().getFieldErrors().stream()
        .map(this::formatFieldError)
        .distinct()
        .limit(10)
        .toList();
    return ResponseEntity.badRequest()
        .body(new ApiErrorPayload(400, messages.isEmpty() ? List.of("Check your entries.") : messages,
            "Bad Request", "INVALID_INPUT"));
  }

  @ExceptionHandler(ConstraintViolationException.class)
  ResponseEntity<ApiErrorPayload> handleConstraintViolation(ConstraintViolationException exception) {
    return error(HttpStatus.BAD_REQUEST, "Check your entries and try again.", "INVALID_INPUT");
  }

  @ExceptionHandler(HandlerMethodValidationException.class)
  ResponseEntity<ApiErrorPayload> handleParameterValidation(HandlerMethodValidationException exception) {
    if (exception.isForReturnValue()) return handleUnhandled(exception);
    return error(HttpStatus.BAD_REQUEST, "Check the supplied values and try again.", "INVALID_INPUT");
  }

  @ExceptionHandler({org.springframework.dao.QueryTimeoutException.class,
      org.springframework.dao.CannotAcquireLockException.class,
      org.springframework.dao.DataAccessResourceFailureException.class,
      org.springframework.transaction.CannotCreateTransactionException.class})
  ResponseEntity<ApiErrorPayload> handleDatabaseUnavailable() {
    return ResponseEntity.status(503).header("Retry-After", "1")
        .body(new ApiErrorPayload(503, "The service is busy. Try again shortly.", "Service Unavailable", "SERVICE_BUSY"));
  }

  @ExceptionHandler(Exception.class)
  ResponseEntity<ApiErrorPayload> handleUnhandled(Exception exception) {
    return error(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error", "REQUEST_FAILED");
  }

  private String formatFieldError(FieldError error) {
    // Do not echo rejected values, validation regexes or provider exception text.
    String field = error.getField().split("[.\\[]", 2)[0];
    if (!field.matches("[a-zA-Z][a-zA-Z0-9]{0,63}")) return "Check your entries.";
    return field + switch (String.valueOf(error.getCode())) {
      case "NotBlank", "NotEmpty", "NotNull" -> " is required";
      case "Email" -> " must be a valid email address";
      case "Size" -> " has an invalid length";
      default -> " is invalid";
    };
  }

  private ResponseEntity<ApiErrorPayload> error(HttpStatus status, String message, String code) {
    return ResponseEntity.status(status)
        .body(new ApiErrorPayload(status.value(), message, status.getReasonPhrase(), code));
  }

  public record ApiErrorPayload(int statusCode, Object message, String error,
      @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL) String code) {
    public ApiErrorPayload(int statusCode, Object message, String error) { this(statusCode, message, error, null); }
  }
}
