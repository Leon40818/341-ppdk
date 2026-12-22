package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record PairingTokenResponseDTO(
        UUID tokenId,
        String token,
        String shortCode,
        String pairUrlPath,
        String suggestedLabel,
        Instant expiresAt) { }
