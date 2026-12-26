package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.classroom.adapter.repository.IHelpRequestRepository;
import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.HelpReasonVO;
import edu.usm.ppdk.domain.classroom.model.valobj.HelpRequestStatusVO;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.HelpRequestPO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.StorageFailure;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public final class HelpRequestRepository implements IHelpRequestRepository {
    private final IClassroomDao dao;

    public HelpRequestRepository(IClassroomDao dao) {
        this.dao = dao;
    }

    public Optional<HelpRequestAggregate> findById(HelpRequestId id, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findHelpRequestById(id.value().toString(), lock))).map(this::domain);
    }

    public Optional<HelpRequestAggregate> findActiveByDeviceId(ClassroomDeviceId deviceId, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findActiveHelpRequestByDeviceId(deviceId.value().toString(), lock))).map(this::domain);
    }

    public List<HelpRequestAggregate> listActiveByOwner(TeacherId ownerTeacherId) {
        return RepositoryCalls.run(() -> dao.listActiveHelpRequestsByOwner(ownerTeacherId.value().toString()))
                .stream().map(this::domain).toList();
    }

    public void insert(HelpRequestAggregate helpRequest) {
        int rows = RepositoryCalls.run(() -> dao.insertHelpRequest(po(helpRequest)),
                StorageFailure.ConflictTarget.ACTIVE_HELP_REQUEST, "device_help_request_one_active_per_device");
        if (rows != 1) {
            throw new IllegalStateException("Help request insert failed");
        }
    }

    public void update(HelpRequestAggregate helpRequest) {
        if (RepositoryCalls.run(() -> dao.updateHelpRequest(po(helpRequest))) != 1) {
            throw new IllegalStateException("Locked help request disappeared");
        }
    }

    public int deleteResolvedBefore(Instant cutoff, int limit) {
        return RepositoryCalls.run(() -> dao.deleteResolvedHelpRequests(cutoff, limit));
    }

    private HelpRequestAggregate domain(HelpRequestPO p) {
        return new HelpRequestAggregate(
                new HelpRequestId(UUID.fromString(p.id())),
                new ClassroomDeviceId(UUID.fromString(p.classroomDeviceId())),
                new TeacherId(UUID.fromString(p.ownerTeacherId())),
                p.contextId() == null ? null : new ContextId(UUID.fromString(p.contextId())),
                p.studentId() == null ? null : new StudentId(UUID.fromString(p.studentId())),
                HelpRequestStatusVO.valueOf(p.status()),
                HelpReasonVO.parseOrDefault(p.reason()),
                p.requestedAt(),
                p.acknowledgedAt(),
                p.resolvedAt(),
                p.studentResumedAt());
    }

    private HelpRequestPO po(HelpRequestAggregate h) {
        return new HelpRequestPO(
                h.id().value().toString(),
                h.classroomDeviceId().value().toString(),
                h.ownerTeacherId().value().toString(),
                h.contextId() == null ? null : h.contextId().value().toString(),
                h.studentId() == null ? null : h.studentId().value().toString(),
                h.status().name(),
                h.reason().wire(),
                h.requestedAt(),
                h.acknowledgedAt(),
                h.resolvedAt(),
                h.studentResumedAt());
    }
}
