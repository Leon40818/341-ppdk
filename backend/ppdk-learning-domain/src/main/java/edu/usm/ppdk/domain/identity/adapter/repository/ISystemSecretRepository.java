package edu.usm.ppdk.domain.identity.adapter.repository;

import java.time.Instant;
import java.util.Optional;

public interface ISystemSecretRepository {
    Optional<String> findSecretHash(String name);
    boolean insertIfAbsent(String name, String secretHash, Instant updatedAt);
    void upsert(String name, String secretHash, Instant updatedAt);
}
