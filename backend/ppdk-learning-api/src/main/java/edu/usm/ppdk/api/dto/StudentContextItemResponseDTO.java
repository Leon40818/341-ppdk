package edu.usm.ppdk.api.dto;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record StudentContextItemResponseDTO(UUID contextId, String status, UUID planRevisionId, String language,
                                            Instant activatedAt, Instant closedAt,
                                            int plannedActivityCount, int completedActivityCount, int unstartedActivityCount,
                                            List<ContextPlannedActivityResponseDTO> activities) { }
