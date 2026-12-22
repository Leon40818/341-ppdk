package edu.usm.ppdk.types.common;

import java.util.Objects;
import java.util.UUID;

/** Stable paired classroom tablet identity across identity, classroom, and trigger boundaries. */
public record ClassroomDeviceId(UUID value) {
    public ClassroomDeviceId {
        Objects.requireNonNull(value, "Classroom device ID is required");
    }
}
