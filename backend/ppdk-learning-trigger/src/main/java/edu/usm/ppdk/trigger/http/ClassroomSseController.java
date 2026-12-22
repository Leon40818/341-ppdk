package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.cases.classroom.IClassroomStreamCase;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1")
public final class ClassroomSseController {
    private static final String SSE_CACHE_CONTROL = "no-cache, no-store, no-transform";

    private final IClassroomStreamCase streams;
    private final ClassroomSseRegistry registry;

    public ClassroomSseController(IClassroomStreamCase streams, ClassroomSseRegistry registry) {
        this.streams = streams;
        this.registry = registry;
    }

    @GetMapping(value = "/classroom/events", produces = "text/event-stream;charset=UTF-8")
    public SseEmitter streamClassroomEvents(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var subscription = streams.authorizeTeacherStream(SessionCookies.caller(request));
        applyUnbufferedSseHeaders(response);
        return registry.registerTeacher(subscription);
    }

    @GetMapping(value = "/kiosk/events", produces = "text/event-stream;charset=UTF-8")
    public SseEmitter streamKioskEvents(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var subscription = streams.authorizeKioskStream(SessionCookies.caller(request));
        applyUnbufferedSseHeaders(response);
        return registry.registerKiosk(subscription);
    }

    private static void applyUnbufferedSseHeaders(HttpServletResponse response) {
        response.setHeader("Cache-Control", SSE_CACHE_CONTROL);
        response.setHeader("X-Accel-Buffering", "no");
    }
}
