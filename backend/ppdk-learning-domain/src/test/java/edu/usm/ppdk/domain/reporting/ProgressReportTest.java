package edu.usm.ppdk.domain.reporting;
import edu.usm.ppdk.domain.learning.model.valobj.CountsVO;
import edu.usm.ppdk.domain.reporting.model.valobj.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import static org.junit.jupiter.api.Assertions.*;

class ProgressReportTest {
    @Test void sevenGoldenCombinedCountsUseRatioOfSumsInsteadOfMeanPercentages() {
        var totals=new ProgressSummaryVO(new CountsVO(31,15,12,15,2,1,1,13,2,2),3,1,3,3,Instant.EPOCH);
        assertEquals(new BigDecimal("0.428571"),totals.completionRate());assertEquals(new BigDecimal("0.800000"),totals.firstCorrectRate());
        assertEquals(new BigDecimal("0.483871"),totals.responseCoverage());assertEquals(new BigDecimal("0.483871"),totals.resolutionRate());
    }
    @Test void halfUpAtSixDecimalsUsesExactIntegerFractions() {
        var totals=new ProgressSummaryVO(new CountsVO(128,128,1,1,0,0,127,0,0,0),1,127,0,1,null);
        assertEquals(new BigDecimal("0.007813"),totals.firstCorrectRate());assertEquals(new BigDecimal("0.007813"),totals.completionRate());
        assertEquals(new BigDecimal("1.000000"),totals.responseCoverage());
    }
    @Test void emptyAndDisclosureOnlyDenominatorsReturnNullIndependently() {
        var empty=new ProgressSummaryVO(new CountsVO(0,0,0,0,0,0,0,0,0,0),0,0,0,0,null);
        assertNull(empty.completionRate());assertNull(empty.firstCorrectRate());assertNull(empty.responseCoverage());assertNull(empty.resolutionRate());
        var disclosed=new ProgressSummaryVO(new CountsVO(3,0,0,1,0,1,1,1,0,2),0,0,1,0,Instant.EPOCH);
        assertNull(disclosed.firstCorrectRate());assertEquals(new BigDecimal("0.333333"),disclosed.resolutionRate());assertEquals(new BigDecimal("0.000000"),disclosed.completionRate());
    }
    @Test void submillisecondBoundsPreserveTheSameHalfOpenSetOfStoredMillis() {
        for(Instant base:new Instant[]{Instant.EPOCH,Instant.parse("1960-01-01T00:00:00Z"),Instant.parse("2026-10-15T00:00:05Z")}) {
            var f=new ReportFilterVO(base.plusNanos(1),base.plusNanos(999_999),null);
            assertEquals(base.plusNanos(1),f.from());assertEquals(base.plusMillis(1),f.queryFrom());assertEquals(base.plusMillis(1),f.queryTo());
            for(int n=-2;n<=3;n++){var stored=base.plusMillis(n);assertEquals(!stored.isBefore(f.from()) && stored.isBefore(f.to()),!stored.isBefore(f.queryFrom()) && stored.isBefore(f.queryTo()));}
            assertEquals(base,new ReportFilterVO(base,null,null).queryFrom());
        }
    }
    @Test void filterRejectsEmptyOrInvalidSlugsRangesAndUnrepresentableYears() {
        for(String slug:new String[]{""," Object","UPPER","object_recognition","x".repeat(65)})assertThrows(BusinessException.class,()->new ReportFilterVO(null,null,slug));
        assertThrows(BusinessException.class,()->new ReportFilterVO(Instant.EPOCH,Instant.EPOCH,null));
        assertThrows(BusinessException.class,()->new ReportFilterVO(Instant.EPOCH,Instant.EPOCH.minusNanos(1),null));
        assertThrows(BusinessException.class,()->new ReportFilterVO(Instant.MAX,null,null));
        assertThrows(BusinessException.class,()->new ReportFilterVO(Instant.MIN,null,null));
        assertNull(new ReportFilterVO(null,null,"valid-absent").queryTo());
    }
    @Test void emptyFarPageRetainsTotalAndResultsAreImmutable() {
        var mutable=new ArrayList<AttemptListItemVO>();var page=new AttemptPageVO(mutable,Integer.MAX_VALUE,50,7);mutable.clear();
        assertEquals(7,page.total());assertEquals(Integer.MAX_VALUE,page.page());assertThrows(UnsupportedOperationException.class,()->page.items().add(null));
        assertThrows(IllegalArgumentException.class,()->new AttemptPageVO(mutable,0,51,0));
    }
    @Test void plannedSessionCompletionRateOverridesAttemptRatioWhenClosedSessionsExist() {
        var oneOfThree=new ProgressSummaryVO(new CountsVO(5,5,5,5,0,0,0,0,0,0),1,0,0,1,Instant.EPOCH,3,1,2);
        assertEquals(new BigDecimal("0.333333"),oneOfThree.sessionCompletionRate());
        assertEquals(new BigDecimal("0.333333"),oneOfThree.completionRate());
        var activeOnly=new ProgressSummaryVO(new CountsVO(5,5,5,5,0,0,0,0,0,0),1,1,0,1,Instant.EPOCH,0,0,0);
        assertNull(activeOnly.sessionCompletionRate());
        assertEquals(new BigDecimal("0.500000"),activeOnly.completionRate());
    }
}
