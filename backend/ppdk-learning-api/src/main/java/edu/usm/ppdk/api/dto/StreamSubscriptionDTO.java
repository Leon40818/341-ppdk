package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record StreamSubscriptionDTO(
        UUID sessionId,
        Instant effectiveExpiry,
        UUID teacherId,
        UUID classroomDeviceId) { }
