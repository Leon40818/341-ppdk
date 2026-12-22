package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.classroom.adapter.repository.IPairingTokenRepository;
import edu.usm.ppdk.domain.classroom.model.aggregate.DevicePairingTokenAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLabelVO;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.DevicePairingTokenPO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.PairingTokenId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.StorageFailure;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public final class PairingTokenRepository implements IPairingTokenRepository {
    private final IClassroomDao dao;

    public PairingTokenRepository(IClassroomDao dao) {
        this.dao = dao;
    }

    public Optional<DevicePairingTokenAggregate> findByIdForUpdate(PairingTokenId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findTokenByIdForUpdate(id.value().toString()))).map(this::domain);
    }

    public Optional<DevicePairingTokenAggregate> findByTokenHashForUpdate(String tokenHash) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findTokenByHashForUpdate(tokenHash))).map(this::domain);
    }

    public Optional<DevicePairingTokenAggregate> findByShortCodeHashForUpdate(String shortCodeHash) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findTokenByShortCodeHashForUpdate(shortCodeHash))).map(this::domain);
    }

    public void insert(DevicePairingTokenAggregate token) {
        int rows = RepositoryCalls.run(() -> dao.insertToken(po(token)), StorageFailure.ConflictTarget.PAIRING_TOKEN_HASH);
        if (rows != 1) {
            throw new IllegalStateException("Pairing token insert failed");
        }
    }

    public void update(DevicePairingTokenAggregate token) {
        if (RepositoryCalls.run(() -> dao.updateToken(po(token))) != 1) {
            throw new IllegalStateException("Locked pairing token disappeared");
        }
    }

    public int deleteExpiredUnconsumedBefore(Instant cutoff, int limit) {
        return RepositoryCalls.run(() -> dao.deleteExpiredUnconsumedTokens(cutoff, limit));
    }

    private DevicePairingTokenAggregate domain(DevicePairingTokenPO p) {
        return new DevicePairingTokenAggregate(
                new PairingTokenId(UUID.fromString(p.id())),
                new TeacherId(UUID.fromString(p.ownerTeacherId())),
                p.tokenHash(),
                p.shortCodeHash(),
                p.suggestedLabel() == null ? null : new DeviceLabelVO(p.suggestedLabel()),
                p.createdAt(),
                p.expiresAt(),
                p.consumedAt(),
                p.consumedDeviceId() == null ? null : new ClassroomDeviceId(UUID.fromString(p.consumedDeviceId())),
                p.revokedAt());
    }

    private DevicePairingTokenPO po(DevicePairingTokenAggregate t) {
        return new DevicePairingTokenPO(
                t.id().value().toString(),
                t.ownerTeacherId().value().toString(),
                t.tokenHash(),
                t.shortCodeHash(),
                t.suggestedLabel() == null ? null : t.suggestedLabel().value(),
                t.createdAt(),
                t.expiresAt(),
                t.consumedAt(),
                t.consumedDeviceId() == null ? null : t.consumedDeviceId().value().toString(),
                t.revokedAt());
    }
}
