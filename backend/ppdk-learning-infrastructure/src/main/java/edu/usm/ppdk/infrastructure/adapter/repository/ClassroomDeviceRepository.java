package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.classroom.adapter.repository.IClassroomDeviceRepository;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceStatusVO;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceWithStateVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLabelVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLiveStateVO;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.ClassroomDevicePO;
import edu.usm.ppdk.infrastructure.dao.po.ClassroomDeviceWithStateRowPO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public final class ClassroomDeviceRepository implements IClassroomDeviceRepository {
    private final IClassroomDao dao;

    public ClassroomDeviceRepository(IClassroomDao dao) {
        this.dao = dao;
    }

    public Optional<ClassroomDeviceAggregate> findById(ClassroomDeviceId id, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findDeviceById(id.value().toString(), lock))).map(this::domain);
    }

    public Optional<ClassroomDeviceAggregate> findPairedByBrowserDeviceId(UUID browserDeviceId, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findPairedByBrowserDeviceId(browserDeviceId.toString(), lock))).map(this::domain);
    }

    public Optional<ClassroomDeviceAggregate> findByCurrentContextId(ContextId contextId, boolean lock) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findDeviceByCurrentContextId(contextId.value().toString(), lock))).map(this::domain);
    }

    public Optional<ClassroomDeviceAggregate> findByCurrentStudentId(StudentId studentId) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findDeviceByCurrentStudentId(studentId.value().toString()))).map(this::domain);
    }

    public List<ClassroomDeviceWithStateVO> listPairedWithStateByOwner(TeacherId ownerTeacherId) {
        return RepositoryCalls.run(() -> dao.listPairedWithStateByOwner(ownerTeacherId.value().toString()))
                .stream().map(this::domainWithState).toList();
    }

    public Optional<ClassroomDeviceWithStateVO> findWithStateById(ClassroomDeviceId id) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findWithStateById(id.value().toString()))).map(this::domainWithState);
    }

    public int countPairedByOwner(TeacherId ownerTeacherId) {
        return RepositoryCalls.run(() -> dao.countPairedByOwner(ownerTeacherId.value().toString()));
    }

    public void insert(ClassroomDeviceAggregate device) {
        int rows = RepositoryCalls.run(() -> dao.insertDevice(po(device)),
                StorageFailure.ConflictTarget.PAIRED_DEVICE_ID, "classroom_device_active_device_id_uniq");
        if (rows != 1) {
            throw new IllegalStateException("Classroom device insert failed");
        }
    }

    public void update(ClassroomDeviceAggregate before, ClassroomDeviceAggregate after) {
        int rows;
        try {
            rows = RepositoryCalls.run(() -> dao.updateDevice(po(after), before.version()),
                    StorageFailure.ConflictTarget.ACTIVE_DEVICE_STUDENT, "classroom_device_active_student_uniq");
        } catch (StorageFailure failure) {
            if (failure.kind() == StorageFailure.Kind.CONFLICT
                    && failure.conflictTarget() == StorageFailure.ConflictTarget.ACTIVE_DEVICE_STUDENT) {
                throw new BusinessException("ACTIVE_CONTEXT_EXISTS", "Student is already assigned to another classroom tablet");
            }
            throw failure;
        }
        if (rows != 1) {
            throw new BusinessException("VERSION_MISMATCH", "Classroom device version does not match");
        }
    }

    public void touchLastSeenIfStale(ClassroomDeviceId id, Instant now, Instant staleBefore) {
        RepositoryCalls.run(() -> dao.touchDeviceLastSeenIfStale(id.value().toString(), now, staleBefore));
    }

    private ClassroomDeviceAggregate domain(ClassroomDevicePO p) {
        return new ClassroomDeviceAggregate(
                new ClassroomDeviceId(UUID.fromString(p.id())),
                new TeacherId(UUID.fromString(p.ownerTeacherId())),
                UUID.fromString(p.deviceId()),
                new DeviceLabelVO(p.label()),
                ClassroomDeviceStatusVO.valueOf(p.status()),
                p.currentContextId() == null ? null : new ContextId(UUID.fromString(p.currentContextId())),
                p.currentStudentId() == null ? null : new StudentId(UUID.fromString(p.currentStudentId())),
                p.releaseRequestedAt(),
                p.pairedAt(),
                p.lastSeenAt(),
                p.unpairedAt(),
                p.version());
    }

    private ClassroomDeviceWithStateVO domainWithState(ClassroomDeviceWithStateRowPO r) {
        var device = new ClassroomDeviceAggregate(
                new ClassroomDeviceId(UUID.fromString(r.id())),
                new TeacherId(UUID.fromString(r.ownerTeacherId())),
                UUID.fromString(r.deviceId()),
                new DeviceLabelVO(r.label()),
                ClassroomDeviceStatusVO.valueOf(r.status()),
                r.currentContextId() == null ? null : new ContextId(UUID.fromString(r.currentContextId())),
                r.currentStudentId() == null ? null : new StudentId(UUID.fromString(r.currentStudentId())),
                r.releaseRequestedAt(),
                r.pairedAt(),
                r.lastSeenAt(),
                r.unpairedAt(),
                r.version());
        DeviceLiveStateVO live = r.liveScreen() == null
                ? null
                : DeviceLiveStateCodec.decode(
                r.id(), r.liveScreen(), r.liveContextId(), r.liveActivityId(), r.liveActivityVersion(),
                r.liveAttemptId(), r.liveItemIndex(), r.liveItemCount(), r.liveStateJson(),
                r.liveLastInteractionAt(), r.liveUpdatedAt());
        Instant effective = r.effectiveLastSeenAt() != null ? r.effectiveLastSeenAt() : device.lastSeenAt();
        return new ClassroomDeviceWithStateVO(device, effective, live);
    }

    private ClassroomDevicePO po(ClassroomDeviceAggregate d) {
        return new ClassroomDevicePO(
                d.id().value().toString(),
                d.ownerTeacherId().value().toString(),
                d.deviceId().toString(),
                d.label().value(),
                d.status().name(),
                d.currentContextId() == null ? null : d.currentContextId().value().toString(),
                d.currentStudentId() == null ? null : d.currentStudentId().value().toString(),
                d.releaseRequestedAt(),
                d.pairedAt(),
                d.lastSeenAt(),
                d.unpairedAt(),
                d.version());
    }
}
