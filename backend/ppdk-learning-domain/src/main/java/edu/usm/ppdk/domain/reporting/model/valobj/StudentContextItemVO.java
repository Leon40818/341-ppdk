package edu.usm.ppdk.domain.reporting.model.valobj;

import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

public record StudentContextItemVO(UUID contextId, String status, UUID planRevisionId, String language,
                                   Instant activatedAt, Instant closedAt,
                                   int plannedActivityCount, int completedActivityCount, int unstartedActivityCount,
                                   List<ContextPlannedActivityVO> activities) {
    public StudentContextItemVO {
        Objects.requireNonNull(contextId);
        if (!"ACTIVE".equals(status) && !"CLOSED".equals(status)) throw new IllegalArgumentException("Invalid context status");
        Objects.requireNonNull(planRevisionId);
        if (!"en".equals(language) && !"ms".equals(language)) throw new IllegalArgumentException("Invalid context language");
        Objects.requireNonNull(activatedAt);
        Objects.requireNonNull(activities);
        activities = List.copyOf(activities);
        if (activities.isEmpty() || activities.size() > 3 || plannedActivityCount != activities.size()
                || completedActivityCount < 0 || unstartedActivityCount < 0
                || completedActivityCount + unstartedActivityCount > plannedActivityCount) {
            throw new IllegalArgumentException("Invalid planned session counts");
        }
    }
}
