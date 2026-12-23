package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record ClassroomDeviceResponseDTO(
        UUID classroomDeviceId,
        UUID ownerTeacherId,
        UUID deviceId,
        String label,
        String status,
        boolean online,
        Instant pairedAt,
        Instant lastSeenAt,
        Instant releaseRequestedAt,
        long version,
        AssignedStudentSummaryDTO currentStudent,
        AssignedContextSummaryDTO currentContext,
        DeviceLiveStateResponseDTO liveState,
        HelpRequestResponseDTO openHelpRequest) { }
