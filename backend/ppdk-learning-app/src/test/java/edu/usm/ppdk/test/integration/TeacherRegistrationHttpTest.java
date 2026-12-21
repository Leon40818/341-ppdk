package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import org.junit.jupiter.api.*;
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
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.junit.jupiter.api.Assertions.*;

/** Verifies POST /api/v1/auth/register precedence, live SQL secret rotation, concurrent uniqueness, and IP rate limit. */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12",
        "ppdk.rate-limit.register.max-requests=15",
        "ppdk.rate-limit.register.window-seconds=60"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class TeacherRegistrationHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    final JsonMapper json = JsonMapper.builder().build();
    final UUID seedTeacher = UUID.randomUUID();
    final String seedUser = "reg-seed-" + seedTeacher, seedPass = "test-only-" + UUID.randomUUID();
    HttpClient client;
    String base;
    String savedSecretHash;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(seedTeacher, seedUser, seedPass)));
        try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
            var defs = ((List<?>) json.readValue(in, Map.class).get("activities")).stream().map(json::writeValueAsString).toList();
            content.seedContent(defs, false);
        }
        savedSecretHash = querySingle("SELECT secret_hash FROM system_secret WHERE name='TEACHER_REGISTRATION_KEY'");
        assertNotNull(savedSecretHash, "Test profile startup must seed TEACHER_REGISTRATION_KEY");
        boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if (tls) {
            var trust = KeyStore.getInstance(KeyStore.getDefaultType()); trust.load(null, null);
            try (var in = Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))) {
                trust.setCertificateEntry("local-test-ca", CertificateFactory.getInstance("X.509").generateCertificate(in));
            }
            var factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()); factory.init(trust);
            var ssl = SSLContext.getInstance("TLS"); ssl.init(null, factory.getTrustManagers(), null); builder.sslContext(ssl);
        }
        client = builder.build();
        base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
    }

    @AfterAll void restore() throws Exception {
        if (savedSecretHash != null) {
            execute("INSERT INTO system_secret(name,secret_hash,updated_at) VALUES('TEACHER_REGISTRATION_KEY',?,CURRENT_TIMESTAMP(3)) ON CONFLICT(name) DO UPDATE SET secret_hash=EXCLUDED.secret_hash, updated_at=EXCLUDED.updated_at", savedSecretHash);
        }
        if (client != null) client.close();
    }

    @Test @Order(1) void registrationPrecedenceValidationSecretConflictAndSessionEnrichment() throws Exception {
        // 1. LEARNER gets 403 ROLE_FORBIDDEN even with invalid body and session stays intact
        var learner = activatedLearner();
        var learnerResp = learner.send("POST", "/auth/register", "{}", true);
        assertProblem(403, "ROLE_FORBIDDEN", learnerResp);
        assertEquals("LEARNER", body(learner.send("GET", "/auth/session", null, false)).get("mode"));

        // 2. Field validation -> 422 VALIDATION_FAILED before consuming secret/DB
        var anon = fresh();
        assertProblem(422, "VALIDATION_FAILED", anon.send("POST", "/auth/register",
                regBody("ppdk-test-registration-key-2026", "bad\u00e9user", "short", "Valid Name"), true));
        assertProblem(422, "VALIDATION_FAILED", anon.send("POST", "/auth/register",
                regBody("ppdk-test-registration-key-2026", "valid-user-" + UUID.randomUUID(), "short7!", "Valid Name"), true));
        assertProblem(422, "VALIDATION_FAILED", anon.send("POST", "/auth/register",
                regBody("ppdk-test-registration-key-2026", "valid-user-" + UUID.randomUUID(), "validpass123", "   "), true));

        // 3. Wrong secret -> 403 INVALID_REGISTRATION_SECRET
        String newUser = "reg-new-" + UUID.randomUUID();
        assertProblem(403, "INVALID_REGISTRATION_SECRET", anon.send("POST", "/auth/register",
                regBody("wrong-secret-key", newUser, "validpass123", "Cikgu Nurul"), true));

        // 4. Valid registration -> 201 Created, rotated cookie/CSRF, enriched SessionView
        String oldCookie = anon.cookie;
        var created = anon.send("POST", "/auth/register",
                regBody("ppdk-test-registration-key-2026", "  " + newUser.toUpperCase(Locale.ROOT) + "  ", "validpass123", "  Cikgu Nurul  "), true);
        assertEquals(201, created.statusCode(), created.body());
        assertEquals("no-store", created.headers().firstValue("Cache-Control").orElseThrow());
        assertNotEquals(oldCookie, anon.cookie);
        var view = body(created);
        assertEquals(Set.of("mode", "teacherId", "username", "displayName", "expiresAt"), view.keySet());
        assertEquals("TEACHER", view.get("mode"));
        assertEquals(newUser, view.get("username"));
        assertEquals("Cikgu Nurul", view.get("displayName"));
        var session = body(anon.send("GET", "/auth/session", null, false));
        assertEquals(view.get("teacherId"), session.get("teacherId"));
        assertEquals(newUser, session.get("username"));
        assertEquals("Cikgu Nurul", session.get("displayName"));

        // 5. Duplicate username (case-insensitive) -> 409 USERNAME_TAKEN
        var dup = fresh();
        assertProblem(409, "USERNAME_TAKEN", dup.send("POST", "/auth/register",
                regBody("ppdk-test-registration-key-2026", newUser.toUpperCase(Locale.ROOT), "anotherpass99", "Another"), true));

        // 6. Newly registered teacher can log in with password
        var relogin = fresh();
        var loginResp = relogin.send("POST", "/auth/login", json.writeValueAsString(Map.of("username", newUser, "password", "validpass123")), true);
        assertEquals(200, loginResp.statusCode());
        assertEquals("Cikgu Nurul", body(loginResp).get("displayName"));
    }

    @Test @Order(2) void liveZeroRestartSecretRotationWithSha256WorksImmediately() throws Exception {
        String rotated = "live-rotated-key-" + UUID.randomUUID();
        String sha256Hash = "{sha256}" + ActivityDefinitionCodec.sha256(rotated.getBytes(StandardCharsets.UTF_8));
        try {
            execute("UPDATE system_secret SET secret_hash=?, updated_at=CURRENT_TIMESTAMP(3) WHERE name='TEACHER_REGISTRATION_KEY'", sha256Hash);
            var anon = fresh();
            String user = "reg-rot-" + UUID.randomUUID();
            assertProblem(403, "INVALID_REGISTRATION_SECRET", anon.send("POST", "/auth/register",
                    regBody("ppdk-test-registration-key-2026", user, "validpass123", "Rotated Teacher"), true));
            var ok = anon.send("POST", "/auth/register",
                    regBody(rotated, user, "validpass123", "Rotated Teacher"), true);
            assertEquals(201, ok.statusCode(), ok.body());
            assertEquals("Rotated Teacher", body(ok).get("displayName"));
        } finally {
            execute("UPDATE system_secret SET secret_hash=?, updated_at=CURRENT_TIMESTAMP(3) WHERE name='TEACHER_REGISTRATION_KEY'", savedSecretHash);
        }
    }

    @Test @Order(3) void concurrentDuplicateRegistrationReturns201And409() throws Exception {
        String racingUser = "reg-race-" + UUID.randomUUID();
        var s1 = fresh();
        var s2 = fresh();
        var pool = Executors.newFixedThreadPool(2);
        try {
            var f1 = pool.submit(() -> s1.send("POST", "/auth/register", regBody("ppdk-test-registration-key-2026", racingUser, "validpass123", "Racer One"), true));
            var f2 = pool.submit(() -> s2.send("POST", "/auth/register", regBody("ppdk-test-registration-key-2026", racingUser, "validpass123", "Racer Two"), true));
            var r1 = f1.get(20, TimeUnit.SECONDS);
            var r2 = f2.get(20, TimeUnit.SECONDS);
            assertEquals(List.of(201, 409), List.of(r1.statusCode(), r2.statusCode()).stream().sorted().toList());
            var conflict = r1.statusCode() == 409 ? r1 : r2;
            assertEquals("USERNAME_TAKEN", body(conflict).get("code"));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test @Order(4) void registerRateLimitTriggers429WithRetryAfter() throws Exception {
        var anon = fresh();
        HttpResponse<String> limited = null;
        for (int i = 0; i < 20; i++) {
            var resp = anon.send("POST", "/auth/register",
                    regBody("wrong-key-" + i, "reg-rl-" + i + "-" + UUID.randomUUID(), "validpass123", "RL Teacher"), true);
            if (resp.statusCode() == 429) {
                limited = resp;
                break;
            }
            assertEquals(403, resp.statusCode());
        }
        assertNotNull(limited, "Expected 429 RATE_LIMITED within 20 attempts");
        assertProblem(429, "RATE_LIMITED", limited);
        int retryAfter = Integer.parseInt(limited.headers().firstValue("Retry-After").orElseThrow());
        assertTrue(retryAfter >= 1 && retryAfter <= 60);
    }

    private State activatedLearner() throws Exception {
        var t = fresh();
        assertEquals(200, t.send("POST", "/auth/login", json.writeValueAsString(Map.of("username", seedUser, "password", seedPass)), true).statusCode());
        t.refresh();
        var student = (String) body(t.send("POST", "/students",
                "{\"alias\":\"Reg Learner\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}", true)).get("id");
        var plan = body(t.send("PUT", "/students/" + student + "/plan",
                "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", true, "\"0\""));
        String ctx = UUID.randomUUID().toString();
        var prep = body(t.send("POST", "/learning-contexts", json.writeValueAsString(Map.of(
                "contextId", ctx, "studentId", student, "planRevisionId", plan.get("revisionId"),
                "expectedProfileVersion", 1, "deviceId", UUID.randomUUID().toString())), true));
        assertEquals(200, t.send("POST", "/learning-contexts/" + ctx + "/activate",
                json.writeValueAsString(Map.of("bundleDigest", prep.get("bundleDigest"))), true).statusCode());
        t.refresh();
        return t;
    }

    private String regBody(String key, String user, String pass, String name) {
        return json.writeValueAsString(Map.of("registrationKey", key, "username", user, "password", pass, "displayName", name));
    }

    private State fresh() throws Exception { var s = new State(); s.refresh(); return s; }
    private Map<?, ?> body(HttpResponse<String> r) { return json.readValue(r.body(), Map.class); }
    private void assertProblem(int status, String code, HttpResponse<String> r) {
        assertEquals(status, r.statusCode(), r.body());
        assertEquals(code, body(r).get("code"));
        assertEquals("no-store", r.headers().firstValue("Cache-Control").orElseThrow());
    }
    private String querySingle(String sql) throws Exception {
        try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(sql)) {
            return r.next() ? r.getString(1) : null;
        }
    }
    private void execute(String sql, String arg) throws Exception {
        try (var c = database.getConnection(); var s = c.prepareStatement(sql)) { s.setString(1, arg); s.executeUpdate(); }
    }

    private class State {
        String cookie, csrf;
        void refresh() throws Exception {
            var r = send("GET", "/auth/csrf", null, false);
            assertEquals(200, r.statusCode());
            csrf = (String) body(r).get("token");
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
