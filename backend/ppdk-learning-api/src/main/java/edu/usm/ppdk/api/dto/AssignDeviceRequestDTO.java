package edu.usm.ppdk.api.dto;

import java.util.UUID;

public record AssignDeviceRequestDTO(UUID studentId, UUID contextId) { }
