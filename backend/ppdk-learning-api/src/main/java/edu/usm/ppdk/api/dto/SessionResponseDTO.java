package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

/** nullable 字段由 HTTP 适配器按 SessionView 的具体分支输出。 */
public record SessionResponseDTO(String mode, UUID teacherId, String username, String displayName, UUID contextId, Instant expiresAt) {
    public SessionResponseDTO(String mode, UUID teacherId, UUID contextId, Instant expiresAt) {
        this(mode, teacherId, null, null, contextId, expiresAt);
    }
}
