package edu.usm.ppdk.trigger.http;
import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.learning.IAttemptCase;
import edu.usm.ppdk.cases.reporting.IReportingCase;
import jakarta.servlet.http.*;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.util.*;
@RestController
@Profile("db")
@RequestMapping("/api/v1/attempts")
public final class AttemptController {
    private final IAttemptCase attempts;
    private final IReportingCase reporting;
    private final SlidingWindowRateLimiter uploadLimiter;
    public AttemptController(IAttemptCase attempts, IReportingCase reporting,
                             @Qualifier("attemptUploadRateLimiter") SlidingWindowRateLimiter uploadLimiter) {
        this.attempts = attempts; this.reporting = reporting; this.uploadLimiter = uploadLimiter;
    }
    @PutMapping(value="/{attemptId}", produces="application/json")
    public AttemptReceiptResponseDTO receive(@PathVariable("attemptId")String id,HttpServletRequest request,HttpServletResponse response) {
        HttpInputs.query(request,Set.of());var path=HttpInputs.uuid(id);var body=HttpInputs.body(request);
        uploadLimiter.acquire(principalKey(request));
        var document=new LinkedHashMap<String,Object>();body.forEach((k,v)->document.put((String)k,v));
        var result=attempts.receive(SessionCookies.caller(request),path,new AttemptDocumentRequestDTO(document));response.setStatus(result.replayed()?200:201);return result;
    }
    @GetMapping(value="/{attemptId}", produces="application/json")
    public AttemptDetailResponseDTO detail(@PathVariable("attemptId")String id,HttpServletRequest request) {HttpInputs.query(request,Set.of());return reporting.detail(SessionCookies.caller(request),HttpInputs.uuid(id));}
    private static String principalKey(HttpServletRequest request) {
        String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        Object attr = request.getAttribute(SessionAuthenticationFilter.SESSION);
        if (attr instanceof SessionSecurityDTO security && security.session() != null) {
            var session = security.session();
            if ("KIOSK".equals(session.mode()) && session.classroomDeviceId() != null) {
                return "KIOSK:" + session.classroomDeviceId() + '\u0000' + ip;
            }
            if ("TEACHER".equals(session.mode()) && session.teacherId() != null) {
                return "TEACHER:" + session.teacherId() + '\u0000' + ip;
            }
        }
        return "IP:" + ip;
    }
}
