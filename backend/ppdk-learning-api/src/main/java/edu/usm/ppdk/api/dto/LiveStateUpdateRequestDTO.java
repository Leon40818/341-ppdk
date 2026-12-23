package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;

public record LiveStateUpdateRequestDTO(
        String screen,
        UUID contextId,
        String activityId,
        Integer activityVersion,
        UUID attemptId,
        Integer itemIndex,
        Integer itemCount,
        String displaySeed,
        LiveStageMirrorDTO stage,
        Map<String, String> planActivityStates,
        ResultMirrorSummaryDTO resultSummary,
        Instant lastInteractionAt) { }
