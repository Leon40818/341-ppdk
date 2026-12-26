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
        Instant resolvedAt,
        Instant studentResumedAt) {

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
                HelpRequestStatusVO.OPEN, reason, now, null, null, null);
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
                HelpRequestStatusVO.ACKNOWLEDGED, reason, requestedAt, stamp, null, studentResumedAt);
    }

    public HelpRequestAggregate resolve(Instant now) {
        if (status == HelpRequestStatusVO.RESOLVED) return this;
        Instant earliest = acknowledgedAt != null ? acknowledgedAt : requestedAt;
        Instant stamp = now.isBefore(earliest) ? earliest : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.RESOLVED, reason, requestedAt, acknowledgedAt, stamp, studentResumedAt);
    }

    /** Marks that the student tapped Continue learning without revoking teacher visibility (UX2-03). */
    public HelpRequestAggregate markStudentResumed(Instant now) {
        if (status == HelpRequestStatusVO.RESOLVED || studentResumedAt != null) return this;
        Instant stamp = now.isBefore(requestedAt) ? requestedAt : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                status, reason, requestedAt, acknowledgedAt, null, stamp);
    }

    /** Re-opens a student-resumed active ticket when the student asks for help again. */
    public HelpRequestAggregate reopenByStudent(HelpReasonVO nextReason, Instant now) {
        Objects.requireNonNull(nextReason);
        if (status == HelpRequestStatusVO.RESOLVED) {
            throw new IllegalStateException("Resolved help request cannot be reopened");
        }
        Instant stamp = now.isBefore(requestedAt) ? requestedAt : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.OPEN, nextReason, stamp, null, null, null);
    }

    /** Escalates or overwrites an active help/resumed ticket into a first-class session_stopped alert (UX2-04). */
    public HelpRequestAggregate escalateToStopped(Instant now) {
        if (status == HelpRequestStatusVO.RESOLVED) {
            throw new IllegalStateException("Resolved help request cannot be escalated to stopped");
        }
        if (reason == HelpReasonVO.SESSION_STOPPED && studentResumedAt == null) {
            return this;
        }
        Instant stamp = now.isBefore(requestedAt) ? requestedAt : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.OPEN, HelpReasonVO.SESSION_STOPPED, stamp, null, null, null);
    }

    /** Transitions an active mid-activity help/resumed ticket into a terminal all_ended completion notice. Never downgrades session_stopped. */
    public HelpRequestAggregate escalateToAllEnded(Instant now) {
        if (status == HelpRequestStatusVO.RESOLVED) {
            throw new IllegalStateException("Resolved help request cannot transition to all_ended");
        }
        if (reason == HelpReasonVO.SESSION_STOPPED) {
            return this;
        }
        if (reason == HelpReasonVO.ALL_ENDED && studentResumedAt == null) {
            return this;
        }
        Instant stamp = now.isBefore(requestedAt) ? requestedAt : now;
        return new HelpRequestAggregate(id, classroomDeviceId, ownerTeacherId, contextId, studentId,
                HelpRequestStatusVO.OPEN, HelpReasonVO.ALL_ENDED, stamp, null, null, null);
    }
}
