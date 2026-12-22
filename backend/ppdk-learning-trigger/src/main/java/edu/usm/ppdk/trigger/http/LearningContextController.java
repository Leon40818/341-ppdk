package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.ContextInfoResponseDTO;
import edu.usm.ppdk.api.dto.LearningBundleResponseDTO;
import edu.usm.ppdk.cases.learning.ILearningContextCase;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1/learning-contexts")
public final class LearningContextController {
    private final ILearningContextCase contexts;

    public LearningContextController(ILearningContextCase contexts) {
        this.contexts = contexts;
    }

    @GetMapping(value = "/{contextId}", produces = "application/json")
    public ContextInfoResponseDTO read(@PathVariable("contextId") String id, HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        return contexts.read(SessionCookies.caller(request), HttpInputs.uuid(id));
    }

    @GetMapping(value = "/{contextId}/bundle", produces = "application/json")
    public LearningBundleResponseDTO bundle(@PathVariable("contextId") String id, HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        return contexts.bundle(SessionCookies.caller(request), HttpInputs.uuid(id));
    }
}
