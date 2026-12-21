package edu.usm.ppdk.domain.curriculum.model.entity;

import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ContentRules;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

public record PlanRevisionEntity(UUID id, UUID planId, long revisionNumber, Instant createdAt, List<ActivityKeyVO> entries) {
    public PlanRevisionEntity {
        Objects.requireNonNull(id); Objects.requireNonNull(planId); Objects.requireNonNull(createdAt);
        if (revisionNumber < 1) throw new IllegalArgumentException("Invalid revision number");
        entries = validateEntries(entries);
    }
    public static List<ActivityKeyVO> validateEntries(List<ActivityKeyVO> entries) {
        var copy = ContentRules.copy(entries, 0, 3, "entries");
        if (copy.stream().map(ActivityKeyVO::id).distinct().count() != copy.size()) {
            throw BusinessException.invalid("entries", "Activity IDs must be distinct, including across versions");
        }
        return copy;
    }
}
