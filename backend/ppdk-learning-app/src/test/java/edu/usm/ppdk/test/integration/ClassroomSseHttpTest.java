package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.trigger.http.ClassroomSseRegistry;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;

import javax.net.ssl.*;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Real PostgreSQL + real HTTP/HTTPS Tomcat SSE integration tests for ClassroomSseController & ClassroomSseRegistry:
 * - Unbuffered SSE headers (X-Accel-Buffering: no, Cache-Control: no-cache, no-store, no-transform)
 * - Initial connected frame, scheduled keepalive comments, real-time afterCommit() push delivery
 * - Cross-teacher isolation (Teacher B stream never receives Teacher A events)
 * - BR-46 teacher logout evicts teacher SSE stream immediately while Kiosk tablets stay paired & active
 * - Unpair evicts Kiosk SSE stream immediately
 * - Per-device (2) and per-teacher (5) SSE connection caps evict oldest emitter cleanly
 * - DispatcherType.ASYNC emitter timeout completes cleanly without 401/500 error write
 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
class ClassroomSseHttpTest {

    @Nested
    @SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
            "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
            "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
            "server.ssl.key-store-type=PKCS12",
            "ppdk.classroom.sse-keepalive-ms=350"
    })
    @TestInstance(TestInstance.Lifecycle.PER_CLASS)
    class LivePushEvictionAndCapsTest {
        @LocalServerPort int port;
        @Autowired IIdentitySeedCase identities;
        @Autowired ICurriculumSeedCase content;
        @Autowired ClassroomSseRegistry registry;

        final JsonMapper json = JsonMapper.builder().build();
        final UUID teacherA = UUID.randomUUID(), teacherB = UUID.randomUUID();
        final String usernameA = "sse-a-" + teacherA, usernameB = "sse-b-" + teacherB, password = "test-only-" + UUID.randomUUID();
        HttpClient client;
        String base;

        @BeforeAll void setup() throws Exception {
            identities.seedTeachers(List.of(
                    new TeacherSeedRequestDTO(teacherA, usernameA, password),
                    new TeacherSeedRequestDTO(teacherB, usernameB, password)));
            try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
                assertEquals(6, content.seedContent(((List<?>) json.readValue(in, Map.class).get("activities"))
                        .stream().map(json::writeValueAsString).toList(), false));
            }
            client = buildHttpClient();
            boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
            base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
        }

        @AfterAll void close() { if (client != null) client.close(); }

        @Test void realTimeSseStreamsDeliverAfterCommitEventsKeepalivesIsolateTenantsAndEvictOnLogoutOrUnpair() throws Exception {
            var teacher = login(client, base, json, usernameA, password);
            var otherTeacher = login(client, base, json, usernameB, password);

            String studentId = (String) body(json, teacher.send("POST", "/students",
                    "{\"alias\":\"Aina SSE\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":true,\"celebrationEnabled\":true,\"rewardKind\":\"STAR\"}}", true)).get("id");
            assertEquals(200, teacher.send("PUT", "/students/" + studentId + "/plan",
                    "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", true, "\"0\"").statusCode());

            try (var teacherStream = openSse(client, base + "/classroom/events", teacher.cookie);
                 var otherStream = openSse(client, base + "/classroom/events", otherTeacher.cookie)) {

                assertEquals("no", teacherStream.headers.firstValue("X-Accel-Buffering").orElseThrow());
                assertEquals("no-cache, no-store, no-transform", teacherStream.headers.firstValue("Cache-Control").orElseThrow());
                assertTrue(teacherStream.headers.firstValue("Content-Type").orElseThrow().startsWith("text/event-stream"));

                assertTrue(teacherStream.awaitLineContaining("event:connected", 5000)
                        || teacherStream.awaitLineContaining("event: connected", 1000));
                assertTrue(otherStream.awaitLineContaining("connected", 5000));
                // Keepalive comment emitted within ~350ms
                assertTrue(teacherStream.awaitLineContaining("keepalive", 3000), "Expected scheduled :keepalive comment");

                // Pair Kiosk -> Teacher A receives device_paired; Teacher B receives nothing for Teacher A
                var tok = teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Tablet SSE\"}", true);
                assertEquals(201, tok.statusCode());
                var kiosk = fresh(client, base, json);
                var pair = kiosk.send("POST", "/kiosk/pair", json.writeValueAsString(Map.of(
                        "code", body(json, tok).get("shortCode"),
                        "deviceId", UUID.randomUUID().toString())), true);
                assertEquals(200, pair.statusCode());
                kiosk.refresh();
                String classroomDeviceId = (String) body(json, pair).get("classroomDeviceId");

                assertTrue(teacherStream.awaitLineContaining("device_paired", 5000));

                try (var kioskStream = openSse(client, base + "/kiosk/events", kiosk.cookie)) {
                    assertEquals("no", kioskStream.headers.firstValue("X-Accel-Buffering").orElseThrow());
                    assertTrue(kioskStream.awaitLineContaining("connected", 5000));

                    // Assign student -> Kiosk receives assignment_ready
                    String contextId = UUID.randomUUID().toString();
                    var assigned = teacher.send("POST", "/classroom/devices/" + classroomDeviceId + "/assign",
                            json.writeValueAsString(Map.of("studentId", studentId, "contextId", contextId)), true);
                    assertEquals(201, assigned.statusCode());
                    assertTrue(kioskStream.awaitLineContaining("assignment_ready", 5000));

                    // Activate + Live state -> Teacher receives device_live_state
                    String digest = (String) ((Map<?, ?>) body(json, assigned).get("context")).get("bundleDigest");
                    assertEquals(200, kiosk.send("POST", "/kiosk/contexts/" + contextId + "/activate",
                            json.writeValueAsString(Map.of("bundleDigest", digest)), true).statusCode());
                    assertEquals(200, kiosk.send("PUT", "/kiosk/live-state", json.writeValueAsString(Map.of(
                            "screen", "ATTEMPT",
                            "contextId", contextId,
                            "activityId", "object-recognition",
                            "activityVersion", 1,
                            "itemIndex", 1,
                            "itemCount", 5,
                            "lastInteractionAt", Instant.now().toString())), true).statusCode());
                    assertTrue(teacherStream.awaitLineContaining("device_live_state", 5000));

                    // Help request + acknowledge -> Teacher receives help_requested, Kiosk receives help_acknowledged
                    var helpResp = kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", true);
                    assertEquals(200, helpResp.statusCode());
                    String helpId = (String) body(json, helpResp).get("helpRequestId");
                    assertTrue(teacherStream.awaitLineContaining("help_requested", 5000));

                    assertEquals(200, teacher.send("POST", "/classroom/help-requests/" + helpId + "/acknowledge", null, true).statusCode());
                    assertTrue(kioskStream.awaitLineContaining("help_acknowledged", 5000));

                    // Student taps Continue learning -> cancelHelp marks studentResumedAt and broadcasts help_updated (NOT help_resolved)
                    assertEquals(204, kiosk.send("POST", "/kiosk/help-request/cancel", null, true).statusCode());
                    assertTrue(teacherStream.awaitLineContaining("studentResumedAt", 5000));

                    // Student confirms Stop practice -> escalates to session_stopped and broadcasts help_requested
                    assertEquals(200, kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"session_stopped\"}", true).statusCode());
                    assertTrue(teacherStream.awaitLineContaining("session_stopped", 5000));

                    // Graceful release -> Kiosk receives release_requested
                    assertEquals(200, teacher.send("POST", "/classroom/devices/" + classroomDeviceId + "/release", "{\"force\":false}", true).statusCode());
                    assertTrue(kioskStream.awaitLineContaining("release_requested", 5000));

                    // Verify Teacher B never received any of Teacher A's classroom events
                    assertFalse(otherStream.seenLines().stream().anyMatch(l -> l.contains(classroomDeviceId)),
                            "Cross-tenant SSE leak detected on Teacher B stream!");

                    // BR-46: Teacher logout immediately closes teacher's SSE stream, while Kiosk tablet remains paired & active!
                    assertEquals(204, teacher.send("POST", "/auth/logout", null, true).statusCode());
                    assertTrue(teacherStream.awaitEof(5000), "Teacher SSE stream must close immediately on logout");
                    assertEquals(200, kiosk.send("GET", "/kiosk/state", null, false).statusCode(),
                            "BR-46: Kiosk tablet must stay paired and active after teacher logs out");

                    // Teacher logs back in and unpairs device -> Kiosk SSE stream immediately closes
                    var teacherRelogin = login(client, base, json, usernameA, password);
                    assertEquals(204, teacherRelogin.send("DELETE", "/classroom/devices/" + classroomDeviceId, null, true).statusCode());
                    assertTrue(kioskStream.awaitEof(5000), "Kiosk SSE stream must close immediately when unpaired");
                }
            }
        }

        @Test void perDeviceTwoStreamCapAndPerTeacherFiveStreamCapEvictOldestEmittersCleanly() throws Exception {
            var teacher = login(client, base, json, usernameA, password);
            var tok = teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Cap Tablet\"}", true);
            assertEquals(201, tok.statusCode());
            var kiosk = fresh(client, base, json);
            var pair = kiosk.send("POST", "/kiosk/pair", json.writeValueAsString(Map.of(
                    "code", body(json, tok).get("shortCode"),
                    "deviceId", UUID.randomUUID().toString())), true);
            assertEquals(200, pair.statusCode());
            kiosk.refresh();
            String classroomDeviceId = (String) body(json, pair).get("classroomDeviceId");

            // Per-device cap = 2: opening 3rd stream evicts 1st stream
            try (var k1 = openSse(client, base + "/kiosk/events", kiosk.cookie);
                 var k2 = openSse(client, base + "/kiosk/events", kiosk.cookie)) {
                assertTrue(k1.awaitLineContaining("connected", 5000));
                assertTrue(k2.awaitLineContaining("connected", 5000));
                try (var k3 = openSse(client, base + "/kiosk/events", kiosk.cookie)) {
                    assertTrue(k3.awaitLineContaining("connected", 5000));
                    assertTrue(k1.awaitEof(5000), "Oldest Kiosk SSE stream (1 of 3) must be evicted when cap=2 is exceeded");
                }
            }

            // Per-teacher cap = 5: opening 6th stream evicts 1st stream
            var teacherStreams = new ArrayList<SseReader>();
            try {
                for (int i = 0; i < 5; i++) {
                    var s = openSse(client, base + "/classroom/events", teacher.cookie);
                    teacherStreams.add(s);
                    assertTrue(s.awaitLineContaining("connected", 5000));
                }
                try (var sixth = openSse(client, base + "/classroom/events", teacher.cookie)) {
                    assertTrue(sixth.awaitLineContaining("connected", 5000));
                    assertTrue(teacherStreams.getFirst().awaitEof(5000),
                            "Oldest Teacher SSE stream (1 of 6) must be evicted when cap=5 is exceeded");
                }
            } finally {
                for (var s : teacherStreams) s.close();
                teacher.send("DELETE", "/classroom/devices/" + classroomDeviceId, null, true);
            }
            // Wait up to 2s for the next 350ms scheduled keepalive sweep to reap client-closed TCP emitters
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (System.nanoTime() < deadline && registry.activeEmitterCount() > 0) {
                Thread.sleep(50);
            }
            assertEquals(0, registry.activeEmitterCount(), "Scheduled keepalive sweep must reap closed SSE client sockets");
        }
    }

    @Nested
    @SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
            "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
            "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
            "server.ssl.key-store-type=PKCS12",
            "ppdk.classroom.sse-timeout-ms=350"
    })
    @TestInstance(TestInstance.Lifecycle.PER_CLASS)
    class AsyncDispatchTimeoutCleanCompletionTest {
        @LocalServerPort int port;
        @Autowired IIdentitySeedCase identities;

        final JsonMapper json = JsonMapper.builder().build();
        final UUID teacherId = UUID.randomUUID();
        final String username = "sse-timeout-" + teacherId, password = "test-only-" + UUID.randomUUID();
        HttpClient client;
        String base;

        @BeforeAll void setup() throws Exception {
            identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherId, username, password)));
            client = buildHttpClient();
            boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
            base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
        }

        @AfterAll void close() { if (client != null) client.close(); }

        @Test void sseTimeoutCompletesAsyncDispatchCleanlyWithoutProblemJsonCorruption() throws Exception {
            var teacher = login(client, base, json, username, password);
            try (var stream = openSse(client, base + "/classroom/events", teacher.cookie)) {
                assertTrue(stream.awaitLineContaining("connected", 5000));
                assertTrue(stream.awaitEof(5000), "Emitter configured with 350ms timeout must complete cleanly");
                for (String line : stream.seenLines()) {
                    assertFalse(line.contains("AUTH_REQUIRED") || line.contains("INTERNAL_ERROR") || line.contains("application/problem+json"),
                            "Async dispatch timeout must never append Problem JSON into SSE stream: " + line);
                }
            }
        }
    }

    private static HttpClient buildHttpClient() throws Exception {
        boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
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
        return builder.build();
    }

    private static SseReader openSse(HttpClient client, String url, String cookie) throws Exception {
        var req = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(20))
                .header("Accept", "text/event-stream")
                .header("Cookie", cookie)
                .GET()
                .build();
        HttpResponse<InputStream> resp = client.send(req, HttpResponse.BodyHandlers.ofInputStream());
        assertEquals(200, resp.statusCode());
        return new SseReader(resp.headers(), resp.body());
    }

    private static final class SseReader implements AutoCloseable {
        private static final String EOF_MARKER = "<<EOF>>";
        final HttpHeaders headers;
        private final InputStream stream;
        private final BlockingQueue<String> queue = new LinkedBlockingQueue<>();
        private final List<String> history = new CopyOnWriteArrayList<>();
        private final CountDownLatch eof = new CountDownLatch(1);
        private final Thread readerThread;

        SseReader(HttpHeaders headers, InputStream stream) {
            this.headers = headers;
            this.stream = stream;
            this.readerThread = Thread.ofVirtual().start(() -> {
                try (var reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        history.add(line);
                        queue.offer(line);
                    }
                } catch (Exception ignored) {
                } finally {
                    queue.offer(EOF_MARKER);
                    eof.countDown();
                }
            });
        }

        boolean awaitLineContaining(String substring, long timeoutMs) throws InterruptedException {
            for (String prev : history) {
                if (prev.contains(substring)) return true;
            }
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
            while (System.nanoTime() < deadline) {
                long remainingMs = Math.max(1L, TimeUnit.NANOSECONDS.toMillis(deadline - System.nanoTime()));
                String next = queue.poll(remainingMs, TimeUnit.MILLISECONDS);
                if (next == null) break;
                if (EOF_MARKER.equals(next)) return history.stream().anyMatch(l -> l.contains(substring));
                if (next.contains(substring)) return true;
            }
            return history.stream().anyMatch(l -> l.contains(substring));
        }

        boolean awaitEof(long timeoutMs) throws InterruptedException {
            return eof.await(timeoutMs, TimeUnit.MILLISECONDS);
        }

        List<String> seenLines() {
            return List.copyOf(history);
        }

        @Override
        public void close() {
            try { stream.close(); } catch (Exception ignored) { }
            readerThread.interrupt();
        }
    }

    private static Map<?, ?> body(JsonMapper json, HttpResponse<String> r) {
        return json.readValue(r.body(), Map.class);
    }

    private static ClientState fresh(HttpClient client, String base, JsonMapper json) throws Exception {
        var s = new ClientState(client, base, json);
        s.refresh();
        return s;
    }

    private static ClientState login(HttpClient client, String base, JsonMapper json, String username, String password) throws Exception {
        var s = fresh(client, base, json);
        assertEquals(200, s.send("POST", "/auth/login",
                json.writeValueAsString(Map.of("username", username, "password", password)), true).statusCode());
        s.refresh();
        return s;
    }

    private static final class ClientState {
        final HttpClient client;
        final String base;
        final JsonMapper json;
        String cookie, csrf;

        ClientState(HttpClient client, String base, JsonMapper json) {
            this.client = client;
            this.base = base;
            this.json = json;
        }

        void refresh() throws Exception {
            var r = send("GET", "/auth/csrf", null, false);
            assertEquals(200, r.statusCode());
            csrf = (String) json.readValue(r.body(), Map.class).get("token");
        }

        HttpResponse<String> send(String method, String path, String payload, boolean proof) throws Exception {
            return send(method, path, payload, proof, null);
        }

        HttpResponse<String> send(String method, String path, String payload, boolean proof, String etag) throws Exception {
            var req = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20));
            if (cookie != null) req.header("Cookie", cookie);
            if (proof && csrf != null) req.header("X-CSRF-TOKEN", csrf);
            if (etag != null) req.header("If-Match", etag);
            if (payload != null) req.header("Content-Type", "application/json");
            req.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
            var resp = client.send(req.build(), HttpResponse.BodyHandlers.ofString());
            resp.headers().firstValue("Set-Cookie").ifPresent(v -> cookie = v.split(";", 2)[0]);
            return resp;
        }
    }
}
