package edu.usm.ppdk.domain.identity.service.impl;

import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.adapter.repository.IBrowserSessionRepository;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionRotationVO;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

public final class SessionServiceImpl implements ISessionService {
    private static final Duration TOUCH_THRESHOLD = Duration.ofSeconds(30);

    private final IBrowserSessionRepository sessions;
    private final ICredentialPort credentials;
    private final Clock clock;

    public SessionServiceImpl(IBrowserSessionRepository sessions, ICredentialPort credentials, Clock clock) {
        this.sessions = sessions;
        this.credentials = credentials;
        this.clock = clock;
    }

    public Optional<BrowserSessionAggregate> current(String hash, boolean lock) {
        if (hash == null) return Optional.empty();
        return (lock ? sessions.findByCredentialHashForUpdate(hash) : sessions.findByCredentialHash(hash))
                .filter(s -> s.currentAt(clock.instant()));
    }

    public BrowserSessionAggregate require(String hash, String csrf, Set<SessionModeVO> roles,
                                           boolean write, boolean login) {
        return requireInternal(hash, csrf, roles, write, write, login);
    }

    public BrowserSessionAggregate requireUnlocked(String hash, String csrf, Set<SessionModeVO> roles,
                                                   boolean checkCsrf, boolean login) {
        return requireInternal(hash, csrf, roles, false, checkCsrf, login);
    }

    private BrowserSessionAggregate requireInternal(String hash, String csrf, Set<SessionModeVO> roles,
                                                    boolean lock, boolean checkCsrf, boolean login) {
        var session = current(hash, lock).orElseThrow(() -> new BusinessException(
                login ? "CSRF_INVALID" : "AUTH_REQUIRED",
                login ? "Current CSRF token is required" : "Current authentication is required"));
        if (!login && session.mode() == SessionModeVO.ANONYMOUS) {
            throw new BusinessException("AUTH_REQUIRED", "Current authentication is required");
        }
        if (!roles.isEmpty() && !roles.contains(session.mode())) {
            throw new BusinessException("ROLE_FORBIDDEN", "Current role is not allowed");
        }
        if (checkCsrf && !credentials.constantTimeMatches(csrf, session.csrfSecret())) {
            throw new BusinessException("CSRF_INVALID", "Current CSRF token is required");
        }
        return session;
    }

    public SessionRotationVO createAnonymous() {
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        String opaque = credentials.generate();
        var session = BrowserSessionAggregate.anonymous(UUID.randomUUID(), credentials.hash(opaque), credentials.generate(), now);
        sessions.insert(session);
        return new SessionRotationVO(session, opaque);
    }

    public void revoke(BrowserSessionAggregate lockedSession) {
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        sessions.update(lockedSession.revoke(now));
    }

    public SessionRotationVO rotateToTeacher(BrowserSessionAggregate lockedSession, TeacherId teacher) {
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        lockedSession.principal(now);
        String opaque = credentials.generate();
        var replacement = BrowserSessionAggregate.teacher(UUID.randomUUID(), credentials.hash(opaque), teacher, credentials.generate(), now);
        sessions.update(lockedSession.revoke(now));
        sessions.insert(replacement);
        return new SessionRotationVO(replacement, opaque);
    }

    public SessionRotationVO rotateToKiosk(BrowserSessionAggregate lockedSession, ClassroomDeviceId kioskDeviceId) {
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        lockedSession.principal(now);
        String opaque = credentials.generate();
        var replacement = BrowserSessionAggregate.kiosk(UUID.randomUUID(), credentials.hash(opaque), kioskDeviceId, credentials.generate(), now);
        sessions.update(lockedSession.revoke(now));
        sessions.insert(replacement);
        return new SessionRotationVO(replacement, opaque);
    }

    public void recordSuccessfulRequest(BrowserSessionAggregate session) {
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        session.principal(now);
        Instant staleBefore = now.minus(TOUCH_THRESHOLD);
        if (!session.lastSeenAt().isAfter(staleBefore)) {
            sessions.touchIfStale(session.id(), now, staleBefore);
        }
    }

    public int revokeActiveKioskSessions(ClassroomDeviceId kioskDeviceId) {
        return sessions.revokeActiveKioskSessions(kioskDeviceId, clock.instant().truncatedTo(ChronoUnit.MILLIS));
    }

    public int purgeStaleSessions(Duration retention, int batchSize) {
        if (retention == null || retention.isNegative()) {
            throw new IllegalArgumentException("Non-negative retention is required");
        }
        if (batchSize < 1 || batchSize > 1000) {
            throw new IllegalArgumentException("Batch size must be within 1..1000");
        }
        var now = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        return sessions.deleteExpiredOrRevokedBefore(now, now.minus(retention), batchSize);
    }
}
