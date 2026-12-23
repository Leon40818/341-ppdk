package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record ClassroomDeviceWithStateRowPO(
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
        long version,
        Instant effectiveLastSeenAt,
        String liveScreen,
        String liveContextId,
        String liveActivityId,
        Integer liveActivityVersion,
        String liveAttemptId,
        Integer liveItemIndex,
        Integer liveItemCount,
        String liveStateJson,
        Instant liveLastInteractionAt,
        Instant liveUpdatedAt) { }
