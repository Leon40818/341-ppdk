package edu.usm.ppdk.types.exception;

import java.util.Map;
import java.util.Objects;
import java.time.Duration;

/** 仅携带安全业务代码、字段错误与可选 RFC 7807 扩展元数据；HTTP 状态由边界适配器映射。 */
public final class BusinessException extends RuntimeException {
    private final String code;
    private final Map<String, String> fieldErrors;
    private final Map<String, Object> extensions;
    private final Duration retryDelay;
    private final boolean accessDenied;

    public BusinessException(String code, String message) {
        this(code, message, Map.of());
    }

    public BusinessException(String code, String message, Map<String, String> fieldErrors) {
        this(code, message, fieldErrors, null);
    }

    public BusinessException(String code, String message, Duration retryDelay) {
        this(code, message, Map.of(), retryDelay);
    }

    private BusinessException(String code, String message, Map<String, String> fieldErrors, Duration retryDelay) {
        this(code, message, fieldErrors, retryDelay, false, Map.of());
    }

    private BusinessException(String code, String message, Map<String, String> fieldErrors, Duration retryDelay,
                              boolean accessDenied, Map<String, Object> extensions) {
        super(Objects.requireNonNull(message, "Message is required"));
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("Business error code is required");
        }
        this.code = code;
        this.fieldErrors = Map.copyOf(fieldErrors);
        this.extensions = validateExtensions(extensions);
        this.retryDelay = retryDelay;
        this.accessDenied = accessDenied;
    }

    private static Map<String, Object> validateExtensions(Map<String, Object> extensions) {
        Objects.requireNonNull(extensions, "Extensions map is required");
        if (extensions.size() > 16) {
            throw new IllegalArgumentException("At most 16 problem extensions are supported");
        }
        for (var entry : extensions.entrySet()) {
            if (entry.getKey() == null || entry.getKey().isBlank()) {
                throw new IllegalArgumentException("Extension key must be non-blank");
            }
            Object v = entry.getValue();
            if (!(v instanceof String || v instanceof Integer || v instanceof Long || v instanceof Boolean)) {
                throw new IllegalArgumentException("Extension values must be scalar string, integer, or boolean");
            }
        }
        return Map.copyOf(extensions);
    }

    public String code() {
        return code;
    }

    public Map<String, String> fieldErrors() {
        return fieldErrors;
    }

    public Map<String, Object> extensions() {
        return extensions;
    }

    public Duration retryDelay() { return retryDelay; }
    public boolean accessDenied() { return accessDenied; }

    public static BusinessException accessDenied(String code, String message) {
        return new BusinessException(code, message, Map.of(), null, true, Map.of());
    }

    public static BusinessException withExtensions(String code, String message, Map<String, Object> extensions) {
        return new BusinessException(code, message, Map.of(), null, false, extensions);
    }

    public static BusinessException invalid(String path, String message) {
        return new BusinessException("VALIDATION_FAILED", message, Map.of(path, message));
    }
}
