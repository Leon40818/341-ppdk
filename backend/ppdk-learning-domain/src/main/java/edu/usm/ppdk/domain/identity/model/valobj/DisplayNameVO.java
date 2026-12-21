package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

import java.text.Normalizer;

public record DisplayNameVO(String value) {
    public DisplayNameVO {
        value = normalize(value);
    }

    private static String normalize(String raw) {
        if (raw == null) {
            throw BusinessException.invalid("displayName", "Display name is required");
        }
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (Character.isHighSurrogate(ch)) {
                if (++i == raw.length() || !Character.isLowSurrogate(raw.charAt(i))) {
                    throw BusinessException.invalid("displayName", "Display name must contain valid Unicode text");
                }
            } else if (ch == 0 || Character.isLowSurrogate(ch)) {
                throw BusinessException.invalid("displayName", "Display name must contain valid Unicode text");
            }
        }
        String normalized = Normalizer.normalize(raw.strip(), Normalizer.Form.NFC);
        int length = normalized.codePointCount(0, normalized.length());
        if (normalized.isBlank() || length < 1 || length > 100) {
            throw BusinessException.invalid("displayName", "Display name must contain 1 to 100 Unicode characters");
        }
        return normalized;
    }
}
