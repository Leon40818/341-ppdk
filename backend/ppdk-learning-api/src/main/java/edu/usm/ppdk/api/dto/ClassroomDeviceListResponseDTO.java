package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.List;

public record ClassroomDeviceListResponseDTO(
        List<ClassroomDeviceResponseDTO> devices,
        int maxPairedDevices,
        Instant serverTime) { }
