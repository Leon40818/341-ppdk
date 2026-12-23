package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record KioskStateResponseDTO(
        UUID classroomDeviceId,
        UUID ownerTeacherId,
        UUID deviceId,
        String deviceLabel,
        UUID contextId,
        String contextStatus,
        String bundleDigest,
        String studentAlias,
        boolean releaseRequested,
        Instant releaseRequestedAt,
        HelpRequestResponseDTO activeHelpRequest,
        Instant serverTime) { }
