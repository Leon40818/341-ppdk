package edu.usm.ppdk.domain.reporting.model.valobj;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.learning.model.valobj.*;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

public record AttemptListItemVO(UUID attemptId,UUID contextId,ActivityKeyVO activity,AttemptStateVO state,Instant occurredAt,Instant receivedAt,long activeMs,CountsVO counts) {
    public AttemptListItemVO {
        Objects.requireNonNull(attemptId);Objects.requireNonNull(contextId);Objects.requireNonNull(activity);Objects.requireNonNull(state);
        Objects.requireNonNull(occurredAt);Objects.requireNonNull(receivedAt);Objects.requireNonNull(counts);
        if(activeMs<0 || activeMs>86_400_000)throw new IllegalArgumentException("Invalid stored duration");
    }
}
