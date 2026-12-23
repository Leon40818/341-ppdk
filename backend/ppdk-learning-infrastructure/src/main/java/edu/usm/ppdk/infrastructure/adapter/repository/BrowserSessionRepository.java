package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.identity.adapter.repository.IBrowserSessionRepository;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.infrastructure.dao.IIdentityDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.BrowserSessionPO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public final class BrowserSessionRepository implements IBrowserSessionRepository {
    private final IIdentityDao dao;
    public BrowserSessionRepository(IIdentityDao dao) { this.dao = dao; }

    public Optional<BrowserSessionAggregate> findByCredentialHash(String hash) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findSession(hash))).map(this::domain);
    }

    public Optional<BrowserSessionAggregate> findByCredentialHashForUpdate(String hash) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.lockSession(hash))).map(this::domain);
    }

    public void insert(BrowserSessionAggregate session) {
        RepositoryCalls.run(() -> dao.insertSession(po(session)));
    }

    public void update(BrowserSessionAggregate session) {
        if (RepositoryCalls.run(() -> dao.updateSession(po(session))) != 1) {
            throw new IllegalStateException("Locked session disappeared");
        }
    }

    public void touchIfStale(UUID id, Instant lastSeenAt, Instant staleBefore) {
        RepositoryCalls.run(() -> dao.touchSessionIfStale(id.toString(), lastSeenAt, staleBefore));
    }

    public int revokeActiveKioskSessions(ClassroomDeviceId kioskDeviceId, Instant revokedAt) {
        return RepositoryCalls.run(() -> dao.revokeActiveKioskSessions(kioskDeviceId.value().toString(), revokedAt));
    }

    public int deleteExpiredOrRevokedBefore(Instant now, Instant cutoff, int limit) {
        return RepositoryCalls.run(() -> dao.deleteExpiredOrRevokedSessions(now, cutoff, limit));
    }

    private BrowserSessionAggregate domain(BrowserSessionPO p) {
        return new BrowserSessionAggregate(
                UUID.fromString(p.id()),
                p.credentialHash(),
                SessionModeVO.valueOf(p.mode()),
                p.teacherId() == null ? null : new TeacherId(UUID.fromString(p.teacherId())),
                p.kioskDeviceId() == null ? null : new ClassroomDeviceId(UUID.fromString(p.kioskDeviceId())),
                p.csrfSecret(),
                p.createdAt(),
                p.lastSeenAt(),
                p.expiresAt(),
                p.revokedAt());
    }

    private BrowserSessionPO po(BrowserSessionAggregate s) {
        return new BrowserSessionPO(
                s.id().toString(),
                s.credentialHash(),
                s.mode().name(),
                s.teacherId() == null ? null : s.teacherId().value().toString(),
                s.kioskDeviceId() == null ? null : s.kioskDeviceId().value().toString(),
                s.csrfSecret(),
                s.createdAt(),
                s.lastSeenAt(),
                s.expiresAt(),
                s.revokedAt());
    }
}
