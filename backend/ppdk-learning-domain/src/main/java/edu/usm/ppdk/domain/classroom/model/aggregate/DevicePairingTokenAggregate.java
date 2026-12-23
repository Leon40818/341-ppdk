package edu.usm.ppdk.domain.classroom.model.aggregate;

import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLabelVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.PairingTokenId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/** Short-lived single-use QR / 6-character pairing token stored solely as SHA-256 digests (BR-33). */
public record DevicePairingTokenAggregate(
        PairingTokenId id,
        TeacherId ownerTeacherId,
        String tokenHash,
        String shortCodeHash,
        DeviceLabelVO suggestedLabel,
        Instant createdAt,
        Instant expiresAt,
        Instant consumedAt,
        ClassroomDeviceId consumedDeviceId,
        Instant revokedAt) {

    public static final Duration DEFAULT_TTL = Duration.ofMinutes(10);

    public DevicePairingTokenAggregate {
        Objects.requireNonNull(id);
        Objects.requireNonNull(ownerTeacherId);
        Objects.requireNonNull(createdAt);
        Objects.requireNonNull(expiresAt);
        if (tokenHash == null || !tokenHash.matches("[0-9a-f]{64}")
                || shortCodeHash == null || !shortCodeHash.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Pairing token hashes must be lowercase 64-char SHA-256 hex");
        }
        if (!expiresAt.isAfter(createdAt)) {
            throw new IllegalArgumentException("Pairing token expiresAt must be after createdAt");
        }
        boolean validConsume = (consumedAt == null && consumedDeviceId == null)
                || (consumedAt != null && consumedDeviceId != null && revokedAt == null);
        if (!validConsume) {
            throw new IllegalArgumentException("Invalid pairing token consumption state");
        }
    }

    public static DevicePairingTokenAggregate issue(PairingTokenId id, TeacherId ownerTeacherId, String tokenHash,
                                                    String shortCodeHash, DeviceLabelVO suggestedLabel, Instant now) {
        return new DevicePairingTokenAggregate(id, ownerTeacherId, tokenHash, shortCodeHash, suggestedLabel,
                now, now.plus(DEFAULT_TTL), null, null, null);
    }

    public void requireOwner(TeacherId teacher) {
        if (!ownerTeacherId.equals(teacher)) {
            throw new BusinessException("RESOURCE_NOT_FOUND", "Pairing token was not found");
        }
    }

    public DevicePairingTokenAggregate redeem(ClassroomDeviceId deviceId, Instant now) {
        Objects.requireNonNull(deviceId);
        if (consumedAt != null || revokedAt != null || !expiresAt.isAfter(now)) {
            throw new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid or expired");
        }
        return new DevicePairingTokenAggregate(id, ownerTeacherId, tokenHash, shortCodeHash, suggestedLabel,
                createdAt, expiresAt, now, deviceId, null);
    }

    public DevicePairingTokenAggregate revoke(TeacherId teacher, Instant now) {
        requireOwner(teacher);
        if (consumedAt != null || revokedAt != null) return this;
        return new DevicePairingTokenAggregate(id, ownerTeacherId, tokenHash, shortCodeHash, suggestedLabel,
                createdAt, expiresAt, null, null, now);
    }
}
