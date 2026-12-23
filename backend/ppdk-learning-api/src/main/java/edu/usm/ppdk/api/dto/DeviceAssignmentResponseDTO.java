package edu.usm.ppdk.api.dto;

public record DeviceAssignmentResponseDTO(
        ClassroomDeviceResponseDTO device,
        ContextInfoResponseDTO context,
        boolean replayed) { }
