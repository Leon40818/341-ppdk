package edu.usm.ppdk.types.common;

import java.util.Objects;
import java.util.UUID;

/** Distraction-free learner Ask-Teacher help request identity. */
public record HelpRequestId(UUID value) {
    public HelpRequestId {
        Objects.requireNonNull(value, "Help request ID is required");
    }
}
