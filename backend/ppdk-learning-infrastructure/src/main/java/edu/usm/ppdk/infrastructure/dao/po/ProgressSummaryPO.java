package edu.usm.ppdk.infrastructure.dao.po;
import java.time.Instant;
public record ProgressSummaryPO(String countsJson,long completedCount,long finishedWithSkipsCount,long endedEarlyCount,long rewardCount,Instant latestReceivedAt,long plannedActivityCount,long completedActivityCount,long unstartedActivityCount) { }
