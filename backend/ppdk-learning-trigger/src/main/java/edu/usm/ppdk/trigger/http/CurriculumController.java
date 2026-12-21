package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.curriculum.ICurriculumCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;
import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1")
public final class CurriculumController {
    private final ICurriculumCase curriculum;
    public CurriculumController(ICurriculumCase curriculum){this.curriculum=curriculum;}
    @GetMapping(value="/activities", produces="application/json")
    public Map<String,Object> list(HttpServletRequest request){
        HttpInputs.query(request,Set.of("locale"));
        return Map.of("items",curriculum.listActivities(SessionCookies.caller(request),request.getParameter("locale")));
    }
    @GetMapping(value="/activities/{activityId}/versions/{version}", produces="application/json")
    public ActivityDefinitionResponseDTO read(@PathVariable("activityId")String id,@PathVariable("version")String version,HttpServletRequest request){
        HttpInputs.query(request,Set.of("locale"));
        if(!id.matches("[a-z][a-z0-9-]{0,63}"))throw HttpInputs.malformed("Invalid activity slug syntax");
        return curriculum.readActivity(SessionCookies.caller(request),id,HttpInputs.version(version),request.getParameter("locale"));
    }
    @GetMapping(value="/students/{studentId}/plan", produces="application/json")
    public PlanResponseDTO readPlan(@PathVariable("studentId")String id,HttpServletRequest request,HttpServletResponse response){
        HttpInputs.query(request,Set.of());var result=curriculum.readPlan(SessionCookies.caller(request),HttpInputs.uuid(id));
        response.setHeader("ETag","\""+result.version()+"\"");return result;
    }
    @PutMapping(value="/students/{studentId}/plan", produces="application/json")
    public PlanResponseDTO replacePlan(@PathVariable("studentId")String id,HttpServletRequest request,HttpServletResponse response){
        HttpInputs.query(request,Set.of());var student=HttpInputs.uuid(id);long expected=HttpInputs.ifMatch(request);
        var body=HttpInputs.body(request);HttpInputs.fields(body,Set.of("entries"),Set.of(),"$");
        if(!(body.get("entries") instanceof List<?> entries) || entries.size()>3)throw BusinessException.invalid("entries","Zero to three plan entries are required");
        var values=entries.stream().map(value -> {
            var e=HttpInputs.object(value,"entries");HttpInputs.fields(e,Set.of("activityId","activityVersion"),Set.of(),"entries");
            return new PlanEntryDTO(HttpInputs.text(e.get("activityId"),"entries.activityId"),HttpInputs.integer(e.get("activityVersion"),"entries.activityVersion"));
        }).toList();
        var result=curriculum.replacePlan(SessionCookies.caller(request),student,expected,values);
        response.setHeader("ETag","\""+result.version()+"\"");return result;
    }
}
