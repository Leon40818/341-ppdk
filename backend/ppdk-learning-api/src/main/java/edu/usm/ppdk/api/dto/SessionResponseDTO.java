package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

/** Clean 3-mode SessionView DTO (ANONYMOUS | TEACHER | KIOSK). */
public record SessionResponseDTO(
        String mode,
        UUID teacherId,
        String username,
        String displayName,
        UUID ownerTeacherId,
        UUID classroomDeviceId,
        UUID deviceId,
        String deviceLabel,
        UUID contextId,
        Instant expiresAt) {

    public static SessionResponseDTO anonymous() {
        return new SessionResponseDTO("ANONYMOUS", null, null, null, null, null, null, null, null, null);
    }

    public static SessionResponseDTO teacher(UUID teacherId, String username, String displayName, Instant expiresAt) {
        return new SessionResponseDTO("TEACHER", teacherId, username, displayName, null, null, null, null, null, expiresAt);
    }

    public static SessionResponseDTO teacherLight(UUID teacherId, Instant expiresAt) {
        return new SessionResponseDTO("TEACHER", teacherId, null, null, null, null, null, null, null, expiresAt);
    }

    public static SessionResponseDTO kiosk(UUID ownerTeacherId, UUID classroomDeviceId, UUID deviceId,
                                           String deviceLabel, UUID contextId, Instant expiresAt) {
        return new SessionResponseDTO("KIOSK", null, null, null, ownerTeacherId, classroomDeviceId, deviceId,
                deviceLabel, contextId, expiresAt);
    }

    public static SessionResponseDTO kioskLight(UUID classroomDeviceId, Instant expiresAt) {
        return new SessionResponseDTO("KIOSK", null, null, null, null, classroomDeviceId, null, null, null, expiresAt);
    }
}
