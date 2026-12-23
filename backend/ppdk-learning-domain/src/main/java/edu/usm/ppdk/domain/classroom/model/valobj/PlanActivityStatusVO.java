package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum PlanActivityStatusVO {
    LATER, UP_NEXT, IN_PROGRESS, FINISHED, ENDED_EARLY;

    public static PlanActivityStatusVO parse(String raw) {
        if (raw == null) throw BusinessException.invalid("planActivityStates", "Plan activity status is required");
        try {
            return PlanActivityStatusVO.valueOf(raw);
        } catch (IllegalArgumentException bad) {
            throw BusinessException.invalid("planActivityStates", "Unsupported plan activity status");
        }
    }
}
