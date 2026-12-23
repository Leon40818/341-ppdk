package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.classroom.IClassroomCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

import java.util.Set;

@RestController
@Profile("db")
@RequestMapping("/api/v1/classroom")
public final class ClassroomController {
    private final IClassroomCase classroom;

    public ClassroomController(IClassroomCase classroom) {
        this.classroom = classroom;
    }

    @PostMapping(value = "/pairing-tokens", produces = "application/json")
    public PairingTokenResponseDTO issuePairingToken(HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        String suggestedLabel = null;
        Object rawBody = request.getAttribute(ApiInputFilter.BODY);
        if (rawBody != null) {
            var body = HttpInputs.object(rawBody, "$");
            HttpInputs.fields(body, Set.of(), Set.of("suggestedLabel"), "$");
            if (body.get("suggestedLabel") != null) {
                suggestedLabel = HttpInputs.text(body.get("suggestedLabel"), "suggestedLabel");
            }
        }
        var created = classroom.issuePairingToken(SessionCookies.caller(request), new IssuePairingTokenRequestDTO(suggestedLabel));
        response.setStatus(201);
        return created;
    }

    @DeleteMapping("/pairing-tokens/{tokenId}")
    public void revokePairingToken(@PathVariable("tokenId") String tokenId, HttpServletRequest request, HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Revoking a pairing token does not accept a request body");
        classroom.revokePairingToken(SessionCookies.caller(request), HttpInputs.uuid(tokenId));
        response.setStatus(204);
    }

    @GetMapping(value = "/devices", produces = "application/json")
    public ClassroomDeviceListResponseDTO listDevices(HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        return classroom.listDevices(SessionCookies.caller(request));
    }

    @PatchMapping(value = "/devices/{classroomDeviceId}", produces = "application/json")
    public ClassroomDeviceResponseDTO renameDevice(@PathVariable("classroomDeviceId") String id,
                                                   HttpServletRequest request,
                                                   HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        long expectedVersion = HttpInputs.ifMatch(request);
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("label"), Set.of(), "$");
        String label = HttpInputs.text(body.get("label"), "label");
        var updated = classroom.renameDevice(SessionCookies.caller(request), HttpInputs.uuid(id),
                expectedVersion, new RenameDeviceRequestDTO(label));
        response.setHeader("ETag", "\"" + updated.version() + "\"");
        return updated;
    }

    @DeleteMapping("/devices/{classroomDeviceId}")
    public void unpairDevice(@PathVariable("classroomDeviceId") String id,
                             HttpServletRequest request,
                             HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Unpairing a classroom device does not accept a request body");
        classroom.unpairDevice(SessionCookies.caller(request), HttpInputs.uuid(id));
        response.setStatus(204);
    }

    @PostMapping(value = "/devices/{classroomDeviceId}/assign", produces = "application/json")
    public DeviceAssignmentResponseDTO assignStudent(@PathVariable("classroomDeviceId") String id,
                                                     HttpServletRequest request,
                                                     HttpServletResponse response) {
        HttpInputs.query(request, Set.of());
        var body = HttpInputs.body(request);
        HttpInputs.fields(body, Set.of("studentId", "contextId"), Set.of(), "$");
        var dto = new AssignDeviceRequestDTO(
                uuidField(body.get("studentId"), "studentId"),
                uuidField(body.get("contextId"), "contextId"));
        var result = classroom.assignStudent(SessionCookies.caller(request), HttpInputs.uuid(id), dto);
        response.setStatus(result.replayed() ? 200 : 201);
        return result;
    }

    @PostMapping(value = "/devices/{classroomDeviceId}/cancel-assign", produces = "application/json")
    public ClassroomDeviceResponseDTO cancelAssignment(@PathVariable("classroomDeviceId") String id,
                                                       HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Cancel assignment does not accept a request body");
        return classroom.cancelAssignment(SessionCookies.caller(request), HttpInputs.uuid(id));
    }

    @PostMapping(value = "/devices/{classroomDeviceId}/release", produces = "application/json")
    public ClassroomDeviceResponseDTO releaseDevice(@PathVariable("classroomDeviceId") String id,
                                                    HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        boolean force = false;
        Object rawBody = request.getAttribute(ApiInputFilter.BODY);
        if (rawBody != null) {
            var body = HttpInputs.object(rawBody, "$");
            HttpInputs.fields(body, Set.of(), Set.of("force"), "$");
            if (body.get("force") != null) {
                force = HttpInputs.bool(body.get("force"), "force");
            }
        }
        return classroom.releaseDevice(SessionCookies.caller(request), HttpInputs.uuid(id),
                new ReleaseDeviceRequestDTO(force));
    }

    @GetMapping(value = "/devices/{classroomDeviceId}/snapshot", produces = "application/json")
    public DeviceObservationSnapshotResponseDTO readObservationSnapshot(@PathVariable("classroomDeviceId") String id,
                                                                        HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        return classroom.readObservationSnapshot(SessionCookies.caller(request), HttpInputs.uuid(id));
    }

    @PostMapping(value = "/help-requests/{helpRequestId}/acknowledge", produces = "application/json")
    public HelpRequestResponseDTO acknowledgeHelpRequest(@PathVariable("helpRequestId") String id,
                                                         HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Acknowledge help request does not accept a request body");
        return classroom.acknowledgeHelpRequest(SessionCookies.caller(request), HttpInputs.uuid(id));
    }

    @PostMapping(value = "/help-requests/{helpRequestId}/resolve", produces = "application/json")
    public HelpRequestResponseDTO resolveHelpRequest(@PathVariable("helpRequestId") String id,
                                                     HttpServletRequest request) {
        HttpInputs.query(request, Set.of());
        requireNoBody(request, "Resolve help request does not accept a request body");
        return classroom.resolveHelpRequest(SessionCookies.caller(request), HttpInputs.uuid(id));
    }

    private static java.util.UUID uuidField(Object raw, String path) {
        String text = HttpInputs.text(raw, path);
        if (!text.matches("(?i)[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")) {
            throw BusinessException.invalid(path, "A valid UUID is required");
        }
        return java.util.UUID.fromString(text);
    }

    private static void requireNoBody(HttpServletRequest request, String message) {
        if (request.getAttribute(ApiInputFilter.BODY) != null) {
            throw BusinessException.invalid("$", message);
        }
    }
}
