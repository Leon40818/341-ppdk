package edu.usm.ppdk.api.dto;

import java.time.Instant;

public record DeviceObservationSnapshotResponseDTO(
        ClassroomDeviceResponseDTO device,
        DeviceLiveStateResponseDTO liveState,
        HelpRequestResponseDTO openHelpRequest,
        LearningBundleResponseDTO bundle,
        Instant serverTime) { }
