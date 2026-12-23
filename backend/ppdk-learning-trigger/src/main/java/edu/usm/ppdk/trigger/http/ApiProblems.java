package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@Component
public final class ApiProblems {
    private static final Logger LOG = LoggerFactory.getLogger(ApiProblems.class);
    private final JsonMapper json = JsonMapper.builder().build();

    public void write(HttpServletRequest request, HttpServletResponse response, Throwable failure) throws IOException {
        String code = "INTERNAL_ERROR", detail = "An internal error occurred";
        int status = 500;
        if (failure instanceof BusinessException business) {
            code = business.code(); detail = business.getMessage();
            status = switch (code) {
                case "MALFORMED_REQUEST" -> 400;
                case "AUTH_REQUIRED", "INVALID_CREDENTIALS", "PAIRING_TOKEN_INVALID" -> 401;
                case "CSRF_INVALID", "ORIGIN_FORBIDDEN", "ROLE_FORBIDDEN", "CONTEXT_NOT_ACTIVATED", "INVALID_REGISTRATION_SECRET" -> 403;
                case "RESOURCE_NOT_FOUND", "ACTIVITY_NOT_FOUND" -> 404;
                case "METHOD_NOT_ALLOWED" -> 405;
                case "NOT_ACCEPTABLE" -> 406;
                case "STUDENT_ARCHIVED", "CONTEXT_STALE", "CONTEXT_CLOSED", "ACTIVE_CONTEXT_EXISTS", "BUNDLE_MISMATCH",
                        "CONTEXT_ID_CONFLICT", "ATTEMPT_CONFLICT", "CONTENT_VERSION_CONFLICT", "USERNAME_TAKEN",
                        "DEVICE_LIMIT_REACHED", "DEVICE_BUSY", "EMPTY_LEARNING_PLAN" -> 409;
                case "VERSION_MISMATCH" -> 412;
                case "PAYLOAD_TOO_LARGE" -> 413;
                case "PRECONDITION_REQUIRED" -> 428;
                case "RATE_LIMITED" -> 429;
                case "VALIDATION_FAILED", "ID_MISMATCH", "INVALID_EVIDENCE", "EVIDENCE_CONTEXT_MISMATCH" -> 422;
                default -> 500;
            };
            if (code.equals("CONTEXT_CLOSED") && business.accessDenied()) status = 403;
            if (status == 500) { code = "INTERNAL_ERROR"; detail = "An internal error occurred"; }
            if (business.retryDelay() != null) response.setHeader("Retry-After", Long.toString(Math.max(1, business.retryDelay().toSeconds())));
        } else if (failure instanceof StorageFailure storage
                && (storage.kind() == StorageFailure.Kind.UNAVAILABLE || storage.kind() == StorageFailure.Kind.RETRYABLE)) {
            status = 503; code = "RETRYABLE_FAILURE"; detail = "Service is temporarily unavailable";
            response.setHeader("Retry-After", "1");
        }
        if (code.equals("AUTH_REQUIRED")) SessionCookies.clear(response);
        Object requestId = request.getAttribute("ppdk.requestId");
        if (requestId == null) requestId = UUID.randomUUID().toString();
        var body = new LinkedHashMap<String, Object>();
        body.put("type", "about:blank"); body.put("title", HttpStatus.valueOf(status).getReasonPhrase());
        body.put("status", status); body.put("code", code); body.put("detail", detail); body.put("requestId", requestId);
        if (status < 500 && failure instanceof BusinessException b && !b.fieldErrors().isEmpty()) {
            body.put("fieldErrors", b.fieldErrors().entrySet().stream().limit(50).map(e -> Map.of("path", e.getKey(), "message", e.getValue())).toList());
        }
        if (status < 500 && failure instanceof BusinessException b && !b.extensions().isEmpty()) {
            body.put("extensions", b.extensions());
        }
        response.setStatus(status); response.setContentType("application/problem+json");
        if (status >= 500) {
            LOG.error("API request failed requestId={} code={} status={}", requestId, code, status, failure);
        } else {
            LOG.warn("API request failed requestId={} code={} status={}", requestId, code, status);
        }
        response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Request-ID", requestId.toString());
        response.getOutputStream().write(json.writeValueAsBytes(body));
    }
}
