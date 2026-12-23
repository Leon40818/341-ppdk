package edu.usm.ppdk.domain.identity.model.aggregate;

import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionPrincipalVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Clean 3-mode database browser session (ANONYMOUS | TEACHER | KIOSK). */
public record BrowserSessionAggregate(UUID id, String credentialHash, SessionModeVO mode,
                                      TeacherId teacherId, ClassroomDeviceId kioskDeviceId, String csrfSecret,
                                      Instant createdAt, Instant lastSeenAt, Instant expiresAt, Instant revokedAt) {
    private static final Duration IDLE_TIMEOUT = Duration.ofMinutes(30);
    private static final Duration TEACHER_LIFETIME = Duration.ofHours(8);
    private static final Duration KIOSK_LIFETIME = Duration.ofHours(12);

    public BrowserSessionAggregate {
        Objects.requireNonNull(id);
        Objects.requireNonNull(mode);
        Objects.requireNonNull(createdAt);
        Objects.requireNonNull(lastSeenAt);
        Objects.requireNonNull(expiresAt);
        if (credentialHash == null || !credentialHash.matches("[0-9a-f]{64}")
                || csrfSecret == null || !csrfSecret.matches("[A-Za-z0-9_-]{43}")) {
            throw new IllegalArgumentException("Invalid session secret material");
        }
        boolean validIdentity = switch (mode) {
            case ANONYMOUS -> teacherId == null && kioskDeviceId == null;
            case TEACHER -> teacherId != null && kioskDeviceId == null;
            case KIOSK -> teacherId == null && kioskDeviceId != null;
        };
        if (!validIdentity || !expiresAt.isAfter(createdAt) || lastSeenAt.isBefore(createdAt)
                || (revokedAt != null && revokedAt.isBefore(createdAt))) {
            throw new IllegalArgumentException("Invalid session identity or timeline");
        }
    }

    public static BrowserSessionAggregate anonymous(UUID id, String hash, String csrf, Instant now) {
        return new BrowserSessionAggregate(id, hash, SessionModeVO.ANONYMOUS, null, null, csrf,
                now, now, now.plus(IDLE_TIMEOUT), null);
    }

    public static BrowserSessionAggregate teacher(UUID id, String hash, TeacherId teacher, String csrf, Instant now) {
        return new BrowserSessionAggregate(id, hash, SessionModeVO.TEACHER, teacher, null, csrf,
                now, now, now.plus(TEACHER_LIFETIME), null);
    }

    public static BrowserSessionAggregate kiosk(UUID id, String hash, ClassroomDeviceId kioskDeviceId, String csrf, Instant now) {
        return new BrowserSessionAggregate(id, hash, SessionModeVO.KIOSK, null, kioskDeviceId, csrf,
                now, now, now.plus(KIOSK_LIFETIME), null);
    }

    public Instant effectiveExpiry() {
        Instant idleExpiry = lastSeenAt.plus(IDLE_TIMEOUT);
        return mode == SessionModeVO.TEACHER && idleExpiry.isBefore(expiresAt) ? idleExpiry : expiresAt;
    }

    public boolean currentAt(Instant now) {
        return revokedAt == null && effectiveExpiry().isAfter(now);
    }

    public SessionPrincipalVO principal(Instant now) {
        requireCurrent(now);
        return new SessionPrincipalVO(id, mode, teacherId, kioskDeviceId, effectiveExpiry());
    }

    /** Updated only after successful object authorization, never preemptively in HTTP filters. */
    public BrowserSessionAggregate touch(Instant now) {
        requireCurrent(now);
        return new BrowserSessionAggregate(id, credentialHash, mode, teacherId, kioskDeviceId, csrfSecret,
                createdAt, now.isBefore(lastSeenAt) ? lastSeenAt : now, expiresAt, null);
    }

    public BrowserSessionAggregate revoke(Instant now) {
        if (revokedAt != null) return this;
        return new BrowserSessionAggregate(id, credentialHash, mode, teacherId, kioskDeviceId, csrfSecret,
                createdAt, lastSeenAt, expiresAt, now);
    }

    private void requireCurrent(Instant now) {
        if (!currentAt(now)) throw new BusinessException("AUTH_REQUIRED", "Current authentication is required");
    }

    @Override
    public String toString() {
        return "BrowserSessionAggregate[id=" + id + ", mode=" + mode + "]";
    }
}
