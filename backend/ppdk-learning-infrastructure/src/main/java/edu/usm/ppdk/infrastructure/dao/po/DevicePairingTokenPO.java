package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record DevicePairingTokenPO(
        String id,
        String ownerTeacherId,
        String tokenHash,
        String shortCodeHash,
        String suggestedLabel,
        Instant createdAt,
        Instant expiresAt,
        Instant consumedAt,
        String consumedDeviceId,
        Instant revokedAt) { }
