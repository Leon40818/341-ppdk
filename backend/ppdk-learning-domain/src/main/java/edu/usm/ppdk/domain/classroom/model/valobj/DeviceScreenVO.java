package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum DeviceScreenVO {
    STANDBY, PREPARING, PLAN, ATTEMPT, RESULT, BREAK, ASKING_TEACHER;

    public static DeviceScreenVO parse(String raw) {
        if (raw == null) throw BusinessException.invalid("screen", "Device screen is required");
        try {
            return DeviceScreenVO.valueOf(raw);
        } catch (IllegalArgumentException bad) {
            throw BusinessException.invalid("screen", "Unsupported device screen");
        }
    }
}
