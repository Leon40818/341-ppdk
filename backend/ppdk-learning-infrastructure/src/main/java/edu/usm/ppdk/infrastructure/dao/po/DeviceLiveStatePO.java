package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record DeviceLiveStatePO(
        String classroomDeviceId,
        String ownerTeacherId,
        String screen,
        String contextId,
        String activityId,
        Integer activityVersion,
        String attemptId,
        Integer itemIndex,
        Integer itemCount,
        String stateJson,
        Instant lastInteractionAt,
        Instant updatedAt) { }
