package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;
import java.util.List;
import java.util.Objects;

/** Exact semantic mirror of LearningStage.tsx & LearningAttempt.tsx for read-only teacher observation. */
public record LiveStageMirrorVO(
        String selectedChoiceId,
        List<String> orderedChoiceIds,
        int helpStep,
        boolean hinted,
        boolean demonstrated,
        boolean terminal,
        StageFeedbackKindVO feedbackKind,
        StageBlockReasonVO blockReason,
        boolean soundEnabled,
        boolean paused) {

    public LiveStageMirrorVO {
        if (selectedChoiceId != null && (selectedChoiceId.isEmpty() || selectedChoiceId.length() > 64)) {
            throw BusinessException.invalid("stage.selectedChoiceId", "Selected choice ID must be 1..64 characters");
        }
        if (orderedChoiceIds == null || orderedChoiceIds.size() > 3) {
            throw BusinessException.invalid("stage.orderedChoiceIds", "At most 3 ordered choice IDs are allowed");
        }
        for (String id : orderedChoiceIds) {
            if (id == null || id.isEmpty() || id.length() > 64) {
                throw BusinessException.invalid("stage.orderedChoiceIds", "Ordered choice ID must be 1..64 characters");
            }
        }
        orderedChoiceIds = List.copyOf(orderedChoiceIds);
        if (helpStep < 0 || helpStep > 2) {
            throw BusinessException.invalid("stage.helpStep", "Help step must be 0, 1, or 2");
        }
        Objects.requireNonNull(feedbackKind, "Feedback kind is required");
        Objects.requireNonNull(blockReason, "Block reason is required");
    }
}
