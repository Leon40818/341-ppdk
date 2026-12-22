package edu.usm.ppdk.api.dto;

public record ResultMirrorSummaryDTO(
        String state,
        String rewardKind,
        int skippedItems,
        boolean resting) { }
