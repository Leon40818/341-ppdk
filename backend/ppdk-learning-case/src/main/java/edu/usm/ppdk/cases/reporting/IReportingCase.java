package edu.usm.ppdk.cases.reporting;
import edu.usm.ppdk.api.dto.*;
import java.util.UUID;
public interface IReportingCase {
    AttemptDetailResponseDTO detail(CallerSecurityDTO caller,UUID attemptId);
    SummaryResponseDTO summary(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO filter);
    AttemptPageResponseDTO list(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO filter,int page,int pageSize);
    StudentContextListResponseDTO listContexts(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO filter,int page,int pageSize);
}
