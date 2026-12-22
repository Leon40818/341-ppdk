package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record AssignedContextSummaryDTO(
        UUID contextId,
        String status,
        String bundleDigest,
        int plannedActivityCount,
        Instant createdAt,
        Instant activatedAt) { }
