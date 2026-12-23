package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.classroom.IKioskCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

@RestController
@Profile("db")
@RequestMapping("/api/v1/kiosk")
public final class KioskController {
    private final IKioskCase kiosk;
    private final SlidingWindowRateLimiter pairFailureLimiter;
    private final SlidingWindowRateLimiter pairBurstLimiter;
    private final SlidingWindowRateLimiter liveStateLimiter;

    public KioskController(IKioskCase kiosk,
                           @Qualifier("kioskPairFailureRateLimiter") SlidingWindowRateLimiter pairFailureLimiter,
                           @Qualifier("kioskPairBurstRateLimiter") SlidingWindowRateLimiter pairBurstLimiter,
                           @Qualifier("kioskLiveStateRateLimiter") SlidingWindowRateLimiter liveStateLimiter) {
        this.kiosk = kiosk;
        this.pairFailureLimiter = pairFailureLimiter;
        this.pairBurstLimiter = pairBurstLimiter;
        this.liveStateLimiter = liveStateLimiter;
    }

    @PostMapping(value = "/pair", produces = "application/json")
    public Map<String, Object> pair(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("code", "deviceId"), Set.of("label"), "$");
        String code = HttpInputs.text(body.get("code"), "code");
        int codeLen = code.codePointCount(0, code.length());
        if (codeLen < 6 || codeLen > 64) {
            throw BusinessException.invalid("code", "Pairing code must be 6..64 characters");
        }
        UUID deviceId = uuidField(body.get("deviceId"), "deviceId");
        String label = body.get("label") == null ? null : HttpInputs.text(body.get("label"), "label");

        String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        // Enforce 60/5m total burst cap + check 10/5m failure-only lockout before token DB lookup (A2-6)
        pairBurstLimiter.acquire("PAIR_BURST:" + ip);
        pairFailureLimiter.checkOnly("PAIR_FAIL:" + ip);

        IdentityResultDTO result;
        try {
            result = kiosk.pair(SessionCookies.caller(request), new PairDeviceRequestDTO(code, deviceId, label));
        } catch (BusinessException failure) {
            if ("PAIRING_TOKEN_INVALID".equals(failure.code())) {
                pairFailureLimiter.recordEvent("PAIR_FAIL:" + ip);
            }
            throw failure;
        }
        if (result.clearCookie()) SessionCookies.clear(response);
        if (result.credential() != null) SessionCookies.setKiosk(response, result.credential(), Duration.ofHours(12));
        return IdentityController.wire(result.session());
    }

    @GetMapping(value = "/state", produces = "application/json")
    public KioskStateResponseDTO readState(HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        return kiosk.readState(SessionCookies.caller(request));
    }

    @PostMapping(value = "/contexts/{contextId}/activate", produces = "application/json")
    public ActivationReceiptResponseDTO activateContext(@PathVariable("contextId") String contextId,
                                                        HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        UUID targetId = HttpInputs.uuid(contextId);
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("bundleDigest"), Set.of(), "$");
        String digest = HttpInputs.text(body.get("bundleDigest"), "bundleDigest");
        if (!digest.matches("[0-9a-f]{64}")) {
            throw BusinessException.invalid("bundleDigest", "A lowercase SHA-256 digest is required");
        }
        return kiosk.activateContext(SessionCookies.caller(request), targetId, digest);
    }

    @PutMapping(value = "/live-state", produces = "application/json")
    public DeviceLiveStateResponseDTO updateLiveState(HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        liveStateLimiter.acquire(kioskRateKey(request));
        var body = HttpInputs.body(request);
        HttpInputs.fields(body,
                Set.of("screen", "lastInteractionAt"),
                Set.of("contextId", "activityId", "activityVersion", "attemptId", "itemIndex", "itemCount",
                        "displaySeed", "stage", "planActivityStates", "resultSummary"),
                "$");
        var dto = parseLiveStateRequest(body);
        return kiosk.updateLiveState(SessionCookies.caller(request), dto);
    }

    @PostMapping(value = "/help-request", produces = "application/json")
    public HelpRequestResponseDTO requestHelp(HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        String reason = null;
        Object rawBody = request.getAttribute(ApiInputFilter.BODY);
        if (rawBody != null) {
            var body = HttpInputs.object(rawBody, "$");
            HttpInputs.fields(body, Set.of(), Set.of("reason"), "$");
            if (body.get("reason") != null) {
                reason = HttpInputs.text(body.get("reason"), "reason");
            }
        }
        return kiosk.requestHelp(SessionCookies.caller(request), new CreateHelpRequestDTO(reason));
    }

    @PostMapping("/help-request/cancel")
    public void cancelHelp(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Cancel help request does not accept a request body");
        kiosk.cancelHelp(SessionCookies.caller(request));
        response.setStatus(204);
    }

    @PostMapping(value = "/release-ack", produces = "application/json")
    public KioskStateResponseDTO acknowledgeRelease(HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Release acknowledgement does not accept a request body");
        return kiosk.acknowledgeRelease(SessionCookies.caller(request));
    }

    @PostMapping("/unpair-self")
    public void unpairSelf(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("username", "password"), Set.of(), "$");
        String username = boundedText(body.get("username"), "username", 100);
        String password = boundedText(body.get("password"), "password", 256);
        String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        kiosk.unpairSelf(SessionCookies.caller(request), new LoginRequestDTO(username, password), ip);
        SessionCookies.clear(response);
        response.setStatus(204);
    }

    private static LiveStateUpdateRequestDTO parseLiveStateRequest(Map<?, ?> body) {
        String screen = HttpInputs.text(body.get("screen"), "screen");
        UUID contextId = body.get("contextId") == null ? null : uuidField(body.get("contextId"), "contextId");
        String activityId = body.get("activityId") == null ? null : HttpInputs.text(body.get("activityId"), "activityId");
        Integer activityVersion = body.get("activityVersion") == null ? null : HttpInputs.integer(body.get("activityVersion"), "activityVersion");
        UUID attemptId = body.get("attemptId") == null ? null : uuidField(body.get("attemptId"), "attemptId");
        Integer itemIndex = body.get("itemIndex") == null ? null : HttpInputs.integer(body.get("itemIndex"), "itemIndex");
        Integer itemCount = body.get("itemCount") == null ? null : HttpInputs.integer(body.get("itemCount"), "itemCount");
        String displaySeed = body.get("displaySeed") == null ? null : HttpInputs.text(body.get("displaySeed"), "displaySeed");
        Instant lastInteractionAt = HttpInputs.instant(HttpInputs.text(body.get("lastInteractionAt"), "lastInteractionAt"), "lastInteractionAt");

        LiveStageMirrorDTO stage = null;
        if (body.get("stage") != null) {
            var sm = HttpInputs.object(body.get("stage"), "stage");
            HttpInputs.fields(sm,
                    Set.of("selectedChoiceId", "orderedChoiceIds", "helpStep", "hinted", "demonstrated",
                            "terminal", "feedbackKind", "blockReason", "soundEnabled", "paused"),
                    Set.of(), "stage");
            String selectedChoiceId = sm.get("selectedChoiceId") == null ? null : HttpInputs.text(sm.get("selectedChoiceId"), "stage.selectedChoiceId");
            if (!(sm.get("orderedChoiceIds") instanceof List<?> rawList)) {
                throw BusinessException.invalid("stage.orderedChoiceIds", "An array of strings is required");
            }
            var orderedChoiceIds = new ArrayList<String>(rawList.size());
            for (Object elem : rawList) {
                orderedChoiceIds.add(HttpInputs.text(elem, "stage.orderedChoiceIds"));
            }
            stage = new LiveStageMirrorDTO(
                    selectedChoiceId,
                    orderedChoiceIds,
                    HttpInputs.integer(sm.get("helpStep"), "stage.helpStep"),
                    HttpInputs.bool(sm.get("hinted"), "stage.hinted"),
                    HttpInputs.bool(sm.get("demonstrated"), "stage.demonstrated"),
                    HttpInputs.bool(sm.get("terminal"), "stage.terminal"),
                    HttpInputs.text(sm.get("feedbackKind"), "stage.feedbackKind"),
                    HttpInputs.text(sm.get("blockReason"), "stage.blockReason"),
                    HttpInputs.bool(sm.get("soundEnabled"), "stage.soundEnabled"),
                    HttpInputs.bool(sm.get("paused"), "stage.paused"));
        }

        Map<String, String> planStates = null;
        if (body.get("planActivityStates") != null) {
            var pm = HttpInputs.object(body.get("planActivityStates"), "planActivityStates");
            planStates = new LinkedHashMap<>();
            for (var entry : pm.entrySet()) {
                planStates.put(
                        HttpInputs.text(entry.getKey(), "planActivityStates"),
                        HttpInputs.text(entry.getValue(), "planActivityStates"));
            }
        }

        ResultMirrorSummaryDTO resultSummary = null;
        if (body.get("resultSummary") != null) {
            var rm = HttpInputs.object(body.get("resultSummary"), "resultSummary");
            HttpInputs.fields(rm, Set.of("state", "rewardKind", "skippedItems", "resting"), Set.of(), "resultSummary");
            resultSummary = new ResultMirrorSummaryDTO(
                    HttpInputs.text(rm.get("state"), "resultSummary.state"),
                    rm.get("rewardKind") == null ? null : HttpInputs.text(rm.get("rewardKind"), "resultSummary.rewardKind"),
                    HttpInputs.integer(rm.get("skippedItems"), "resultSummary.skippedItems"),
                    HttpInputs.bool(rm.get("resting"), "resultSummary.resting"));
        }

        return new LiveStateUpdateRequestDTO(
                screen, contextId, activityId, activityVersion, attemptId, itemIndex, itemCount,
                displaySeed, stage, planStates, resultSummary, lastInteractionAt);
    }

    private static String kioskRateKey(HttpServletRequest request) {
        Object attr = request.getAttribute(SessionAuthenticationFilter.SESSION);
        if (attr instanceof SessionSecurityDTO security && security.session() != null
                && security.session().classroomDeviceId() != null) {
            return "LIVE_STATE:" + security.session().classroomDeviceId();
        }
        String ip = request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
        return "LIVE_STATE_IP:" + ip;
    }

    private static UUID uuidField(Object raw, String path) {
        String text = HttpInputs.text(raw, path);
        if (!text.matches("(?i)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")) {
            throw BusinessException.invalid(path, "A valid UUID is required");
        }
        return UUID.fromString(text);
    }

    private static String boundedText(Object raw, String path, int maxCodePoints) {
        String text = HttpInputs.text(raw, path);
        int count = text.codePointCount(0, text.length());
        if (count < 1 || count > maxCodePoints) {
            throw BusinessException.invalid(path, "Field length is invalid");
        }
        return text;
    }

    private static void requireNoBody(HttpServletRequest request, String message) {
        if (request.getAttribute(ApiInputFilter.BODY) != null) {
            throw BusinessException.invalid("$", message);
        }
    }
}
