package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.identity.IStudentCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1/students")
public final class StudentController {
    private static final Set<String> SORT_FIELDS = Set.of("alias", "createdAt", "lastActivityAt");
    private static final Set<String> SORT_DIRS = Set.of("asc", "desc");
    private final IStudentCase students;
    public StudentController(IStudentCase students){this.students=students;}
    @PostMapping(produces="application/json")
    public Map<String, Object> create(HttpServletRequest request,HttpServletResponse response) {
        HttpInputs.query(request,Set.of());
        var body=HttpInputs.body(request);HttpInputs.fields(body,Set.of("alias","avatarKey","settings"),Set.of(),"$");
        var settings=HttpInputs.object(body.get("settings"),"settings");
        HttpInputs.fields(settings,Set.of("optionCount","soundEnabled","celebrationEnabled","rewardKind"),Set.of("language"),"settings");
        String language=settings.containsKey("language")?HttpInputs.text(settings.get("language"),"settings.language"):"en";
        var dto=new StudentCreateRequestDTO(HttpInputs.text(body.get("alias"),"alias"),HttpInputs.text(body.get("avatarKey"),"avatarKey"),
                new SupportSettingsDTO(HttpInputs.integer(settings.get("optionCount"),"settings.optionCount"),
                        HttpInputs.bool(settings.get("soundEnabled"),"settings.soundEnabled"),HttpInputs.bool(settings.get("celebrationEnabled"),"settings.celebrationEnabled"),
                        HttpInputs.text(settings.get("rewardKind"),"settings.rewardKind"),language));
        var result=students.create(SessionCookies.caller(request),dto);
        response.setStatus(201);response.setHeader("ETag","\""+result.version()+"\"");return wire(result);
    }
    @GetMapping(value="/{studentId}", produces="application/json")
    public Map<String, Object> read(@PathVariable("studentId")String id,HttpServletRequest request,HttpServletResponse response) {
        HttpInputs.query(request,Set.of());var result=students.read(SessionCookies.caller(request),HttpInputs.uuid(id));
        response.setHeader("ETag","\""+result.version()+"\"");return wire(result);
    }
    @PatchMapping(value="/{studentId}", produces="application/json")
    public Map<String, Object> update(@PathVariable("studentId")String id,HttpServletRequest request,HttpServletResponse response) {
        HttpInputs.query(request,Set.of());var student=HttpInputs.uuid(id);long expected=HttpInputs.ifMatch(request);
        var body=HttpInputs.body(request);HttpInputs.fields(body,Set.of(),Set.of("alias","avatarKey","settings","archived"),"$");
        SupportSettingsDTO settings=null;
        if(body.containsKey("settings")) {
            var s=HttpInputs.object(body.get("settings"),"settings");
            HttpInputs.fields(s,Set.of("optionCount","soundEnabled","celebrationEnabled","rewardKind"),Set.of("language"),"settings");
            String language=s.containsKey("language")?HttpInputs.text(s.get("language"),"settings.language"):"en";
            settings=new SupportSettingsDTO(HttpInputs.integer(s.get("optionCount"),"settings.optionCount"),HttpInputs.bool(s.get("soundEnabled"),"settings.soundEnabled"),
                    HttpInputs.bool(s.get("celebrationEnabled"),"settings.celebrationEnabled"),HttpInputs.text(s.get("rewardKind"),"settings.rewardKind"),language);
        }
        var dto=new StudentPatchRequestDTO(body.containsKey("alias")?HttpInputs.text(body.get("alias"),"alias"):null,
                body.containsKey("avatarKey")?HttpInputs.text(body.get("avatarKey"),"avatarKey"):null,settings,
                body.containsKey("archived")?HttpInputs.bool(body.get("archived"),"archived"):null);
        var result=students.update(SessionCookies.caller(request),student,expected,dto);
        response.setHeader("ETag","\""+result.version()+"\"");return wire(result);
    }
    @GetMapping(produces="application/json")
    public Map<String, Object> list(HttpServletRequest request) {
        HttpInputs.query(request,Set.of("page","pageSize","includeArchived","q","sortBy","sortDir"));
        String archived=request.getParameter("includeArchived");
        if(archived!=null && !archived.equals("true") && !archived.equals("false"))throw HttpInputs.malformed("includeArchived requires literal true or false");
        String q=normalizeSearchQuery(request.getParameter("q"));
        String sortBy=request.getParameter("sortBy");
        if(sortBy!=null && !SORT_FIELDS.contains(sortBy))throw HttpInputs.malformed("sortBy must be alias, createdAt, or lastActivityAt");
        String sortDir=request.getParameter("sortDir");
        if(sortDir!=null && !SORT_DIRS.contains(sortDir))throw HttpInputs.malformed("sortDir must be asc or desc");
        int page=HttpInputs.pageNumber(request,"page",0),size=HttpInputs.pageNumber(request,"pageSize",20);
        if(page<0 || size<1 || size>50)throw BusinessException.invalid("page","Invalid pagination");
        var query=new StudentListRequestDTO("true".equals(archived),q,sortBy,sortDir,page,size);
        return wirePage(students.list(SessionCookies.caller(request),query));
    }

    private static String normalizeSearchQuery(String raw) {
        if (raw == null) return null;
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (Character.isHighSurrogate(ch)) {
                if (++i == raw.length() || !Character.isLowSurrogate(raw.charAt(i))) {
                    throw HttpInputs.malformed("q must contain valid Unicode text");
                }
            } else if (ch == 0 || Character.isLowSurrogate(ch)) {
                throw HttpInputs.malformed("q must contain valid Unicode text");
            }
        }
        String trimmed = Normalizer.normalize(raw.strip(), Normalizer.Form.NFC);
        if (trimmed.codePointCount(0, trimmed.length()) > 40) {
            throw HttpInputs.malformed("q must contain at most 40 Unicode characters");
        }
        return trimmed.isEmpty() ? null : trimmed;
    }

    static Map<String, Object> wire(StudentResponseDTO student) {
        var body = new LinkedHashMap<String, Object>();
        body.put("id", student.id());
        body.put("ownerTeacherId", student.ownerTeacherId());
        body.put("alias", student.alias());
        body.put("avatarKey", student.avatarKey());
        body.put("settings", student.settings());
        body.put("archived", student.archived());
        body.put("version", student.version());
        if (student.lastActivityAt() != null) {
            body.put("lastActivityAt", student.lastActivityAt());
        }
        return body;
    }

    static Map<String, Object> wirePage(StudentPageResponseDTO page) {
        var body = new LinkedHashMap<String, Object>();
        body.put("items", page.items().stream().map(StudentController::wire).toList());
        body.put("page", page.page());
        body.put("pageSize", page.pageSize());
        body.put("total", page.total());
        return body;
    }
}
