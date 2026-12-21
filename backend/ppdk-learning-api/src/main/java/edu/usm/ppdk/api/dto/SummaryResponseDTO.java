package edu.usm.ppdk.api.dto;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
public record SummaryResponseDTO(UUID studentId,Instant generatedAt,Instant latestReceivedAt,Instant from,Instant to,CountsResponseDTO counts,
    long completedCount,long finishedWithSkipsCount,long endedEarlyCount,long rewardCount,BigDecimal completionRate,BigDecimal firstCorrectRate,
    BigDecimal responseCoverage,BigDecimal resolutionRate,String adultAssistance,String otherDeviceSyncState,
    long plannedActivityCount,long completedActivityCount,long unstartedActivityCount,BigDecimal sessionCompletionRate) { }
