package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;
import java.util.Set;

/** Read-only summary of LearningResult.tsx displayed when a student tablet is on RESULT or BREAK. */
public record ResultMirrorSummaryVO(
        String state,
        String rewardKind,
        int skippedItems,
        boolean resting) {
    private static final Set<String> STATES = Set.of("completed", "finished_with_skips", "ended_early");
    private static final Set<String> REWARDS = Set.of("STAR", "LEAF");

    public ResultMirrorSummaryVO {
        if (state == null || !STATES.contains(state)) {
            throw BusinessException.invalid("resultSummary.state", "Unsupported result summary state");
        }
        if (rewardKind != null && !REWARDS.contains(rewardKind)) {
            throw BusinessException.invalid("resultSummary.rewardKind", "Unsupported reward kind");
        }
        if (skippedItems < 0 || skippedItems > 20) {
            throw BusinessException.invalid("resultSummary.skippedItems", "Skipped items must be within 0..20");
        }
    }
}
