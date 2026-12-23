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
import static org.junit.jupiter.api.Assertions.*;

/** Verifies bilingual EN/BM 5-pack catalog, ?locale preview, retirement, localized bundle freezing, and legacy 4-key CLOSED bundle reads. */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class BilingualCurriculumHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired ActivityDefinitionCodec codec;
    @Autowired DataSource database;
    final JsonMapper json = JsonMapper.builder().build();
    final UUID teacherId = UUID.randomUUID();
    final String username = "bilingual-" + teacherId, password = "test-only-" + UUID.randomUUID();
    HttpClient client;
    String base;
    List<String> msDefinitions;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherId, username, password)));
        try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
            var defs = ((List<?>) json.readValue(in, Map.class).get("activities")).stream().map(json::writeValueAsString).toList();
            assertEquals(6, content.seedContent(defs, false));
        }
        try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities_ms.json")) {
            msDefinitions = ((List<?>) json.readValue(in, Map.class).get("activities")).stream().map(json::writeValueAsString).toList();
            assertEquals(5, content.seedLocalizations(msDefinitions, false));
        }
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

    @AfterAll void close() { if (client != null) client.close(); }

    @Test void catalogAndPreviewSupportEnAndMsAndExcludeRetiredPack() throws Exception {
        var teacher = login();
        var enResp = teacher.send("GET", "/activities?locale=en", null, null, false);
        assertEquals(200, enResp.statusCode());
        var enItems = (List<?>) body(enResp).get("items");
        assertTrue(enItems.stream().noneMatch(o -> "asas-komunikasi-ms".equals(((Map<?, ?>) o).get("id"))));
        var enObj = enItems.stream().map(o -> (Map<?, ?>) o).filter(m -> "object-recognition".equals(m.get("id"))).findFirst().orElseThrow();
        assertEquals("en", enObj.get("locale"));
        assertEquals(List.of("en", "ms"), enObj.get("availableLocales"));

        var msResp = teacher.send("GET", "/activities?locale=ms", null, null, false);
        assertEquals(200, msResp.statusCode());
        var msItems = (List<?>) body(msResp).get("items");
        var msObj = msItems.stream().map(o -> (Map<?, ?>) o).filter(m -> "object-recognition".equals(m.get("id"))).findFirst().orElseThrow();
        assertEquals("ms", msObj.get("locale"));
        assertEquals("Objek harian", msObj.get("title"));
        assertEquals(List.of("en", "ms"), msObj.get("availableLocales"));
        assertNotEquals(enObj.get("digest"), msObj.get("digest"));

        // Invalid locale -> 422 VALIDATION_FAILED
        assertCode(422, "VALIDATION_FAILED", teacher.send("GET", "/activities?locale=fr", null, null, false));
        assertCode(422, "VALIDATION_FAILED", teacher.send("GET", "/activities/object-recognition/versions/1?locale=fr", null, null, false));

        // Preview EN vs BM + historical retired pack
        var previewMs = teacher.send("GET", "/activities/object-recognition/versions/1?locale=ms", null, null, false);
        assertEquals(200, previewMs.statusCode());
        var parsedMs = codec.read(previewMs.body());
        assertEquals("ms", parsedMs.locale());
        assertEquals("Objek harian", parsedMs.title());
        assertTrue(parsedMs.items().getFirst().instructionAudioUrl().endsWith("-ms.wav"));
        assertEquals(msObj.get("digest"), parsedMs.digest());

        assertEquals(200, teacher.send("GET", "/activities/asas-komunikasi-ms/versions/1", null, null, false).statusCode());
        assertEquals(200, teacher.send("GET", "/activities/asas-komunikasi-ms/versions/1?locale=ms", null, null, false).statusCode());
        assertCode(404, "ACTIVITY_NOT_FOUND", teacher.send("GET", "/activities/asas-komunikasi-ms/versions/1?locale=en", null, null, false));
    }

    @Test void malayStudentFreezesLocalizedBundleRejectsRetiredPlanAndSupportsAttemptAndContexts() throws Exception {
        var teacher = login();
        // Invalid language rejected with 422
        assertCode(422, "VALIDATION_FAILED", teacher.send("POST", "/students",
                "{\"alias\":\"Bad Lang\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\",\"language\":\"fr\"}}", null, true));
        // Create student with language=ms
        var created = teacher.send("POST", "/students",
                "{\"alias\":\"Murid BM\",\"avatarKey\":\"AVATAR_2\",\"settings\":{\"optionCount\":3,\"soundEnabled\":true,\"celebrationEnabled\":true,\"rewardKind\":\"LEAF\",\"language\":\"ms\"}}", null, true);
        assertEquals(201, created.statusCode(), created.body());
        var student = body(created);
        assertEquals("ms", ((Map<?, ?>) student.get("settings")).get("language"));
        String studentId = (String) student.get("id");

        // Retired asas-komunikasi-ms@1 rejected by replacePlan with 422
        assertCode(422, "VALIDATION_FAILED", teacher.send("PUT", "/students/" + studentId + "/plan",
                "{\"entries\":[{\"activityId\":\"asas-komunikasi-ms\",\"activityVersion\":1}]}", "\"0\"", true));

        // Assign canonical pack object-recognition@1 via Classroom v2 Kiosk dispatch -> frozen bundle is localized in BM!
        body(teacher.send("PUT", "/students/" + studentId + "/plan",
                "{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}", "\"0\"", true));
        String contextId = UUID.randomUUID().toString(), deviceId = UUID.randomUUID().toString();
        var tokenResp = teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Tablet BM\"}", null, true);
        assertEquals(201, tokenResp.statusCode(), tokenResp.body());
        var learner = new State();
        learner.csrf = (String) body(learner.send("GET", "/auth/csrf", null, null, false)).get("token");
        var pairResp = learner.send("POST", "/kiosk/pair", json.writeValueAsString(Map.of(
                "code", body(tokenResp).get("shortCode"), "deviceId", deviceId)), null, true);
        assertEquals(200, pairResp.statusCode(), pairResp.body());
        learner.csrf = (String) body(learner.send("GET", "/auth/csrf", null, null, false)).get("token");
        String classroomDeviceId = (String) body(pairResp).get("classroomDeviceId");

        var prep = teacher.send("POST", "/classroom/devices/" + classroomDeviceId + "/assign", json.writeValueAsString(Map.of(
                "studentId", studentId, "contextId", contextId)), null, true);
        assertEquals(201, prep.statusCode(), prep.body());
        String digest = (String) ((Map<?, ?>) body(prep).get("context")).get("bundleDigest");

        var bundleResp = teacher.send("GET", "/learning-contexts/" + contextId + "/bundle", null, null, false);
        assertEquals(200, bundleResp.statusCode());
        var bundle = body(bundleResp);
        assertEquals("ms", ((Map<?, ?>) bundle.get("settings")).get("language"));
        var frozenAct = (Map<?, ?>) ((List<?>) bundle.get("activities")).getFirst();
        assertEquals("ms", frozenAct.get("locale"));
        assertEquals("Objek harian", frozenAct.get("title"));
        assertTrue(((String) ((Map<?, ?>) ((List<?>) frozenAct.get("items")).getFirst()).get("instructionAudioUrl")).endsWith("-ms.wav"));

        // Activate on Kiosk and submit golden attempt (isomorphic item/choice IDs work seamlessly in BM!)
        assertEquals(200, learner.send("POST", "/kiosk/contexts/" + contextId + "/activate",
                json.writeValueAsString(Map.of("bundleDigest", digest)), null, true).statusCode());
        Map<String, Object> golden;
        try (var in = getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")) {
            var gold = (Map<?, ?>) ((List<?>) json.readValue(in, Map.class).get("cases")).get(1);
            golden = json.readValue(json.writeValueAsString(gold.get("request")), Map.class);
        }
        String attemptId = UUID.randomUUID().toString();
        golden.put("attemptId", attemptId);
        golden.put("contextId", contextId);
        golden.put("deviceId", deviceId);
        assertEquals(201, learner.send("PUT", "/attempts/" + attemptId, json.writeValueAsString(golden), null, true).statusCode());

        // Check AttemptDetail and /contexts reflect language="ms" and BM title "Objek harian"
        var detail = body(teacher.send("GET", "/attempts/" + attemptId, null, null, false));
        assertEquals("ms", ((Map<?, ?>) detail.get("settings")).get("language"));
        var contexts = body(teacher.send("GET", "/students/" + studentId + "/contexts", null, null, false));
        var ctxItem = (Map<?, ?>) ((List<?>) contexts.get("items")).getFirst();
        assertEquals("ms", ctxItem.get("language"));
        var slot = (Map<?, ?>) ((List<?>) ctxItem.get("activities")).getFirst();
        assertEquals("Objek harian", slot.get("title"));
        assertEquals("completed", slot.get("status"));

        // Verify legacy 4-key CLOSED bundle_json row reads cleanly via HTTP with language="en"
        assertEquals(200, teacher.send("POST", "/classroom/devices/" + classroomDeviceId + "/release", "{\"force\":true}", null, true).statusCode());
        @SuppressWarnings("unchecked") Map<String, Object> legacyMap = (Map<String, Object>) canonical(json.readValue(bundleResp.body(), Map.class));
        @SuppressWarnings("unchecked") Map<String, Object> legacySettings = new TreeMap<>((Map<String, Object>) legacyMap.get("settings"));
        legacySettings.remove("language");
        legacyMap.put("settings", legacySettings);
        legacyMap.remove("bundleDigest");
        String legacyDigest = ActivityDefinitionCodec.sha256(json.writeValueAsString(legacyMap).getBytes(StandardCharsets.UTF_8));
        legacyMap.put("bundleDigest", legacyDigest);
        String legacyJson = json.writeValueAsString(legacyMap);
        try (var c = database.getConnection(); var s = c.prepareStatement("UPDATE learning_context SET bundle_json=CAST(? AS jsonb), bundle_digest=? WHERE id=CAST(? AS uuid)")) {
            s.setString(1, legacyJson); s.setString(2, legacyDigest); s.setString(3, contextId);
            assertEquals(1, s.executeUpdate());
        }
        var legacyRead = teacher.send("GET", "/learning-contexts/" + contextId + "/bundle", null, null, false);
        assertEquals(200, legacyRead.statusCode(), legacyRead.body());
        var legacyBody = body(legacyRead);
        assertEquals("en", ((Map<?, ?>) legacyBody.get("settings")).get("language"));
        assertEquals(legacyDigest, legacyBody.get("bundleDigest"));
    }

    private State login() throws Exception {
        var s = new State();
        s.csrf = (String) body(s.send("GET", "/auth/csrf", null, null, false)).get("token");
        assertEquals(200, s.send("POST", "/auth/login", json.writeValueAsString(Map.of("username", username, "password", password)), null, true).statusCode());
        s.csrf = (String) body(s.send("GET", "/auth/csrf", null, null, false)).get("token");
        return s;
    }
    private Map<?, ?> body(HttpResponse<String> r) { return json.readValue(r.body(), Map.class); }
    private Object canonical(Object value) {
        if (value instanceof Map<?, ?> map) {
            var sorted = new TreeMap<String, Object>();
            map.forEach((k, v) -> sorted.put(k.toString(), canonical(v)));
            return sorted;
        }
        if (value instanceof List<?> list) return list.stream().map(this::canonical).toList();
        return value;
    }
    private void assertCode(int status, String code, HttpResponse<String> r) {
        assertEquals(status, r.statusCode(), r.body());
        assertEquals(code, body(r).get("code"));
    }
    private class State {
        String cookie, csrf;
        HttpResponse<String> send(String method, String path, String payload, String etag, boolean proof) throws Exception {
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
