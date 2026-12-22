package edu.usm.ppdk.domain.classroom.model.aggregate;

import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceStatusVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLabelVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Paired student tablet aggregate owned by a teacher; currentContextId is the single source of truth for assignment. */
public record ClassroomDeviceAggregate(
        ClassroomDeviceId id,
        TeacherId ownerTeacherId,
        UUID deviceId,
        DeviceLabelVO label,
        ClassroomDeviceStatusVO status,
        ContextId currentContextId,
        StudentId currentStudentId,
        Instant releaseRequestedAt,
        Instant pairedAt,
        Instant lastSeenAt,
        Instant unpairedAt,
        long version) {

    public static final Duration ONLINE_FRESHNESS = Duration.ofSeconds(45);

    public ClassroomDeviceAggregate {
        Objects.requireNonNull(id);
        Objects.requireNonNull(ownerTeacherId);
        Objects.requireNonNull(deviceId);
        Objects.requireNonNull(label);
        Objects.requireNonNull(status);
        Objects.requireNonNull(pairedAt);
        Objects.requireNonNull(lastSeenAt);
        if (version < 1) throw new IllegalArgumentException("Device version must be >= 1");
        boolean validState = (status == ClassroomDeviceStatusVO.PAIRED && unpairedAt == null)
                || (status == ClassroomDeviceStatusVO.UNPAIRED && unpairedAt != null
                && currentContextId == null && currentStudentId == null && releaseRequestedAt == null);
        boolean validAssignment = (currentContextId == null && currentStudentId == null && releaseRequestedAt == null)
                || (currentContextId != null && currentStudentId != null);
        if (!validState || !validAssignment) {
            throw new IllegalArgumentException("Invalid classroom device state or assignment invariants");
        }
    }

    public static ClassroomDeviceAggregate pairNew(ClassroomDeviceId id, TeacherId ownerTeacherId, UUID deviceId,
                                                   DeviceLabelVO label, Instant now) {
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, label, ClassroomDeviceStatusVO.PAIRED,
                null, null, null, now, now, null, 1L);
    }

    public void requireOwnedPaired(TeacherId teacher) {
        if (!ownerTeacherId.equals(teacher) || status != ClassroomDeviceStatusVO.PAIRED) {
            throw new BusinessException("RESOURCE_NOT_FOUND", "Classroom device was not found");
        }
    }

    public void requirePairedKiosk() {
        if (status != ClassroomDeviceStatusVO.PAIRED) {
            throw new BusinessException("AUTH_REQUIRED", "Current authentication is required");
        }
    }

    public boolean isOnlineAt(Instant effectiveLastSeen, Instant now) {
        if (status != ClassroomDeviceStatusVO.PAIRED) return false;
        Instant seen = effectiveLastSeen != null && effectiveLastSeen.isAfter(lastSeenAt) ? effectiveLastSeen : lastSeenAt;
        return !seen.isBefore(now.minus(ONLINE_FRESHNESS));
    }

    public ClassroomDeviceAggregate assign(ContextId contextId, StudentId studentId, Instant now) {
        Objects.requireNonNull(contextId);
        Objects.requireNonNull(studentId);
        requirePairedKiosk();
        if (currentContextId != null) {
            throw new BusinessException("DEVICE_BUSY", "Classroom tablet already has an assigned learning session");
        }
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, label, status,
                contextId, studentId, null, pairedAt, max(lastSeenAt, now), null, Math.incrementExact(version));
    }

    public ClassroomDeviceAggregate requestRelease(Instant now) {
        requirePairedKiosk();
        if (currentContextId == null) return this;
        if (releaseRequestedAt != null) return this;
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, label, status,
                currentContextId, currentStudentId, now, pairedAt, lastSeenAt, null, Math.incrementExact(version));
    }

    public ClassroomDeviceAggregate completeRelease(Instant now) {
        requirePairedKiosk();
        if (currentContextId == null && currentStudentId == null && releaseRequestedAt == null) return this;
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, label, status,
                null, null, null, pairedAt, max(lastSeenAt, now), null, Math.incrementExact(version));
    }

    public ClassroomDeviceAggregate rename(DeviceLabelVO nextLabel, long expectedVersion, Instant now) {
        Objects.requireNonNull(nextLabel);
        requirePairedKiosk();
        if (version != expectedVersion) {
            throw new BusinessException("VERSION_MISMATCH", "Classroom device version does not match");
        }
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, nextLabel, status,
                currentContextId, currentStudentId, releaseRequestedAt, pairedAt, lastSeenAt, null, Math.incrementExact(version));
    }

    public ClassroomDeviceAggregate unpair(Instant now) {
        if (status == ClassroomDeviceStatusVO.UNPAIRED) return this;
        Instant stamp = max(pairedAt, now);
        return new ClassroomDeviceAggregate(id, ownerTeacherId, deviceId, label, ClassroomDeviceStatusVO.UNPAIRED,
                null, null, null, pairedAt, lastSeenAt, stamp, Math.incrementExact(version));
    }

    private static Instant max(Instant a, Instant b) {
        return b.isBefore(a) ? a : b;
    }
}
