package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Instant;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/** Single-row latest live observation snapshot for a paired classroom device (BR-40, <= 4 KiB). */
public record DeviceLiveStateVO(
        ClassroomDeviceId classroomDeviceId,
        DeviceScreenVO screen,
        ContextId contextId,
        String activityId,
        Integer activityVersion,
        UUID attemptId,
        Integer itemIndex,
        Integer itemCount,
        String displaySeed,
        LiveStageMirrorVO stage,
        Map<String, PlanActivityStatusVO> planActivityStates,
        ResultMirrorSummaryVO resultSummary,
        Instant lastInteractionAt,
        Instant updatedAt) {

    private static final Pattern ACTIVITY_ID = Pattern.compile("^[a-z][a-z0-9-]{0,63}$");

    public DeviceLiveStateVO {
        Objects.requireNonNull(classroomDeviceId);
        Objects.requireNonNull(screen);
        Objects.requireNonNull(lastInteractionAt);
        Objects.requireNonNull(updatedAt);
        if (activityId != null && !ACTIVITY_ID.matcher(activityId).matches()) {
            throw BusinessException.invalid("activityId", "Invalid activityId syntax");
        }
        if (activityVersion != null && activityVersion < 1) {
            throw BusinessException.invalid("activityVersion", "activityVersion must be >= 1");
        }
        if (itemCount != null && (itemCount < 1 || itemCount > 20)) {
            throw BusinessException.invalid("itemCount", "itemCount must be within 1..20");
        }
        if (itemIndex != null && (itemIndex < 0 || itemIndex > 19 || (itemCount != null && itemIndex >= itemCount))) {
            throw BusinessException.invalid("itemIndex", "itemIndex is outside itemCount bounds");
        }
        if (displaySeed != null && displaySeed.length() > 160) {
            throw BusinessException.invalid("displaySeed", "displaySeed must be at most 160 characters");
        }
        if (planActivityStates != null) {
            if (planActivityStates.size() > 3) {
                throw BusinessException.invalid("planActivityStates", "At most 3 plan activity states are allowed");
            }
            var copy = new LinkedHashMap<String, PlanActivityStatusVO>();
            for (var entry : planActivityStates.entrySet()) {
                if (entry.getKey() == null || !ACTIVITY_ID.matcher(entry.getKey()).matches() || entry.getValue() == null) {
                    throw BusinessException.invalid("planActivityStates", "Invalid planActivityStates key or value");
                }
                copy.put(entry.getKey(), entry.getValue());
            }
            planActivityStates = Collections.unmodifiableMap(copy);
        }
    }
}
