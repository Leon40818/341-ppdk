package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.infrastructure.dao.IIdentityDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import java.time.Instant;
import java.util.Optional;

public final class SystemSecretRepository implements ISystemSecretRepository {
    private final IIdentityDao dao;

    public SystemSecretRepository(IIdentityDao dao) {
        this.dao = dao;
    }

    @Override
    public Optional<String> findSecretHash(String name) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findSystemSecret(name)));
    }

    @Override
    public boolean insertIfAbsent(String name, String secretHash, Instant updatedAt) {
        return RepositoryCalls.run(() -> dao.insertSystemSecretIfAbsent(name, secretHash, updatedAt)) == 1;
    }

    @Override
    public void upsert(String name, String secretHash, Instant updatedAt) {
        RepositoryCalls.run(() -> dao.upsertSystemSecret(name, secretHash, updatedAt));
    }
}
