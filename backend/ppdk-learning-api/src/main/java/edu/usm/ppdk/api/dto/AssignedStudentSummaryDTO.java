package edu.usm.ppdk.api.dto;

import java.util.UUID;

public record AssignedStudentSummaryDTO(
        UUID id,
        String alias,
        String avatarKey,
        String language) { }
