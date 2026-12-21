package edu.usm.ppdk.domain.reporting.adapter.port;
import edu.usm.ppdk.domain.reporting.model.valobj.*;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.common.StudentId;
import java.util.*;
public interface IProgressQueryPort {
    Optional<AttemptDetailVO> detail(TeacherId owner,UUID attemptId);
    ProgressSummaryVO summary(TeacherId owner,StudentId student,ReportFilterVO filter);
    AttemptPageVO list(TeacherId owner,StudentId student,ReportFilterVO filter,int page,int pageSize);
    StudentContextPageVO listContexts(TeacherId owner,StudentId student,ReportFilterVO filter,int page,int pageSize);
}
