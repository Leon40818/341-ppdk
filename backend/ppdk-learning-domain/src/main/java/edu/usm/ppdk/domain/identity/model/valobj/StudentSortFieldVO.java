package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum StudentSortFieldVO {
    ALIAS("alias"),
    CREATED_AT("createdAt"),
    LAST_ACTIVITY_AT("lastActivityAt");

    private final String wireName;

    StudentSortFieldVO(String wireName) {
        this.wireName = wireName;
    }

    public String wireName() {
        return wireName;
    }

    public static StudentSortFieldVO parseOrDefault(String raw) {
        if (raw == null) return CREATED_AT;
        return switch (raw) {
            case "alias" -> ALIAS;
            case "createdAt" -> CREATED_AT;
            case "lastActivityAt" -> LAST_ACTIVITY_AT;
            default -> throw new BusinessException("MALFORMED_REQUEST",
                    "sortBy must be alias, createdAt, or lastActivityAt");
        };
    }
}
