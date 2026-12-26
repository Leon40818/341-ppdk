package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record HelpRequestResponseDTO(
        UUID helpRequestId,
        UUID classroomDeviceId,
        String deviceLabel,
        UUID contextId,
        UUID studentId,
        String studentAlias,
        String status,
        String reason,
        Instant requestedAt,
        Instant acknowledgedAt,
        Instant resolvedAt,
        Instant studentResumedAt) { }
