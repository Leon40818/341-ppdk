package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.curriculum.adapter.repository.IPlanRepository;
import edu.usm.ppdk.domain.curriculum.model.aggregate.LearningPlanAggregate;
import edu.usm.ppdk.domain.curriculum.model.entity.PlanRevisionEntity;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.infrastructure.dao.ICurriculumDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.util.Optional;
import java.util.UUID;

public final class PlanRepository implements IPlanRepository {
    private final ICurriculumDao dao;
    public PlanRepository(ICurriculumDao dao) { this.dao = dao; }
    public Optional<LearningPlanAggregate> findByStudent(StudentId student, boolean forUpdate) {
        var rows = RepositoryCalls.run(() -> dao.readPlan(student.value().toString(), forUpdate));
        if (rows.isEmpty()) return Optional.empty();
        var p = rows.getFirst();
        if (p.version()<1 || p.revisionId()==null || p.revisionNumber()==null || p.revisionCreatedAt()==null) {
            throw new IllegalStateException("Incomplete persisted plan");
        }
        java.util.List<ActivityKeyVO> entries;
        if (rows.size()==1 && p.position()==null && p.activityId()==null && p.activityVersion()==null) {
            entries = java.util.List.of();
        } else {
            for (int i=0;i<rows.size();i++) {
                var row = rows.get(i);
                if (row.position()==null || row.position()!=i+1 || !row.planId().equals(p.planId())
                        || !row.revisionId().equals(p.revisionId())) throw new IllegalStateException("Invalid persisted plan entries");
            }
            entries = rows.stream().map(row -> new ActivityKeyVO(row.activityId(), row.activityVersion())).toList();
        }
        UUID id = UUID.fromString(p.planId());
        var revision = new PlanRevisionEntity(UUID.fromString(p.revisionId()), id, p.revisionNumber(), p.revisionCreatedAt(), entries);
        return Optional.of(new LearningPlanAggregate(id, new StudentId(UUID.fromString(p.studentId())), p.version(), revision, p.createdAt(), p.updatedAt()));
    }
    public void appendRevision(LearningPlanAggregate plan, long expectedVersion) {
        String id = plan.id().toString(); var revision = plan.current();
        if (expectedVersion==0) check(RepositoryCalls.run(() -> dao.insertPlan(id, plan.studentId().value().toString(), plan.createdAt())));
        check(RepositoryCalls.run(() -> dao.insertRevision(revision.id().toString(), id, revision.revisionNumber(), revision.createdAt())));
        for (int i=0;i<revision.entries().size();i++) {
            var entry = revision.entries().get(i); int position=i+1;
            check(RepositoryCalls.run(() -> dao.insertEntry(revision.id().toString(), position, entry.id(), entry.version())));
        }
        if (RepositoryCalls.run(() -> dao.pointRevision(id, revision.id().toString(), expectedVersion, plan.version(), plan.updatedAt()))!=1) {
            throw new BusinessException("VERSION_MISMATCH", "Plan version does not match");
        }
    }
    private void check(int affected) { if (affected!=1) throw new IllegalStateException("Plan write count is invalid"); }
}
