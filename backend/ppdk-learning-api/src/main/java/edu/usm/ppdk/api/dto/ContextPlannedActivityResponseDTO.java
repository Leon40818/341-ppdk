package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.UUID;

public record ContextPlannedActivityResponseDTO(int position, String activityId, int activityVersion,
                                                String title, String status, UUID attemptId, Instant occurredAt) { }
