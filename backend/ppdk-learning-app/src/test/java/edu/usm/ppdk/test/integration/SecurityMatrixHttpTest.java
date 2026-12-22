package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;

import javax.net.ssl.*;
import javax.sql.DataSource;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Full 41-operation Classroom v2 3-mode (ANONYMOUS, TEACHER, KIOSK) security matrix over real PG & HTTP/HTTPS.
 * Records only mode/operation/status without retaining cookies, passwords, CSRF tokens, or bodies.
 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class SecurityMatrixHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired ICredentialPort credentials;
    @Autowired DataSource database;

    final JsonMapper json = JsonMapper.builder().build();
    final UUID teacherA = UUID.randomUUID(), teacherB = UUID.randomUUID();
    final String usernameA = "security-" + teacherA, usernameB = "security-" + teacherB, password = "test-only-" + UUID.randomUUID();
    final List<Map<String, Object>> matrix = new ArrayList<>();
    HttpClient client;
    String base;
    boolean tls;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(
                new TeacherSeedRequestDTO(teacherA, usernameA, password),
                new TeacherSeedRequestDTO(teacherB, usernameB, password)));
        try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
            assertEquals(6, content.seedContent(((List<?>) json.readValue(in, Map.class).get("activities"))
                    .stream().map(json::writeValueAsString).toList(), false));
        }
        tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if (tls) {
            var trust = KeyStore.getInstance(KeyStore.getDefaultType());
            trust.load(null, null);
            try (var in = Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))) {
                trust.setCertificateEntry("local-ca", CertificateFactory.getInstance("X.509").generateCertificate(in));
            }
            var factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init(trust);
            var ssl = SSLContext.getInstance("TLS");
            ssl.init(null, factory.getTrustManagers(), null);
            builder.sslContext(ssl);
        }
        client = builder.build();
        base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
    }

    @AfterAll void finish() throws Exception {
        if (client != null) client.close();
        Files.writeString(Path.of("target/b16-security-matrix.json"), json.writeValueAsString(Map.of(
                "actualHttps", tls,
                "operationCount", 41,
                "requests", matrix,
                "limits", List.of(
                        "Observed 41-operation Classroom v2 3-mode method/operation/status matrix.",
                        "No cookies, passwords, CSRF or request/response bodies retained."))));
    }

    @Test void frameworkMethodNegotiationAndUnknownRouteKeepSafeHttpSemantics() throws Exception {
        var anonymous = new State();
        var unsupported = anonymous.send("GET", "/auth/login", null, null, false, Map.of());
        problem(405, "METHOD_NOT_ALLOWED", unsupported);
        assertTrue(unsupported.headers().firstValue("Allow").orElseThrow().contains("POST"));
        record("ANONYMOUS", "unsupportedLoginGet", 405, unsupported);

        var head = anonymous.send("HEAD", "/auth/login", null, null, false, Map.of());
        assertEquals(405, head.statusCode());
        assertEquals("", head.body());
        assertTrue(head.headers().firstValue("Allow").orElseThrow().contains("POST"));
        record("ANONYMOUS", "unsupportedLoginHead", 405, head);

        var options = anonymous.send("OPTIONS", "/auth/login", null, null, false, Map.of());
        assertEquals(200, options.statusCode());
        assertEquals("", options.body());
        assertTrue(options.headers().firstValue("Allow").orElseThrow().contains("POST"));
        record("ANONYMOUS", "loginOptions", 200, options);

        var teacher = login(usernameA);
        problem(404, "RESOURCE_NOT_FOUND", teacher.send("GET", "/not-a-route-" + UUID.randomUUID(), null, null, false, Map.of()));
        var readHead = teacher.send("HEAD", "/students", null, null, false, Map.of());
        assertEquals(200, readHead.statusCode());
        assertEquals("", readHead.body());
        assertEquals("no-store", readHead.headers().firstValue("Cache-Control").orElseThrow());
    }

    @Test void unacceptableRepresentationRejectsAllThirtySixBodyOperationsBeforeCaseCommit() throws Exception {
        var f = activated();
        var teacher = login(usernameA);
        String before = history(f.student), session = session(teacher), kioskSession = session(f.kiosk);
        long students = countStudents();
        var noContentOps = Set.of("logout", "revokePairingToken", "unpairClassroomDevice", "cancelHelpRequest", "unpairSelfKiosk");
        int checked = 0;
        for (var op : operations(f)) {
            if (noContentOps.contains(op.id)) continue;
            var actor = kioskOnly().contains(op.id) ? f.kiosk : teacher;
            var response = actor.send(op.method, op.path, op.body, op.etag, true, Map.of("Accept", List.of("text/plain")));
            problem(406, "NOT_ACCEPTABLE", response);
            record("UNACCEPTABLE", op.id, 406, response);
            checked++;
        }
        assertEquals(36, checked);
        assertEquals(before, history(f.student));
        assertEquals(session, session(teacher));
        assertEquals(kioskSession, session(f.kiosk));
        assertEquals(students, countStudents());

        var noBodyLogout = teacher.send("POST", "/auth/logout", null, null, true, Map.of("Accept", List.of("text/plain")));
        assertEquals(204, noBodyLogout.statusCode());
        assertEquals("", noBodyLogout.body());
    }

    @Test void anonymousMatrixCoversAllFortyOneOperationsWithoutLearningWrites() throws Exception {
        var f = activated();
        var anonymous = new State();
        anonymous.csrf = (String) body(anonymous.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
        String before = history(f.student);
        int checked = 0;
        for (var op : operations(f)) {
            if (op.id.equals("pairKioskDevice")) {
                // Previous 401 AUTH_REQUIRED responses clear the session cookie via Set-Cookie Max-Age=0;
                // acquire a fresh anonymous cookie + CSRF before testing public /kiosk/pair token rejection.
                anonymous = new State();
                anonymous.csrf = (String) body(anonymous.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
            }
            var response = anonymous.send(op.method, op.path, op.body, op.etag, true, Map.of());
            int expected = Set.of("readCsrf", "readSession").contains(op.id) ? 200
                    : op.id.equals("registerTeacher") ? 403 : 401;
            if (expected == 403) {
                problem(403, "INVALID_REGISTRATION_SECRET", response);
            } else if (expected == 401) {
                String expectedCode = op.id.equals("login") ? "INVALID_CREDENTIALS"
                        : op.id.equals("pairKioskDevice") ? "PAIRING_TOKEN_INVALID"
                        : "AUTH_REQUIRED";
                problem(401, expectedCode, response);
            } else {
                assertEquals(200, response.statusCode());
            }
            record("ANONYMOUS", op.id, expected, response);
            checked++;
        }
        assertEquals(41, checked);
        assertEquals(before, history(f.student));
    }

    @Test void kioskAndTeacherEnforceStrictLeastPrivilegeRoleSeparationAcrossAllFortyOneOperations() throws Exception {
        var f = activated();
        String before = history(f.student), kioskSession = session(f.kiosk);
        int kioskDenied = 0;
        for (var op : operations(f)) {
            if (teacherOnly().contains(op.id) || op.id.equals("login") || op.id.equals("registerTeacher")) {
                var response = f.kiosk.send(op.method, op.path, op.body, op.etag, true, Map.of());
                problem(403, "ROLE_FORBIDDEN", response);
                record("KIOSK_DENIED", op.id, 403, response);
                kioskDenied++;
            }
        }
        assertEquals(27, kioskDenied);
        assertEquals(before, history(f.student));
        assertEquals(kioskSession, session(f.kiosk));

        var teacher = login(usernameA);
        String teacherSession = session(teacher);
        int teacherDenied = 0;
        for (var op : operations(f)) {
            if (kioskOnly().contains(op.id)) {
                var response = teacher.send(op.method, op.path, op.body, op.etag, true, Map.of());
                problem(403, "ROLE_FORBIDDEN", response);
                record("TEACHER_DENIED", op.id, 403, response);
                teacherDenied++;
            }
        }
        assertEquals(8, teacherDenied);
        assertEquals(teacherSession, session(teacher));

        assertEquals(200, f.kiosk.send("GET", "/learning-contexts/" + f.context, null, null, false, Map.of()).statusCode());
        assertEquals(200, f.kiosk.send("GET", "/learning-contexts/" + f.context + "/bundle", null, null, false, Map.of()).statusCode());
        assertEquals(200, f.kiosk.send("GET", "/kiosk/state", null, null, false, Map.of()).statusCode());
    }

    @Test void everyObjectOperationHidesOtherTeacherObjectsWithoutTouchOrWrites() throws Exception {
        var f = activated();
        var other = login(usernameB);
        String before = history(f.student), otherSession = session(other), kioskSession = session(f.kiosk);
        var crossTenantOps = Set.of(
                "readStudent", "updateStudent", "readPlan", "replacePlan",
                "readSummary", "listAttempts", "listStudentContexts", "readAttempt",
                "readContext", "readBundle", "receiveAttempt",
                "revokePairingToken", "renameClassroomDevice", "unpairClassroomDevice",
                "assignStudentToDevice", "cancelDeviceAssignment", "releaseClassroomDevice",
                "readDeviceObservationSnapshot", "acknowledgeHelpRequest", "resolveHelpRequest");
        int checked = 0;
        for (var op : operations(f)) {
            if (crossTenantOps.contains(op.id)) {
                var response = other.send(op.method, op.path, op.body, op.etag, true, Map.of());
                problem(404, "RESOURCE_NOT_FOUND", response);
                record("OTHER_TEACHER", op.id, 404, response);
                checked++;
            }
        }
        assertEquals(20, checked);

        var otherTeacherUnpair = f.kiosk.send("POST", "/kiosk/unpair-self",
                json.writeValueAsString(Map.of("username", usernameB, "password", password)), null, true, Map.of());
        problem(401, "INVALID_CREDENTIALS", otherTeacherUnpair);
        record("OTHER_TEACHER_UNPAIR_SELF", "unpairSelfKiosk", 401, otherTeacherUnpair);

        var unboundContextActivate = f.kiosk.send("POST", "/kiosk/contexts/" + UUID.randomUUID() + "/activate",
                json.writeValueAsString(Map.of("bundleDigest", f.digest)), null, true, Map.of());
        problem(404, "RESOURCE_NOT_FOUND", unboundContextActivate);
        record("UNBOUND_CONTEXT_ACTIVATE", "activateKioskContext", 404, unboundContextActivate);

        assertEquals(before, history(f.student));
        assertEquals(otherSession, session(other));
        assertEquals(kioskSession, session(f.kiosk));
    }

    @Test void allTwentyThreeUnsafeOperationsEnforceCurrentCsrfAndOriginBeforeBusiness() throws Exception {
        var f = activated();
        var teacher = login(usernameA);
        String before = history(f.student), session = session(teacher), kioskSession = session(f.kiosk);
        long students = countStudents();
        int checked = 0;
        for (var op : operations(f)) {
            if (!op.method.equals("GET")) {
                var actor = kioskOnly().contains(op.id) ? f.kiosk : teacher;
                var csrf = actor.send(op.method, op.path, op.body, op.etag, false, Map.of());
                problem(403, "CSRF_INVALID", csrf);
                record("MISSING_CSRF", op.id, 403, csrf);
                for (var origins : List.of(
                        List.of("null"),
                        List.of("https://untrusted.invalid"),
                        List.of("https://localhost:8443", "https://localhost:8443"))) {
                    var response = actor.send(op.method, op.path, op.body, op.etag, true, Map.of("Origin", origins));
                    problem(403, "ORIGIN_FORBIDDEN", response);
                    record("BAD_ORIGIN", op.id, 403, response);
                }
                checked++;
            }
        }
        assertEquals(23, checked);
        assertEquals(before, history(f.student));
        assertEquals(session, session(teacher));
        assertEquals(kioskSession, session(f.kiosk));
        assertEquals(students, countStudents());
    }

    @Test void safeProblemSecurityHeadersAndTransportLimitDoNotEchoCanary() throws Exception {
        var teacher = login(usernameA);
        String session = session(teacher), canary = "private-canary-" + UUID.randomUUID();
        long students = countStudents();
        var duplicate = teacher.send("POST", "/students", "{\"alias\":\"" + canary + "\",\"alias\":\"x\"}", null, true, Map.of());
        problem(400, "MALFORMED_REQUEST", duplicate);
        assertFalse(duplicate.body().contains(canary));
        var oversized = teacher.send("POST", "/students", "{\"alias\":\"" + canary + "x".repeat(65536) + "\"}", null, true, Map.of());
        problem(413, "PAYLOAD_TOO_LARGE", oversized);
        assertFalse(oversized.body().contains(canary));
        assertEquals("nosniff", duplicate.headers().firstValue("X-Content-Type-Options").orElseThrow());
        assertEquals("DENY", duplicate.headers().firstValue("X-Frame-Options").orElseThrow());
        if (tls) assertTrue(duplicate.headers().firstValue("Strict-Transport-Security").orElseThrow().contains("max-age="));
        var forged = teacher.send("GET", "/students?unknown=" + canary, null, null, false, Map.of("X-Request-ID", List.of(canary)));
        problem(400, "MALFORMED_REQUEST", forged);
        assertFalse(forged.body().contains(canary));
        assertFalse(forged.headers().firstValue("X-Request-ID").orElseThrow().equals(canary));
        assertEquals(session, session(teacher));
        assertEquals(students, countStudents());
    }

    private record Op(String id, String method, String path, String body, String etag) { }
    private record Fixture(State kiosk, String student, String context, String device, String classroomDevice,
                           String tokenId, String helpRequestId, String digest, String attempt, Map<String, Object> payload) { }

    private Set<String> teacherOnly() {
        return Set.of(
                "logout",
                "listStudents", "createStudent", "readStudent", "updateStudent",
                "listActivities", "readActivity", "readPlan", "replacePlan",
                "readSummary", "listAttempts", "listStudentContexts", "readAttempt",
                "issuePairingToken", "revokePairingToken",
                "listClassroomDevices", "renameClassroomDevice", "unpairClassroomDevice",
                "assignStudentToDevice", "cancelDeviceAssignment", "releaseClassroomDevice",
                "readDeviceObservationSnapshot", "acknowledgeHelpRequest", "resolveHelpRequest",
                "streamClassroomEvents");
    }

    private Set<String> kioskOnly() {
        return Set.of(
                "readKioskState", "activateKioskContext", "updateKioskLiveState",
                "createHelpRequest", "cancelHelpRequest", "acknowledgeKioskRelease",
                "unpairSelfKiosk", "streamKioskEvents");
    }

    private List<Op> operations(Fixture f) {
        String student = "/students/" + f.student;
        String context = "/learning-contexts/" + f.context;
        String clsDev = "/classroom/devices/" + f.classroomDevice;
        String help = "/classroom/help-requests/" + f.helpRequestId;
        String liveStateBody = json.writeValueAsString(Map.of(
                "screen", "ATTEMPT",
                "contextId", f.context,
                "activityId", "object-recognition",
                "activityVersion", 1,
                "itemIndex", 0,
                "itemCount", 5,
                "lastInteractionAt", Instant.now().toString()));
        return List.of(
                new Op("readCsrf", "GET", "/auth/csrf", null, null),
                new Op("readSession", "GET", "/auth/session", null, null),
                new Op("login", "POST", "/auth/login", json.writeValueAsString(Map.of("username", usernameA, "password", password + "-wrong")), null),
                new Op("registerTeacher", "POST", "/auth/register", json.writeValueAsString(Map.of("registrationKey", "wrong-key-matrix", "username", "matrix-" + UUID.randomUUID(), "password", "validpass123", "displayName", "Matrix Teacher")), null),
                new Op("logout", "POST", "/auth/logout", null, null),

                new Op("listStudents", "GET", "/students", null, null),
                new Op("createStudent", "POST", "/students", draft(), null),
                new Op("readStudent", "GET", student, null, null),
                new Op("updateStudent", "PATCH", student, "{\"alias\":\"Must not commit\"}", "\"1\""),

                new Op("listActivities", "GET", "/activities", null, null),
                new Op("readActivity", "GET", "/activities/object-recognition/versions/1", null, null),
                new Op("readPlan", "GET", student + "/plan", null, null),
                new Op("replacePlan", "PUT", student + "/plan", "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", "\"1\""),

                new Op("readContext", "GET", context, null, null),
                new Op("readBundle", "GET", context + "/bundle", null, null),

                new Op("receiveAttempt", "PUT", "/attempts/" + f.attempt, json.writeValueAsString(f.payload), null),
                new Op("readAttempt", "GET", "/attempts/" + f.attempt, null, null),
                new Op("readSummary", "GET", student + "/summary", null, null),
                new Op("listAttempts", "GET", student + "/attempts", null, null),
                new Op("listStudentContexts", "GET", student + "/contexts", null, null),

                new Op("issuePairingToken", "POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Matrix Tablet\"}", null),
                new Op("revokePairingToken", "DELETE", "/classroom/pairing-tokens/" + f.tokenId, null, null),
                new Op("listClassroomDevices", "GET", "/classroom/devices", null, null),
                new Op("renameClassroomDevice", "PATCH", clsDev, "{\"label\":\"Renamed Tablet\"}", "\"1\""),
                new Op("unpairClassroomDevice", "DELETE", clsDev, null, null),
                new Op("assignStudentToDevice", "POST", clsDev + "/assign", json.writeValueAsString(Map.of("studentId", f.student, "contextId", UUID.randomUUID().toString())), null),
                new Op("cancelDeviceAssignment", "POST", clsDev + "/cancel-assign", null, null),
                new Op("releaseClassroomDevice", "POST", clsDev + "/release", "{\"force\":false}", null),
                new Op("readDeviceObservationSnapshot", "GET", clsDev + "/snapshot", null, null),
                new Op("acknowledgeHelpRequest", "POST", help + "/acknowledge", null, null),
                new Op("resolveHelpRequest", "POST", help + "/resolve", null, null),
                new Op("streamClassroomEvents", "GET", "/classroom/events", null, null),

                new Op("pairKioskDevice", "POST", "/kiosk/pair", json.writeValueAsString(Map.of("code", "234567", "deviceId", UUID.randomUUID().toString())), null),
                new Op("readKioskState", "GET", "/kiosk/state", null, null),
                new Op("activateKioskContext", "POST", "/kiosk/contexts/" + f.context + "/activate", json.writeValueAsString(Map.of("bundleDigest", f.digest)), null),
                new Op("updateKioskLiveState", "PUT", "/kiosk/live-state", liveStateBody, null),
                new Op("createHelpRequest", "POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", null),
                new Op("cancelHelpRequest", "POST", "/kiosk/help-request/cancel", null, null),
                new Op("acknowledgeKioskRelease", "POST", "/kiosk/release-ack", null, null),
                new Op("unpairSelfKiosk", "POST", "/kiosk/unpair-self", json.writeValueAsString(Map.of("username", usernameA, "password", password + "-wrong")), null),
                new Op("streamKioskEvents", "GET", "/kiosk/events", null, null));
    }

    private Fixture activated() throws Exception {
        var a = login(usernameA);
        ensureDeviceHeadroom(a);
        var created = a.send("POST", "/students", draft(), null, true, Map.of());
        assertEquals(201, created.statusCode());
        String student = (String) body(created).get("id");
        var plan = a.send("PUT", "/students/" + student + "/plan",
                "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", "\"0\"", true, Map.of());
        assertEquals(200, plan.statusCode());

        // Create one unconsumed token for cross-tenant revokePairingToken check and one token to pair Kiosk
        var unconsumedTok = a.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Pending Token\"}", null, true, Map.of());
        assertEquals(201, unconsumedTok.statusCode());
        String tokenId = (String) body(unconsumedTok).get("tokenId");

        var pairTok = a.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Matrix Kiosk\"}", null, true, Map.of());
        assertEquals(201, pairTok.statusCode());
        String device = UUID.randomUUID().toString();
        var kiosk = new State();
        kiosk.csrf = (String) body(kiosk.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
        var paired = kiosk.send("POST", "/kiosk/pair",
                json.writeValueAsString(Map.of("code", body(pairTok).get("shortCode"), "deviceId", device)), null, true, Map.of());
        assertEquals(200, paired.statusCode());
        kiosk.csrf = (String) body(kiosk.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
        String classroomDevice = (String) body(paired).get("classroomDeviceId");

        String context = UUID.randomUUID().toString();
        var assigned = a.send("POST", "/classroom/devices/" + classroomDevice + "/assign",
                json.writeValueAsString(Map.of("studentId", student, "contextId", context)), null, true, Map.of());
        assertEquals(201, assigned.statusCode());
        String digest = (String) ((Map<?, ?>) body(assigned).get("context")).get("bundleDigest");

        assertEquals(200, kiosk.send("POST", "/kiosk/contexts/" + context + "/activate",
                json.writeValueAsString(Map.of("bundleDigest", digest)), null, true, Map.of()).statusCode());

        var helpResp = kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", null, true, Map.of());
        assertEquals(200, helpResp.statusCode(), helpResp.body());
        String helpRequestId = (String) body(helpResp).get("helpRequestId");

        Map<String, Object> payload;
        try (var in = getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")) {
            var gold = (Map<?, ?>) ((List<?>) json.readValue(in, Map.class).get("cases")).get(1);
            payload = json.readValue(json.writeValueAsString(gold.get("request")), Map.class);
        }
        String attempt = UUID.randomUUID().toString();
        payload.put("attemptId", attempt);
        payload.put("contextId", context);
        payload.put("deviceId", device);
        assertEquals(201, kiosk.send("PUT", "/attempts/" + attempt, json.writeValueAsString(payload), null, true, Map.of()).statusCode());
        return new Fixture(kiosk, student, context, device, classroomDevice, tokenId, helpRequestId, digest, attempt, payload);
    }

    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items = (List<?>) body(owner.send("GET", "/classroom/devices", null, null, false, Map.of())).get("devices");
        while (items.size() >= 8) {
            String oldest = (String) ((Map<?, ?>) items.getFirst()).get("classroomDeviceId");
            assertEquals(204, owner.send("DELETE", "/classroom/devices/" + oldest, null, null, true, Map.of()).statusCode());
            items = (List<?>) body(owner.send("GET", "/classroom/devices", null, null, false, Map.of())).get("devices");
        }
    }

    private String draft() {
        return "{\"alias\":\"B16 Synthetic\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}";
    }

    private void problem(int status, String code, HttpResponse<String> response) {
        assertEquals(status, response.statusCode(), response.body());
        var p = body(response);
        assertEquals(status, p.get("status"));
        assertEquals(code, p.get("code"));
        assertEquals("application/problem+json", response.headers().firstValue("Content-Type").orElseThrow());
        assertEquals("no-store", response.headers().firstValue("Cache-Control").orElseThrow());
        assertEquals(p.get("requestId"), response.headers().firstValue("X-Request-ID").orElseThrow());
        UUID.fromString((String) p.get("requestId"));
        assertTrue(Set.of("type", "title", "status", "code", "detail", "requestId", "fieldErrors", "extensions").containsAll(p.keySet()));
        assertFalse(response.body().contains("Exception"));
        assertFalse(response.body().contains(password));
    }

    private void record(String mode, String operation, int expected, HttpResponse<String> response) {
        assertEquals(expected, response.statusCode());
        matrix.add(Map.of("mode", mode, "operation", operation, "expectedStatus", expected, "actualStatus", response.statusCode()));
    }

    private Map<?, ?> body(HttpResponse<String> r) { return json.readValue(r.body(), Map.class); }

    private State login(String username) throws Exception {
        var s = new State();
        s.csrf = (String) body(s.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
        assertEquals(200, s.send("POST", "/auth/login",
                json.writeValueAsString(Map.of("username", username, "password", password)), null, true, Map.of()).statusCode());
        s.csrf = (String) body(s.send("GET", "/auth/csrf", null, null, false, Map.of())).get("token");
        return s;
    }

    private String text(String query) throws Exception {
        try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(query)) {
            assertTrue(r.next());
            return r.getString(1);
        }
    }

    private long countStudents() throws Exception {
        return Long.parseLong(text("SELECT count(*) FROM student_profile WHERE owner_teacher_id='" + teacherA + "'::uuid"));
    }

    private String session(State s) throws Exception {
        String hash = credentials.hash(s.cookie.substring(s.cookie.indexOf('=') + 1));
        return text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='" + hash + "'");
    }

    private String history(String student) throws Exception {
        return text("SELECT md5(jsonb_build_object("
                + "'profile',(SELECT to_jsonb(s) FROM student_profile s WHERE id='" + student + "'::uuid),"
                + "'plans',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM learning_plan p WHERE student_id='" + student + "'::uuid),"
                + "'revisions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='" + student + "'::uuid),"
                + "'entries',(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.plan_revision_id,e.position) FROM plan_entry e JOIN plan_revision r ON r.id=e.plan_revision_id JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='" + student + "'::uuid),"
                + "'contexts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM learning_context c WHERE student_id='" + student + "'::uuid),"
                + "'attempts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM attempt a WHERE student_id='" + student + "'::uuid),"
                + "'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.attempt_id,i.position) FROM item_result i JOIN attempt a ON a.id=i.attempt_id WHERE a.student_id='" + student + "'::uuid),"
                + "'rewards',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.attempt_id) FROM reward_grant r JOIN attempt a ON a.id=r.attempt_id WHERE a.student_id='" + student + "'::uuid)"
                + ")::text)");
    }

    private class State {
        String cookie, csrf;
        HttpResponse<String> send(String method, String path, String payload, String etag, boolean proof, Map<String, List<String>> extra) throws Exception {
            var request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20));
            if (cookie != null) request.header("Cookie", cookie);
            if (proof && csrf != null) request.header("X-CSRF-TOKEN", csrf);
            if (etag != null) request.header("If-Match", etag);
            if (payload != null) request.header("Content-Type", "application/json");
            extra.forEach((name, values) -> values.forEach(v -> request.header(name, v)));
            request.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
            var response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
            response.headers().firstValue("Set-Cookie").ifPresent(v -> cookie = v.split(";", 2)[0]);
            return response;
        }
    }
}
