package edu.usm.ppdk.domain.curriculum.model.valobj;

import java.util.List;
import java.util.Objects;

/** Lightweight immutable activity catalog summary without loading definition_json. */
public record ActivitySummaryVO(ActivityKeyVO key, String title, String type, int schemaVersion,
                                String locale, int itemCount, String digest, List<String> availableLocales) {
    public ActivitySummaryVO {
        Objects.requireNonNull(key, "Activity key is required");
        Objects.requireNonNull(title, "Activity title is required");
        Objects.requireNonNull(type, "Activity type is required");
        Objects.requireNonNull(locale, "Activity locale is required");
        Objects.requireNonNull(digest, "Activity digest is required");
        Objects.requireNonNull(availableLocales, "Available locales are required");
        availableLocales = List.copyOf(availableLocales);
        if (availableLocales.isEmpty()) {
            throw new IllegalArgumentException("At least one available locale is required");
        }
    }

    public ActivitySummaryVO(ActivityKeyVO key, String title, String type, int schemaVersion,
                             String locale, int itemCount, String digest) {
        this(key, title, type, schemaVersion, locale, itemCount, digest, List.of(locale));
    }
}
