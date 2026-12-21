package edu.usm.ppdk.domain.reporting.model.valobj;

import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import java.time.Instant;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

public record ContextPlannedActivityVO(int position, ActivityKeyVO activity, String title,
                                       String status, UUID attemptId, Instant occurredAt) {
    private static final Set<String> VALID_STATUSES = Set.of("completed", "finished_with_skips", "ended_early", "unstarted");

    public ContextPlannedActivityVO {
        if (position < 1 || position > 3) throw new IllegalArgumentException("Invalid planned position");
        Objects.requireNonNull(activity);
        if (title == null || title.isBlank()) throw new IllegalArgumentException("Title is required");
        if (status == null || !VALID_STATUSES.contains(status)) throw new IllegalArgumentException("Invalid activity status");
        if ("unstarted".equals(status) && (attemptId != null || occurredAt != null)) {
            throw new IllegalArgumentException("Unstarted slot cannot reference an attempt");
        }
        if (!"unstarted".equals(status) && (attemptId == null || occurredAt == null)) {
            throw new IllegalArgumentException("Attempted slot requires attemptId and occurredAt");
        }
    }
}
