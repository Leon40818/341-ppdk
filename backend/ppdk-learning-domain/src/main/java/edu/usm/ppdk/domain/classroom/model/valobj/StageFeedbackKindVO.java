package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum StageFeedbackKindVO {
    NONE, TRY_AGAIN, CORRECT, DEMO_COMPLETED;

    public static StageFeedbackKindVO parse(String raw) {
        if (raw == null) throw BusinessException.invalid("stage.feedbackKind", "Feedback kind is required");
        try {
            return StageFeedbackKindVO.valueOf(raw);
        } catch (IllegalArgumentException bad) {
            throw BusinessException.invalid("stage.feedbackKind", "Unsupported stage feedback kind");
        }
    }
}
