package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record HelpRequestPO(
        String id,
        String classroomDeviceId,
        String ownerTeacherId,
        String contextId,
        String studentId,
        String status,
        String reason,
        Instant requestedAt,
        Instant acknowledgedAt,
        Instant resolvedAt,
        Instant studentResumedAt) { }
