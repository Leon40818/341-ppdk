package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import java.time.Instant;
import java.util.Objects;

/** Paired device read projection combining ClassroomDeviceAggregate with effectiveLastSeen = GREATEST(device.last_seen_at, live.updated_at). */
public record ClassroomDeviceWithStateVO(
        ClassroomDeviceAggregate device,
        Instant effectiveLastSeenAt,
        DeviceLiveStateVO liveState) {
    public ClassroomDeviceWithStateVO {
        Objects.requireNonNull(device);
        Objects.requireNonNull(effectiveLastSeenAt);
    }
}
