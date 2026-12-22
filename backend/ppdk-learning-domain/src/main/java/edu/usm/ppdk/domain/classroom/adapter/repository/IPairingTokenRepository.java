package edu.usm.ppdk.domain.classroom.adapter.repository;

import edu.usm.ppdk.domain.classroom.model.aggregate.DevicePairingTokenAggregate;
import edu.usm.ppdk.types.common.PairingTokenId;
import java.time.Instant;
import java.util.Optional;

public interface IPairingTokenRepository {
    Optional<DevicePairingTokenAggregate> findByIdForUpdate(PairingTokenId id);
    Optional<DevicePairingTokenAggregate> findByTokenHashForUpdate(String tokenHash);
    Optional<DevicePairingTokenAggregate> findByShortCodeHashForUpdate(String shortCodeHash);
    void insert(DevicePairingTokenAggregate token);
    void update(DevicePairingTokenAggregate token);
    int deleteExpiredUnconsumedBefore(Instant cutoff, int limit);
}
