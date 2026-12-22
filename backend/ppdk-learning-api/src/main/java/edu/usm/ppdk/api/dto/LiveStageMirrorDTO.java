package edu.usm.ppdk.api.dto;

import java.util.List;

public record LiveStageMirrorDTO(
        String selectedChoiceId,
        List<String> orderedChoiceIds,
        int helpStep,
        boolean hinted,
        boolean demonstrated,
        boolean terminal,
        String feedbackKind,
        String blockReason,
        boolean soundEnabled,
        boolean paused) { }
