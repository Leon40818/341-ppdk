package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum HelpReasonVO {
    LEARNER_BUTTON("learner_button"),
    ATTEMPT_PAUSE("attempt_pause"),
    PLAN("plan"),
    RESULT("result"),
    ALL_ENDED("all_ended"),
    RECOVERY("recovery"),
    SESSION_STOPPED("session_stopped");

    private final String wire;

    HelpReasonVO(String wire) {
        this.wire = wire;
    }

    public String wire() { return wire; }

    public static HelpReasonVO parseOrDefault(String raw) {
        if (raw == null) return LEARNER_BUTTON;
        for (var v : values()) {
            if (v.wire.equals(raw)) return v;
        }
        throw BusinessException.invalid("reason", "Unsupported help request reason");
    }
}
