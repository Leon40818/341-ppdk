package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;
import java.text.Normalizer;

public record StudentListQueryVO(boolean includeArchived, String query,
                                 StudentSortFieldVO sortBy, SortDirectionVO sortDir,
                                 int page, int pageSize) {
    public StudentListQueryVO {
        query = normalizeQuery(query);
        sortBy = sortBy == null ? StudentSortFieldVO.CREATED_AT : sortBy;
        sortDir = sortDir == null ? SortDirectionVO.DESC : sortDir;
        if (page < 0 || pageSize < 1 || pageSize > 50) {
            throw BusinessException.invalid("page", "Invalid pagination");
        }
    }

    public static StudentListQueryVO ofDefault(boolean includeArchived, int page, int pageSize) {
        return new StudentListQueryVO(includeArchived, null, StudentSortFieldVO.CREATED_AT, SortDirectionVO.DESC, page, pageSize);
    }

    public static String normalizeQuery(String raw) {
        if (raw == null) return null;
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (Character.isHighSurrogate(ch)) {
                if (++i == raw.length() || !Character.isLowSurrogate(raw.charAt(i))) {
                    throw new BusinessException("MALFORMED_REQUEST", "q must contain valid Unicode text");
                }
            } else if (ch == 0 || Character.isLowSurrogate(ch)) {
                throw new BusinessException("MALFORMED_REQUEST", "q must contain valid Unicode text");
            }
        }
        String trimmed = Normalizer.normalize(raw.strip(), Normalizer.Form.NFC);
        if (trimmed.codePointCount(0, trimmed.length()) > 40) {
            throw new BusinessException("MALFORMED_REQUEST", "q must contain at most 40 Unicode characters");
        }
        return trimmed.isEmpty() ? null : trimmed;
    }
}
