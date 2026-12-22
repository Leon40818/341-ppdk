package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record ClassroomEventDTO(
        String eventType,
        Instant occurredAt,
        UUID classroomDeviceId,
        UUID contextId,
        ClassroomDeviceResponseDTO device,
        KioskStateResponseDTO kioskState,
        DeviceLiveStateResponseDTO liveState,
        HelpRequestResponseDTO helpRequest) { }
