package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.Application;
import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import javax.sql.DataSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies BE-16 PUT /api/v1/attempts/{attemptId} burst rate limiter:
 * 50 consecutive offline-flush uploads succeed without 429, while the 51st triggers 429 RATE_LIMITED + integer Retry-After.
 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(classes = Application.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12",
        "ppdk.rate-limit.attempt-upload.max-requests=50",
        "ppdk.rate-limit.attempt-upload.window-seconds=60"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AttemptRateLimitHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    final JsonMapper json = JsonMapper.builder().build();
    final UUID teacherId = UUID.randomUUID();
    final String username = "attempt-rl-" + teacherId;
    final String password = "test-only-" + UUID.randomUUID();
    HttpClient client;
    String base;
    Map<String, Object> goldenRequest;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherId, username, password)));
        try (var input = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
            var source = json.readValue(input, Map.class);
            var definitions = ((List<?>) source.get("activities")).stream().map(json::writeValueAsString).toList();
            assertEquals(6, content.seedContent(definitions, false));
        }
        try (var input = getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")) {
            var cases = (List<?>) json.readValue(input, Map.class).get("cases");
            var sample = (Map<?, ?>) cases.get(1);
            goldenRequest = json.readValue(json.writeValueAsString(sample.get("request")), Map.class);
        }
        boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if (tls) {
            var trust = KeyStore.getInstance(KeyStore.getDefaultType());
            trust.load(null, null);
            try (var input = Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))) {
                trust.setCertificateEntry("local-test-ca", CertificateFactory.getInstance("X.509").generateCertificate(input));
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

    @AfterAll void close() { if (client != null) client.close(); }

    @Test void fiftyConsecutiveOfflineFlushUploadsSucceedAndFiftyFirstReturns429WithRetryAfter() throws Exception {
        var state = login(username);
        var created = state.send("POST", "/students",
                "{\"alias\":\"Offline Flush\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}",
                null, true);
        assertEquals(201, created.statusCode());
        String studentId = (String) body(created).get("id");
        var plan = state.send("PUT", "/students/" + studentId + "/plan",
                "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", "\"0\"", true);
        assertEquals(200, plan.statusCode());
        String contextId = UUID.randomUUID().toString();
        String deviceId = UUID.randomUUID().toString();
        var tokenResp = state.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Flush Tablet\"}", null, true);
        assertEquals(201, tokenResp.statusCode(), tokenResp.body());
        var kiosk = new State();
        kiosk.csrf = (String) body(kiosk.send("GET", "/auth/csrf", null, null, false)).get("token");
        var pairResp = kiosk.send("POST", "/kiosk/pair",
                json.writeValueAsString(Map.of("code", body(tokenResp).get("shortCode"), "deviceId", deviceId)), null, true);
        assertEquals(200, pairResp.statusCode(), pairResp.body());
        kiosk.csrf = (String) body(kiosk.send("GET", "/auth/csrf", null, null, false)).get("token");
        String classroomDeviceId = (String) body(pairResp).get("classroomDeviceId");

        var assigned = state.send("POST", "/classroom/devices/" + classroomDeviceId + "/assign",
                json.writeValueAsString(Map.of("studentId", studentId, "contextId", contextId)), null, true);
        assertEquals(201, assigned.statusCode(), assigned.body());
        String digest = (String) ((Map<?, ?>) body(assigned).get("context")).get("bundleDigest");
        assertEquals(200, kiosk.send("POST", "/kiosk/contexts/" + contextId + "/activate",
                json.writeValueAsString(Map.of("bundleDigest", digest)), null, true).statusCode());

        for (int i = 0; i < 50; i++) {
            Map<String, Object> payload = json.readValue(json.writeValueAsString(goldenRequest), Map.class);
            String attemptId = UUID.randomUUID().toString();
            payload.put("attemptId", attemptId);
            payload.put("contextId", contextId);
            payload.put("deviceId", deviceId);
            var response = kiosk.send("PUT", "/attempts/" + attemptId, json.writeValueAsString(payload), null, true);
            assertEquals(201, response.statusCode(), "Offline flush item #" + (i + 1) + " must not trigger 429: " + response.body());
        }

        Map<String, Object> extra = json.readValue(json.writeValueAsString(goldenRequest), Map.class);
        String extraId = UUID.randomUUID().toString();
        extra.put("attemptId", extraId);
        extra.put("contextId", contextId);
        extra.put("deviceId", deviceId);
        var limited = kiosk.send("PUT", "/attempts/" + extraId, json.writeValueAsString(extra), null, true);
        assertEquals(429, limited.statusCode(), limited.body());
        assertEquals("RATE_LIMITED", body(limited).get("code"));
        assertEquals("application/problem+json", limited.headers().firstValue("Content-Type").orElseThrow());
        assertEquals("no-store", limited.headers().firstValue("Cache-Control").orElseThrow());
        String retryAfter = limited.headers().firstValue("Retry-After").orElseThrow();
        assertTrue(retryAfter.matches("\\d+"), "Retry-After must be integer seconds, got: " + retryAfter);
        int retrySeconds = Integer.parseInt(retryAfter);
        assertTrue(retrySeconds >= 1 && retrySeconds <= 60, "Retry-After out of range: " + retrySeconds);
        assertEquals(50L, scalar("SELECT count(*) FROM attempt WHERE context_id='" + contextId + "'::uuid"));
        assertEquals(0L, scalar("SELECT count(*) FROM attempt WHERE id='" + extraId + "'::uuid"));
    }

    private State login(String user) throws Exception {
        var state = new State();
        state.csrf = (String) body(state.send("GET", "/auth/csrf", null, null, false)).get("token");
        assertEquals(200, state.send("POST", "/auth/login",
                json.writeValueAsString(Map.of("username", user, "password", password)), null, true).statusCode());
        state.csrf = (String) body(state.send("GET", "/auth/csrf", null, null, false)).get("token");
        return state;
    }

    private Map<?, ?> body(HttpResponse<String> response) { return json.readValue(response.body(), Map.class); }

    private long scalar(String sql) throws Exception {
        try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(sql)) {
            assertTrue(r.next());
            return r.getLong(1);
        }
    }

    private class State {
        String cookie, csrf;
        HttpResponse<String> send(String method, String path, String payload, String etag, boolean proof) throws Exception {
            var request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20));
            if (cookie != null) request.header("Cookie", cookie);
            if (proof && csrf != null) request.header("X-CSRF-TOKEN", csrf);
            if (etag != null) request.header("If-Match", etag);
            if (payload != null) request.header("Content-Type", "application/json");
            request.method(method, payload == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(payload));
            var response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
            response.headers().firstValue("Set-Cookie").ifPresent(v -> cookie = v.split(";", 2)[0]);
            return response;
        }
    }
}
