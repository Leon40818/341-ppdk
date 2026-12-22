package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum StageBlockReasonVO {
    NONE, BUDGET, RESOURCE;

    public static StageBlockReasonVO parse(String raw) {
        if (raw == null) throw BusinessException.invalid("stage.blockReason", "Block reason is required");
        try {
            return StageBlockReasonVO.valueOf(raw);
        } catch (IllegalArgumentException bad) {
            throw BusinessException.invalid("stage.blockReason", "Unsupported stage block reason");
        }
    }
}
