package edu.usm.ppdk.api.dto;

import java.util.UUID;

public record PairDeviceRequestDTO(String code, UUID deviceId, String label) { }
