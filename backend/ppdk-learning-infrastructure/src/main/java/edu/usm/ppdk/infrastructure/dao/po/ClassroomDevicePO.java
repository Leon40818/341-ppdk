package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record ClassroomDevicePO(
        String id,
        String ownerTeacherId,
        String deviceId,
        String label,
        String status,
        String currentContextId,
        String currentStudentId,
        Instant releaseRequestedAt,
        Instant pairedAt,
        Instant lastSeenAt,
        Instant unpairedAt,
        long version) { }
