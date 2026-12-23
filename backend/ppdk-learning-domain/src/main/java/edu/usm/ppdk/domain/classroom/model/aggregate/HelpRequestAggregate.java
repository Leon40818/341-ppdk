package edu.usm.ppdk.domain.classroom.model.aggregate;

import edu.usm.ppdk.domain.classroom.model.valobj.HelpReasonVO;
import edu.usm.ppdk.domain.classroom.model.valobj.HelpRequestStatusVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Instant;
import java.util.Objects;

/** Distraction-free learner Ask-Teacher help request aggregate (BR-39: OPEN -> ACKNOWLEDGED -> RESOLVED). */
public record HelpRequestAggregate(
        HelpRequestId id,
        ClassroomDeviceId classroomDeviceId,
        TeacherId ownerTeacherId,
        ContextId contextId,
        StudentId studentId,
        HelpRequestStatusVO status,
        HelpReasonVO reason,
        Instant requestedAt,
        Instant acknowledgedAt,
        Instant resolvedAt) {

    public HelpRequestAggregate {
        Objects.requireNonNull(id);
        Objects.requireNonNull(classroomDeviceId);
        Objects.requireNonNull(ownerTeacherId);
        Objects.requireNonNull(status);
        Objects.requireNonNull(reason);
        Objects.requireNonNull(requestedAt);
        boolean validTimes = switch (status) {
            case OPEN -> acknowledgedAt == null && resolvedAt == null;
            case ACKNOWLEDGED -> acknowledgedAt != null && resolvedAt == null;
            case RESOLVED -> resolvedAt != null;
        };
        if (!validTimes) {
            throw new IllegalArgumentException("Invalid help request status timestamps");
        }
    }

    public static HelpRequestAggregate open(HelpRequestId id, ClassroomDeviceId deviceId, TeacherId ownerTeacherId,
                                            ContextId contextId, StudentId studentId, HelpReasonVO reason, Instant now) {
        return new HelpRequestAggregate(id, deviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.OPEN, reason, now, null, null);
    }

    public void requireOwner(TeacherId teacher) {
        if (!ownerTeacherId.equals(teacher)) {
            throw new BusinessException("RESOURCE_NOT_FOUND", "Help request was not found");
        }
    }

    public HelpRequestAggregate acknowledge(TeacherId teacher, Instant now) {
        requireOwner(teacher);
        if (status == HelpRequestStatusVO.RESOLVED) {
            throw new BusinessException("VALIDATION_FAILED", "Resolved help request cannot be acknowledged");
        }
        if (status == HelpRequestStatusVO.ACKNOWLEDGED) return this;
        Instant stamp = now.isBefore(requestedAt) ? requestedAt : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.ACKNOWLEDGED, reason, requestedAt, stamp, null);
    }

    public HelpRequestAggregate resolve(Instant now) {
        if (status == HelpRequestStatusVO.RESOLVED) return this;
        Instant earliest = acknowledgedAt != null ? acknowledgedAt : requestedAt;
        Instant stamp = now.isBefore(earliest) ? earliest : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.RESOLVED, reason, requestedAt, acknowledgedAt, stamp);
    }
}
