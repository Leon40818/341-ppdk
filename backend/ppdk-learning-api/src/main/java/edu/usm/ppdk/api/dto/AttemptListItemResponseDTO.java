package edu.usm.ppdk.api.dto;
import java.time.Instant;
import java.util.UUID;
public record AttemptListItemResponseDTO(UUID attemptId,UUID contextId,String activityId,int activityVersion,String state,Instant occurredAt,Instant receivedAt,long activeMs,CountsResponseDTO counts) { }
