package edu.usm.ppdk.domain.reporting.model.valobj;
import edu.usm.ppdk.domain.learning.model.valobj.CountsVO;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.Objects;

/** 统计只使用整数累计值，不平均每次练习的百分比。 */
public record ProgressSummaryVO(CountsVO counts, long completedCount, long finishedWithSkipsCount, long endedEarlyCount,
                                long rewardCount, Instant latestReceivedAt,
                                long plannedActivityCount, long completedActivityCount, long unstartedActivityCount) {
    public ProgressSummaryVO {
        Objects.requireNonNull(counts);
        if (completedCount < 0 || finishedWithSkipsCount < 0 || endedEarlyCount < 0 || rewardCount < 0
                || plannedActivityCount < 0 || completedActivityCount < 0 || unstartedActivityCount < 0
                || completedActivityCount > plannedActivityCount || unstartedActivityCount > plannedActivityCount
                || Math.addExact(completedActivityCount, unstartedActivityCount) > plannedActivityCount) {
            throw new IllegalArgumentException("Invalid report count");
        }
    }
    public ProgressSummaryVO(CountsVO counts, long completedCount, long finishedWithSkipsCount,
                             long endedEarlyCount, long rewardCount, Instant latestReceivedAt) {
        this(counts, completedCount, finishedWithSkipsCount, endedEarlyCount, rewardCount, latestReceivedAt, 0, 0, 0);
    }
    public BigDecimal sessionCompletionRate() { return ratio(completedActivityCount, plannedActivityCount); }
    public BigDecimal completionRate() {
        if (plannedActivityCount > 0) {
            return sessionCompletionRate();
        }
        return ratio(completedCount, Math.addExact(Math.addExact(completedCount, finishedWithSkipsCount), endedEarlyCount));
    }
    public BigDecimal firstCorrectRate(){return ratio(counts.firstCorrectUnassisted(),counts.firstSubmitted());}
    public BigDecimal responseCoverage(){return ratio(counts.firstSubmitted(),counts.plannedItems());}
    public BigDecimal resolutionRate(){return ratio(counts.resolvedItems(),counts.plannedItems());}
    private static BigDecimal ratio(long numerator,long denominator) {
        return denominator==0?null:BigDecimal.valueOf(numerator).divide(BigDecimal.valueOf(denominator),6,RoundingMode.HALF_UP);
    }
}
