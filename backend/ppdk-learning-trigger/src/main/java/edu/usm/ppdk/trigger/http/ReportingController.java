package edu.usm.ppdk.trigger.http;
import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.reporting.IReportingCase;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1/students/{studentId}")
public final class ReportingController {
    private final IReportingCase reporting;
    public ReportingController(IReportingCase reporting){this.reporting=reporting;}
    @GetMapping(value="/summary", produces="application/json")
    public SummaryResponseDTO summary(@PathVariable("studentId")String id,HttpServletRequest request) {
        HttpInputs.query(request,Set.of("from","to","activityId"));
        return reporting.summary(SessionCookies.caller(request),HttpInputs.uuid(id),filter(request));
    }
    @GetMapping(value="/attempts", produces="application/json")
    public AttemptPageResponseDTO list(@PathVariable("studentId")String id,HttpServletRequest request) {
        HttpInputs.query(request,Set.of("page","pageSize","from","to","activityId"));
        return reporting.list(SessionCookies.caller(request),HttpInputs.uuid(id),filter(request),HttpInputs.pageNumber(request,"page",0),HttpInputs.pageNumber(request,"pageSize",20));
    }
    @GetMapping(value="/contexts", produces="application/json")
    public StudentContextListResponseDTO listContexts(@PathVariable("studentId")String id,HttpServletRequest request) {
        HttpInputs.query(request,Set.of("page","pageSize","from","to","activityId"));
        return reporting.listContexts(SessionCookies.caller(request),HttpInputs.uuid(id),filter(request),HttpInputs.pageNumber(request,"page",0),HttpInputs.pageNumber(request,"pageSize",20));
    }
    private ReportFilterRequestDTO filter(HttpServletRequest request) {
        return new ReportFilterRequestDTO(HttpInputs.instant(request.getParameter("from"),"from"),HttpInputs.instant(request.getParameter("to"),"to"),request.getParameter("activityId"));
    }
}
