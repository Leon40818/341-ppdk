package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.IdentityResultDTO;
import edu.usm.ppdk.api.dto.LoginRequestDTO;
import edu.usm.ppdk.api.dto.SessionResponseDTO;
import edu.usm.ppdk.api.dto.SessionSecurityDTO;
import edu.usm.ppdk.api.dto.TeacherRegisterRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentityCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1/auth")
public class IdentityController {
    private final IIdentityCase identity;
    private final SlidingWindowRateLimiter anonymousCsrfLimiter;
    private final SlidingWindowRateLimiter registerLimiter;
    public IdentityController(IIdentityCase identity,
                              @Qualifier("anonymousCsrfRateLimiter") SlidingWindowRateLimiter anonymousCsrfLimiter,
                              @Qualifier("registerRateLimiter") SlidingWindowRateLimiter registerLimiter) {
        this.identity = identity;
        this.anonymousCsrfLimiter = anonymousCsrfLimiter;
        this.registerLimiter = registerLimiter;
    }

    @GetMapping(value="/csrf", produces="application/json")
    public Map<String, Object> csrf(HttpServletRequest request, HttpServletResponse response) {
        String credential = SessionCookies.read(request);
        Object attr = request.getAttribute(SessionAuthenticationFilter.SESSION);
        boolean createsAnonymousSession = credential == null
                || !(attr instanceof SessionSecurityDTO security)
                || security.csrfToken() == null;
        if (createsAnonymousSession) {
            String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
            anonymousCsrfLimiter.acquire("ANON_CSRF:" + ip);
        }
        var result = identity.readCsrf(credential);
        cookie(response, result);
        return Map.of("token", result.csrfToken(), "headerName", "X-CSRF-TOKEN");
    }
    @GetMapping(value="/session", produces="application/json")
    public Map<String, Object> session(HttpServletRequest request, HttpServletResponse response) {
        var result = identity.readSession(SessionCookies.read(request)); cookie(response, result);
        return wire(result.session());
    }
    @PostMapping(value="/login", produces="application/json")
    public Map<String, Object> login(HttpServletRequest request, HttpServletResponse response) {
        Object input = request.getAttribute(ApiInputFilter.BODY);
        if (!(input instanceof Map<?, ?> body) || !body.keySet().equals(Set.of("username", "password"))) {
            throw BusinessException.invalid("$", "Complete username and password fields are required");
        }
        String username = text(body.get("username"), "username", 100), password = text(body.get("password"), "password", 256);
        var result = identity.login(SessionCookies.caller(request), new LoginRequestDTO(username, password), request.getRemoteAddr());
        cookie(response, result); return wire(result.session());
    }
    @PostMapping(value="/register", produces="application/json")
    public Map<String, Object> register(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var caller = SessionCookies.caller(request);
        identity.requireRegisterAllowed(caller);
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("registrationKey", "username", "password", "displayName"), Set.of(), "$");
        var dto = new TeacherRegisterRequestDTO(
                HttpInputs.text(body.get("registrationKey"), "registrationKey"),
                HttpInputs.text(body.get("username"), "username"),
                HttpInputs.text(body.get("password"), "password"),
                HttpInputs.text(body.get("displayName"), "displayName"));
        String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        var result = identity.register(caller, dto, () -> registerLimiter.acquire("REGISTER:" + ip));
        cookie(response, result);
        response.setStatus(201);
        return wire(result.session());
    }
    @PostMapping("/logout")
    public void logout(HttpServletRequest request, HttpServletResponse response) {
        if (request.getAttribute(ApiInputFilter.BODY) != null) throw BusinessException.invalid("$", "Logout does not accept a request body");
        identity.logout(SessionCookies.caller(request)); SessionCookies.clear(response); response.setStatus(204);
    }
    private String text(Object value, String field, int max) {
        if (!(value instanceof String text) || text.codePointCount(0, text.length()) < 1 || text.codePointCount(0, text.length()) > max) {
            throw BusinessException.invalid(field, "Field length or type is invalid");
        }
        return text;
    }
    private void cookie(HttpServletResponse response, IdentityResultDTO result) {
        if (result.clearCookie()) SessionCookies.clear(response);
        if (result.credential() != null) SessionCookies.set(response, result.credential());
    }
    static Map<String, Object> wire(SessionResponseDTO session) {
        var body = new LinkedHashMap<String, Object>();
        body.put("mode", session.mode());
        if ("TEACHER".equals(session.mode())) {
            body.put("teacherId", session.teacherId());
            body.put("username", session.username());
            body.put("displayName", session.displayName());
            body.put("expiresAt", session.expiresAt());
        } else if ("KIOSK".equals(session.mode())) {
            body.put("ownerTeacherId", session.ownerTeacherId());
            body.put("classroomDeviceId", session.classroomDeviceId());
            body.put("deviceId", session.deviceId());
            body.put("deviceLabel", session.deviceLabel());
            body.put("contextId", session.contextId());
            body.put("expiresAt", session.expiresAt());
        }
        return body;
    }
}
