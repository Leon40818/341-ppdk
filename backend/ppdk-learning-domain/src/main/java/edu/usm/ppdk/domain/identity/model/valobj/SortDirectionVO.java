package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

public enum SortDirectionVO {
    ASC("asc"),
    DESC("desc");

    private final String wireName;

    SortDirectionVO(String wireName) {
        this.wireName = wireName;
    }

    public String wireName() {
        return wireName;
    }

    public static SortDirectionVO parseOrDefault(String raw) {
        if (raw == null) return DESC;
        return switch (raw) {
            case "asc" -> ASC;
            case "desc" -> DESC;
            default -> throw new BusinessException("MALFORMED_REQUEST", "sortDir must be asc or desc");
        };
    }
}
