package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.identity.adapter.port.IStudentQueryPort;
import edu.usm.ppdk.domain.identity.adapter.repository.IStudentProfileRepository;
import edu.usm.ppdk.domain.identity.adapter.repository.IStudentSeedRepository;
import edu.usm.ppdk.domain.identity.model.aggregate.StudentProfileAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.infrastructure.dao.IStudentDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.StudentProfilePO;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;
import java.util.UUID;

public final class StudentProfileRepository implements IStudentProfileRepository, IStudentQueryPort, IStudentSeedRepository {
    private final IStudentDao dao;
    public StudentProfileRepository(IStudentDao dao) { this.dao = dao; }
    public Optional<StudentProfileAggregate> findOwnedForUpdate(TeacherId owner, StudentId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.lockOwned(owner.value().toString(), id.value().toString()))).map(this::domain);
    }
    public Optional<OwnedStudentSnapshotVO> findOwned(TeacherId owner, StudentId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findOwned(owner.value().toString(), id.value().toString())))
                .map(p -> OwnedStudentSnapshotVO.from(domain(p), p.lastActivityAt()));
    }
    public StudentPageVO page(TeacherId owner, StudentListQueryVO query) {
        String pattern = escapeLikePattern(query.query());
        var rows = RepositoryCalls.run(() -> dao.pageOwned(
                owner.value().toString(),
                query.includeArchived(),
                pattern,
                query.sortBy().wireName(),
                query.sortDir().wireName(),
                query.pageSize(),
                (long) query.page() * query.pageSize()));
        if (rows.isEmpty()) throw new IllegalStateException("Student page total row is missing");
        return new StudentPageVO(
                rows.stream().filter(p -> p.id() != null)
                        .map(p -> OwnedStudentSnapshotVO.from(domain(p), p.lastActivityAt()))
                        .toList(),
                query.page(), query.pageSize(), rows.getFirst().total());
    }
    public static String escapeLikePattern(String query) {
        if (query == null || query.isEmpty()) return null;
        return query
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }
    public void insert(StudentProfileAggregate profile) {
        if (RepositoryCalls.run(() -> dao.insert(po(profile))) != 1) throw new IllegalStateException("Student insert failed");
    }
    public boolean updateExpectedVersion(StudentProfileAggregate profile, long expectedVersion) {
        return RepositoryCalls.run(() -> dao.updateExpected(po(profile), expectedVersion)) == 1;
    }
    public boolean ownerExists(TeacherId owner) {
        return RepositoryCalls.run(() -> dao.seedOwnerExists(owner.value().toString()));
    }
    public void insertIfAbsent(StudentProfileAggregate profile) {
        RepositoryCalls.run(() -> dao.insertSeedIfAbsent(po(profile)));
    }
    public Optional<StudentProfileAggregate> findByIdForUpdate(StudentId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.lockSeedById(id.value().toString()))).map(this::domain);
    }
    private StudentProfileAggregate domain(StudentProfilePO p) {
        return new StudentProfileAggregate(new StudentId(UUID.fromString(p.id())), new TeacherId(UUID.fromString(p.ownerTeacherId())),
                p.alias(), AvatarKeyVO.valueOf(p.avatarKey()), new SupportSettingsVO(p.optionCount(), p.soundEnabled(),
                p.celebrationEnabled(), RewardKindVO.valueOf(p.rewardKind()), p.language() == null ? "en" : p.language()),
                p.archivedAt(), p.version(), p.createdAt(), p.updatedAt());
    }
    private StudentProfilePO po(StudentProfileAggregate p) {
        return new StudentProfilePO(p.id().value().toString(), p.ownerTeacherId().value().toString(), p.alias(), p.avatarKey().name(),
                p.settings().optionCount(), p.settings().soundEnabled(), p.settings().celebrationEnabled(), p.settings().rewardKind().name(),
                p.settings().language(), p.archivedAt(), p.version(), p.createdAt(), p.updatedAt(), null, 0L);
    }
}
