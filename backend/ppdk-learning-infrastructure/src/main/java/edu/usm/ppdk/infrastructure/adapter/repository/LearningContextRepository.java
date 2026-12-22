package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.adapter.repository.ILearningContextRepository;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.valobj.*;
import edu.usm.ppdk.infrastructure.dao.ILearningContextDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.LearningContextPO;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.StorageFailure;
import java.util.Optional;
import java.util.UUID;

public final class LearningContextRepository implements ILearningContextRepository {
    private final ILearningContextDao dao;
    private final LearningContextRecords records;
    public LearningContextRepository(ILearningContextDao dao, ILearningBundlePort bundles) { this.dao=dao; this.records=new LearningContextRecords(bundles); }
    public Optional<ContextReferenceVO> reference(ContextId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.reference(id.value().toString())))
                .map(p -> new ContextReferenceVO(new ContextId(UUID.fromString(p.id())), new TeacherId(UUID.fromString(p.ownerTeacherId())), new StudentId(UUID.fromString(p.studentId()))));
    }
    public Optional<LearningContextAggregate> find(ContextId id, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.find(id.value().toString(),lock))).map(records::domain);
    }
    public Optional<ContextId> findActiveContextIdByStudent(StudentId student) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findActiveContextIdByStudent(student.value().toString())))
                .map(id -> new ContextId(UUID.fromString(id)));
    }
    public boolean hasOtherActive(StudentId student, ContextId context) {
        return RepositoryCalls.run(() -> dao.hasOtherActive(student.value().toString(),context.value().toString()));
    }
    public void insertPrepared(LearningContextAggregate context) {
        // 仅实际Context主键诊断可恢复；触发器/未来新增约束的23505不能冒充ID重放。
        if(RepositoryCalls.run(() -> dao.insert(records.po(context)),StorageFailure.ConflictTarget.CONTEXT_ID,"learning_context_pkey")!=1)throw new IllegalStateException("Context insert failed");
    }
    public void updateState(LearningContextAggregate before, LearningContextAggregate after) {
        if(RepositoryCalls.run(() -> dao.updateState(records.po(after),before.status().name()),StorageFailure.ConflictTarget.ACTIVE_CONTEXT,"one_active_context_per_student")!=1)throw new IllegalStateException("Locked context state changed unexpectedly");
    }
}
