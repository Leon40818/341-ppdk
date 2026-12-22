package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;
import java.text.Normalizer;

/** Human-readable classroom tablet label (1..40 trimmed NFC Unicode code points). */
public record DeviceLabelVO(String value) {
    public DeviceLabelVO {
        if (value == null) {
            throw BusinessException.invalid("label", "Device label is required");
        }
        String normalized = Normalizer.normalize(value.strip(), Normalizer.Form.NFC);
        int length = normalized.codePointCount(0, normalized.length());
        if (length < 1 || length > 40 || !isValidText(normalized)) {
            throw BusinessException.invalid("label", "Device label must be 1..40 printable characters");
        }
        value = normalized;
    }

    private static boolean isValidText(String text) {
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (Character.isSurrogate(ch)) {
                if (Character.isHighSurrogate(ch) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1))) {
                    i++;
                    continue;
                }
                return false;
            }
            if (Character.isISOControl(ch)) return false;
        }
        return true;
    }
}
