package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ContentResourceVO;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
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
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Comprehensive real-PostgreSQL + real-HTTPS integration test suite for Classroom v2 (ADR-0003, r3):
 * - QR & 6-char short-code pairing, SHA-256-only DB storage, concurrent single-use redemption race
 * - 12h KIOSK session lifetime (exempt from 30m teacher idle cutoff, opaque ownerTeacherId, zero teacher PII)
 * - Malaysia JKM PPDK max-10 paired tablets cap (sequential + concurrent 10th/11th race) & failure-only rate limit
 * - Dispatch idempotency, canonical frozen bundle digest, corrupted media rollback, 409 EMPTY_LEARNING_PLAN / DEVICE_BUSY / ACTIVE_CONTEXT_EXISTS extensions
 * - BR-38 stale/archived/conflict Kiosk activate auto-clear (commits CLOSED with activatedAt=null & returns Standby)
 * - Single-row live-state UPSERT (full LiveStageMirror, online presence via GREATEST without version bump) & BR-39 help requests
 * - Graceful vs Force release, BR-41 offline attempt flush across force-release & tablet rotation, BR-43 re-pairing, non-oracle unpair-self, and deadlock-free concurrent UnpairDevice vs Kiosk writes
 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
class ClassroomMultiDeviceHttpTest {

    @Nested
    @SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
            "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
            "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
            "server.ssl.key-store-type=PKCS12"
    })
    @TestInstance(TestInstance.Lifecycle.PER_CLASS)
    class CoreMultiDeviceLifecycleAndConcurrencyTest {
        @LocalServerPort int port;
        @Autowired IIdentitySeedCase identities;
        @Autowired ICurriculumSeedCase content;
        @Autowired ActivityDefinitionCodec codec;
        @Autowired DataSource database;

        final JsonMapper json = JsonMapper.builder().build();
        final UUID teacherA = UUID.randomUUID(), teacherB = UUID.randomUUID(), capTeacher = UUID.randomUUID();
        final String usernameA = "md-a-" + teacherA, usernameB = "md-b-" + teacherB, usernameCap = "md-cap-" + capTeacher;
        final String password = "test-only-" + UUID.randomUUID();
        HttpClient client;
        String base;
        List<String> definitions;
        Map<String, Object> goldenAttempt;

        @BeforeAll void setup() throws Exception {
            identities.seedTeachers(List.of(
                    new TeacherSeedRequestDTO(teacherA, usernameA, password),
                    new TeacherSeedRequestDTO(teacherB, usernameB, password),
                    new TeacherSeedRequestDTO(capTeacher, usernameCap, password)));
            try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
                definitions = ((List<?>) json.readValue(in, Map.class).get("activities"))
                        .stream().map(json::writeValueAsString).toList();
            }
            assertEquals(6, content.seedContent(definitions, false));
            try (var in = getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")) {
                var gold = (Map<?, ?>) ((List<?>) json.readValue(in, Map.class).get("cases")).get(1);
                goldenAttempt = json.readValue(json.writeValueAsString(gold.get("request")), Map.class);
            }
            client = buildHttpClient();
            boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
            base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
        }

        @AfterAll void close() { if (client != null) client.close(); }

        @Test void pairingViaQrTokenAndShortCodeStoresHashesOnlyEnforcesTwelveHourKioskSessionAndPreventsConcurrentReplay() throws Exception {
            var teacher = login(usernameA);
            ensureHeadroom(teacher, 4);

            // 1. Issue pairing token -> verify raw secrets never appear in device_pairing_token
            var issued = teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Corner Tablet\"}", true);
            assertEquals(201, issued.statusCode(), issued.body());
            var tokBody = body(issued);
            String tokenId = (String) tokBody.get("tokenId");
            String rawToken = (String) tokBody.get("token");
            String rawShortCode = (String) tokBody.get("shortCode");
            assertTrue(rawShortCode.matches("^[A-Z2-9]{3}-[A-Z2-9]{3}$"), "Unexpected shortCode format: " + rawShortCode);
            String strippedShortCode = rawShortCode.replace("-", "");
            assertEquals(0L, scalar("SELECT count(*) FROM device_pairing_token WHERE token_hash='" + rawToken
                    + "' OR short_code_hash='" + rawShortCode + "' OR short_code_hash='" + strippedShortCode + "'"));
            assertEquals(1L, scalar("SELECT count(*) FROM device_pairing_token WHERE id='" + tokenId
                    + "'::uuid AND length(token_hash)=64 AND length(short_code_hash)=64"));

            // 2. Redeem via full QR token -> verify 3-mode KIOSK SessionView (opaque ownerTeacherId, no username/displayName, ~12h expiry)
            String browserDevice1 = UUID.randomUUID().toString();
            var kiosk1 = fresh();
            String prePairCookie = kiosk1.cookie;
            var paired1 = kiosk1.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", rawToken, "deviceId", browserDevice1)), true);
            assertEquals(200, paired1.statusCode(), paired1.body());
            assertNotEquals(prePairCookie, kiosk1.cookie);
            String kioskSetCookie = paired1.headers().firstValue("Set-Cookie").orElseThrow();
            assertTrue(kioskSetCookie.startsWith("__Host-ppdk-session="));
            assertTrue(kioskSetCookie.contains("Max-Age=43200"), "Kiosk cookie must persist across 12h school day browser restarts: " + kioskSetCookie);
            assertTrue(kioskSetCookie.contains("Secure"));
            assertTrue(kioskSetCookie.contains("HttpOnly"));
            assertTrue(kioskSetCookie.contains("SameSite=Lax"));
            assertTrue(kioskSetCookie.contains("Path=/"));
            assertFalse(kioskSetCookie.contains("Domain="));
            kiosk1.refresh();
            var sessionView = body(paired1);
            assertEquals(Set.of("mode", "ownerTeacherId", "classroomDeviceId", "deviceId", "deviceLabel", "contextId", "expiresAt"),
                    sessionView.keySet());
            assertNull(sessionView.get("contextId"));
            assertEquals("KIOSK", sessionView.get("mode"));
            assertEquals(browserDevice1, sessionView.get("deviceId"));
            assertEquals("Corner Tablet", sessionView.get("deviceLabel"));
            assertEquals(teacherA.toString(), sessionView.get("ownerTeacherId"));
            long ttlSeconds = Duration.between(Instant.now(), Instant.parse((String) sessionView.get("expiresAt"))).toSeconds();
            assertTrue(ttlSeconds > 43_000 && ttlSeconds <= 43_210, "Expected ~12h Kiosk TTL, got " + ttlSeconds);
            String clsDev1 = (String) sessionView.get("classroomDeviceId");

            // KIOSK is exempt from the 30-minute teacher idle timeout when within its 12h absolute lifetime
            execute("UPDATE browser_session SET created_at = CURRENT_TIMESTAMP - INTERVAL '3 hours', last_seen_at = CURRENT_TIMESTAMP - INTERVAL '2 hours', expires_at = CURRENT_TIMESTAMP + INTERVAL '9 hours' WHERE kiosk_device_id = '" + clsDev1 + "'::uuid AND revoked_at IS NULL");
            assertEquals(200, kiosk1.send("GET", "/kiosk/state", null, false).statusCode());

            // 3. Revoking an unconsumed token blocks redemption
            var toRevoke = body(teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Revoked\"}", true));
            assertEquals(204, teacher.send("DELETE", "/classroom/pairing-tokens/" + toRevoke.get("tokenId"), null, true).statusCode());
            var probe = fresh();
            assertProblem(401, "PAIRING_TOKEN_INVALID", probe.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", toRevoke.get("shortCode"), "deviceId", UUID.randomUUID().toString())), true));

            // 4. Concurrent redemption race on hyphenated lowercase 6-char short code -> [200, 401], 1 device created
            var raceTok = body(teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Race Tablet\"}", true));
            String racePlain = ((String) raceTok.get("shortCode")).replace("-", "");
            String formattedCode = racePlain.substring(0, 3).toLowerCase(Locale.ROOT) + "-" + racePlain.substring(3).toLowerCase(Locale.ROOT);
            var racer1 = fresh();
            var racer2 = fresh();
            String devR1 = UUID.randomUUID().toString(), devR2 = UUID.randomUUID().toString();
            var barrier = new CyclicBarrier(2);
            var pool = Executors.newFixedThreadPool(2);
            try {
                var f1 = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return racer1.send("POST", "/kiosk/pair", json.writeValueAsString(Map.of("code", formattedCode, "deviceId", devR1)), true);
                });
                var f2 = pool.submit(() -> {
                    barrier.await(5, TimeUnit.SECONDS);
                    return racer2.send("POST", "/kiosk/pair", json.writeValueAsString(Map.of("code", formattedCode, "deviceId", devR2)), true);
                });
                var r1 = f1.get(15, TimeUnit.SECONDS);
                var r2 = f2.get(15, TimeUnit.SECONDS);
                assertEquals(List.of(200, 401), List.of(r1.statusCode(), r2.statusCode()).stream().sorted().toList());
                var loser = r1.statusCode() == 401 ? r1 : r2;
                assertProblem(401, "PAIRING_TOKEN_INVALID", loser);
                var winnerBody = body(r1.statusCode() == 200 ? r1 : r2);
                assertEquals(1L, scalar("SELECT count(*) FROM classroom_device WHERE device_id IN ('" + devR1 + "'::uuid,'" + devR2 + "'::uuid)"));
                assertEquals(204, teacher.send("DELETE", "/classroom/devices/" + winnerBody.get("classroomDeviceId"), null, true).statusCode());
            } finally {
                pool.shutdownNow();
                teacher.send("DELETE", "/classroom/devices/" + clsDev1, null, true);
            }
        }

        @Test void maxTenPairedDevicesCapHoldsSequentiallyAndUnderConcurrencyWithoutTriggeringFailureRateLimit() throws Exception {
            var teacher = login(usernameCap);
            var pairedIds = new ArrayList<String>();
            try {
                // 10 consecutive valid pairings from the same IP all succeed (200) without triggering 10-failure IP lockout
                for (int i = 1; i <= 10; i++) {
                    var tok = body(teacher.send("POST", "/classroom/pairing-tokens",
                            json.writeValueAsString(Map.of("suggestedLabel", "PPDK Tablet " + i)), true));
                    var k = fresh();
                    var resp = k.send("POST", "/kiosk/pair",
                            json.writeValueAsString(Map.of("code", tok.get("shortCode"), "deviceId", UUID.randomUUID().toString())), true);
                    assertEquals(200, resp.statusCode(), "Valid pairing #" + i + " failed: " + resp.body());
                    pairedIds.add((String) body(resp).get("classroomDeviceId"));
                }
                assertEquals(10, ((List<?>) body(teacher.send("GET", "/classroom/devices", null, false)).get("devices")).size());

                // At 10 paired tablets, issuing an 11th pairing token is immediately blocked with 409 DEVICE_LIMIT_REACHED
                assertProblem(409, "DEVICE_LIMIT_REACHED",
                        teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Tablet 11\"}", true));

                // Unpair 10th device (leaving 9 paired), issue 2 tokens, and race two redemptions concurrently -> [200, 409 DEVICE_LIMIT_REACHED], strictly 10 paired!
                String removed = pairedIds.removeLast();
                assertEquals(204, teacher.send("DELETE", "/classroom/devices/" + removed, null, true).statusCode());

                var raceTokA = body(teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Slot 10A\"}", true));
                var raceTokB = body(teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"Slot 10B\"}", true));
                var rkA = fresh();
                var rkB = fresh();
                var barrier = new CyclicBarrier(2);
                var pool = Executors.newFixedThreadPool(2);
                try {
                    var fa = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        return rkA.send("POST", "/kiosk/pair",
                                json.writeValueAsString(Map.of("code", raceTokA.get("shortCode"), "deviceId", UUID.randomUUID().toString())), true);
                    });
                    var fb = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        return rkB.send("POST", "/kiosk/pair",
                                json.writeValueAsString(Map.of("code", raceTokB.get("shortCode"), "deviceId", UUID.randomUUID().toString())), true);
                    });
                    var ra = fa.get(15, TimeUnit.SECONDS);
                    var rb = fb.get(15, TimeUnit.SECONDS);
                    assertEquals(List.of(200, 409), List.of(ra.statusCode(), rb.statusCode()).stream().sorted().toList());
                    assertProblem(409, "DEVICE_LIMIT_REACHED", ra.statusCode() == 409 ? ra : rb);
                    pairedIds.add((String) body(ra.statusCode() == 200 ? ra : rb).get("classroomDeviceId"));
                    assertEquals(10L, scalar("SELECT count(*) FROM classroom_device WHERE owner_teacher_id='" + capTeacher + "'::uuid AND status='PAIRED'"));
                } finally {
                    pool.shutdownNow();
                }
            } finally {
                for (String id : pairedIds) {
                    teacher.send("DELETE", "/classroom/devices/" + id, null, true);
                }
            }
        }

        @Test void dispatchIdempotencyCanonicalDigestConflictsExtensionsBadResourceRollbackAndRenameConcurrency() throws Exception {
            var teacher = login(usernameA);
            ensureHeadroom(teacher, 4);

            var t1 = pairDevice(teacher, "Blue Tablet");
            var t2 = pairDevice(teacher, "Green Tablet");
            try {
                // Rename optimistic concurrency (If-Match required -> 428, stale -> 412, valid -> 200 ETag "2")
                assertProblem(428, "PRECONDITION_REQUIRED", teacher.send("PATCH", "/classroom/devices/" + t1.classroomDeviceId,
                        "{\"label\":\"Blue Tablet Renamed\"}", true));
                var renamed = teacher.send("PATCH", "/classroom/devices/" + t1.classroomDeviceId,
                        "{\"label\":\"Blue Tablet\"}", true, "\"1\"");
                assertEquals(200, renamed.statusCode());
                assertEquals("\"2\"", renamed.headers().firstValue("ETag").orElseThrow());
                assertProblem(412, "VERSION_MISMATCH", teacher.send("PATCH", "/classroom/devices/" + t1.classroomDeviceId,
                        "{\"label\":\"Stale Rename\"}", true, "\"1\""));

                // Student with 0-entry plan -> 409 EMPTY_LEARNING_PLAN
                String student1 = createStudent(teacher, "Aina Dispatch");
                assertProblem(409, "EMPTY_LEARNING_PLAN", teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student1, "contextId", UUID.randomUUID().toString())), true));

                // Save valid plan & dispatch -> 201, uppercase UUID idempotent retry -> 200 replayed=true
                savePlan(teacher, student1, "object-recognition", "\"0\"");
                String ctx1 = UUID.randomUUID().toString();
                var assign1 = teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student1, "contextId", ctx1)), true);
                assertEquals(201, assign1.statusCode(), assign1.body());
                assertEquals(false, body(assign1).get("replayed"));

                var replay = teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student1.toUpperCase(Locale.ROOT), "contextId", ctx1.toUpperCase(Locale.ROOT))), true);
                assertEquals(200, replay.statusCode(), replay.body());
                assertEquals(true, body(replay).get("replayed"));

                // Verify canonical SHA-256 bundleDigest
                var bundleResp = teacher.send("GET", "/learning-contexts/" + ctx1 + "/bundle", null, false);
                assertEquals(200, bundleResp.statusCode());
                var frozen = body(bundleResp);
                var digestMap = new TreeMap<String, Object>();
                frozen.forEach((k, v) -> { if (!"bundleDigest".equals(k)) digestMap.put(k.toString(), canonical(v)); });
                assertEquals(frozen.get("bundleDigest"), ActivityDefinitionCodec.sha256(json.writeValueAsBytes(digestMap)));

                // Tablet 1 already has an assigned session -> assigning a different contextId returns 409 DEVICE_BUSY
                String student2 = createStudent(teacher, "Bala Dispatch");
                savePlan(teacher, student2, "quantity-one-five", "\"0\"");
                assertProblem(409, "DEVICE_BUSY", teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student2, "contextId", UUID.randomUUID().toString())), true));

                // Student 1 already assigned on Blue Tablet -> assigning Student 1 to Green Tablet returns 409 ACTIVE_CONTEXT_EXISTS with extensions.activeDeviceLabel!
                var dupStudent = teacher.send("POST", "/classroom/devices/" + t2.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student1, "contextId", UUID.randomUUID().toString())), true);
                assertProblem(409, "ACTIVE_CONTEXT_EXISTS", dupStudent);
                var extensions = (Map<?, ?>) body(dupStudent).get("extensions");
                assertNotNull(extensions, "Expected extensions.activeDeviceLabel on ACTIVE_CONTEXT_EXISTS");
                assertEquals("Blue Tablet", extensions.get("activeDeviceLabel"));

                // Reusing ctx1 for Student 2 on Green Tablet -> 409 CONTEXT_ID_CONFLICT
                assertProblem(409, "CONTEXT_ID_CONFLICT", teacher.send("POST", "/classroom/devices/" + t2.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student2, "contextId", ctx1)), true));

                // Cancel PREPARED assignment on Blue Tablet -> returns Standby, closes ctx1 with activatedAt=null
                var cancelled = teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/cancel-assign", null, true);
                assertEquals(200, cancelled.statusCode());
                assertNull(body(cancelled).get("currentContextId"));
                assertEquals("CLOSED", body(teacher.send("GET", "/learning-contexts/" + ctx1, null, false)).get("status"));
                assertNull(body(teacher.send("GET", "/learning-contexts/" + ctx1, null, false)).get("activatedAt"));

                // Corrupted media SHA-256 fails pre-lock verification (422 VALIDATION_FAILED) with 0 context rows created
                String badActivity = "bad-media-" + UUID.randomUUID();
                var original = codec.read(definitions.getFirst());
                var badResources = new ArrayList<>(original.resources());
                var r0 = badResources.getFirst();
                badResources.set(0, new ContentResourceVO(r0.url(), "f".repeat(64), r0.bytes(), r0.mediaType()));
                var draft = new ActivityVersionAggregate(new ActivityKeyVO(badActivity, 1), "Bad Media", original.type(),
                        1, "en", original.items(), badResources, "0".repeat(64));
                var badAgg = new ActivityVersionAggregate(draft.key(), draft.title(), draft.type(), 1, "en",
                        draft.items(), draft.resources(), codec.digest(draft));
                String badStudent = createStudent(teacher, "Bad Media Student");
                String badCtx = UUID.randomUUID().toString();
                try {
                    try (var c = database.getConnection();
                         var ps = c.prepareStatement("INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES (?,1,?,1,'en',?,?,CAST(? AS jsonb),?,CURRENT_TIMESTAMP(3))")) {
                        ps.setString(1, badActivity); ps.setString(2, badAgg.type()); ps.setString(3, badAgg.title());
                        ps.setInt(4, badAgg.itemCount()); ps.setString(5, codec.write(badAgg)); ps.setString(6, badAgg.digest());
                        assertEquals(1, ps.executeUpdate());
                    }
                    savePlan(teacher, badStudent, badActivity, "\"0\"");
                    assertProblem(422, "VALIDATION_FAILED", teacher.send("POST", "/classroom/devices/" + t1.classroomDeviceId + "/assign",
                            json.writeValueAsString(Map.of("studentId", badStudent, "contextId", badCtx)), true));
                    assertEquals(0L, scalar("SELECT count(*) FROM learning_context WHERE id='" + badCtx + "'::uuid"));
                } finally {
                    execute("UPDATE learning_plan SET current_revision_id=NULL,version=0 WHERE student_id='" + badStudent + "'::uuid");
                    execute("DELETE FROM plan_entry WHERE plan_revision_id IN (SELECT r.id FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='" + badStudent + "'::uuid)");
                    execute("DELETE FROM plan_revision WHERE plan_id IN (SELECT id FROM learning_plan WHERE student_id='" + badStudent + "'::uuid)");
                    execute("DELETE FROM learning_plan WHERE student_id='" + badStudent + "'::uuid");
                    execute("DELETE FROM activity_version WHERE activity_id='" + badActivity + "'");
                }
            } finally {
                teacher.send("DELETE", "/classroom/devices/" + t1.classroomDeviceId, null, true);
                teacher.send("DELETE", "/classroom/devices/" + t2.classroomDeviceId, null, true);
            }
        }

        @Test void br38AutoClearsStaleAndArchivedPreparedDispatchesAndLiveStatePlusHelpRequestsFollowSingleRowRules() throws Exception {
            var teacher = login(usernameA);
            ensureHeadroom(teacher, 4);
            var tablet = pairDevice(teacher, "Observation Tablet");
            try {
                // 1. BR-38 STUDENT_ARCHIVED while PREPARED -> 409 STUDENT_ARCHIVED + auto-closes context (activatedAt=null) + resets Standby
                String archivedStudent = createStudent(teacher, "Archive While Prepared");
                savePlan(teacher, archivedStudent, "object-recognition", "\"0\"");
                String staleCtx = UUID.randomUUID().toString();
                var assignedStale = teacher.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", archivedStudent, "contextId", staleCtx)), true);
                assertEquals(201, assignedStale.statusCode());
                String staleDigest = (String) ((Map<?, ?>) body(assignedStale).get("context")).get("bundleDigest");

                assertEquals(200, teacher.send("PATCH", "/students/" + archivedStudent, "{\"archived\":true}", true, "\"1\"").statusCode());
                assertProblem(409, "STUDENT_ARCHIVED", tablet.kiosk.send("POST", "/kiosk/contexts/" + staleCtx + "/activate",
                        json.writeValueAsString(Map.of("bundleDigest", staleDigest)), true));

                // Tablet automatically returned to Standby & zero phantom session in /students/{id}/contexts
                assertNull(body(tablet.kiosk.send("GET", "/kiosk/state", null, false)).get("assignedContext"));
                assertEquals("CLOSED", body(teacher.send("GET", "/learning-contexts/" + staleCtx, null, false)).get("status"));
                assertNull(body(teacher.send("GET", "/learning-contexts/" + staleCtx, null, false)).get("activatedAt"));
                assertEquals(0, body(teacher.send("GET", "/students/" + archivedStudent + "/contexts", null, false)).get("total"));

                // 2. Dispatch fresh student on same Standby tablet, activate, push single-row LiveState + BR-39 Help lifecycle
                String student = createStudent(teacher, "Live Mirror Student");
                savePlan(teacher, student, "object-recognition", "\"0\"");
                String ctx = UUID.randomUUID().toString();
                var assigned = teacher.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", student, "contextId", ctx)), true);
                assertEquals(201, assigned.statusCode());
                String digest = (String) ((Map<?, ?>) body(assigned).get("context")).get("bundleDigest");
                assertProblem(409, "BUNDLE_MISMATCH", tablet.kiosk.send("POST", "/kiosk/contexts/" + ctx + "/activate",
                        "{\"bundleDigest\":\"" + "0".repeat(64) + "\"}", true));
                var actResp = tablet.kiosk.send("POST", "/kiosk/contexts/" + ctx + "/activate",
                        json.writeValueAsString(Map.of("bundleDigest", digest)), true);
                assertEquals(200, actResp.statusCode());
                assertEquals(false, body(actResp).get("replayed"));
                // Idempotent replay of Kiosk activate -> 200 replayed=true
                var actReplay = tablet.kiosk.send("POST", "/kiosk/contexts/" + ctx + "/activate",
                        json.writeValueAsString(Map.of("bundleDigest", digest)), true);
                assertEquals(200, actReplay.statusCode());
                assertEquals(true, body(actReplay).get("replayed"));
                // Cancel-assign on ACTIVE context -> 409 DEVICE_BUSY (teacher must use /release on active sessions)
                assertProblem(409, "DEVICE_BUSY",
                        teacher.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/cancel-assign", null, true));

                long versionBeforeLive = scalar("SELECT version FROM classroom_device WHERE id='" + tablet.classroomDeviceId + "'::uuid");
                // Backdate classroom_device.last_seen_at by 10 minutes to prove live-state updated_at drives online=true via GREATEST!
                execute("UPDATE classroom_device SET last_seen_at = CURRENT_TIMESTAMP - INTERVAL '10 minutes' WHERE id='" + tablet.classroomDeviceId + "'::uuid");

                for (int idx : List.of(0, 1, 2)) {
                    var liveResp = tablet.kiosk.send("PUT", "/kiosk/live-state", json.writeValueAsString(Map.of(
                            "screen", "ATTEMPT",
                            "contextId", ctx,
                            "activityId", "object-recognition",
                            "activityVersion", 1,
                            "itemIndex", idx,
                            "itemCount", 5,
                            "displaySeed", "seed-" + idx,
                            "stage", Map.of(
                                    "selectedChoiceId", "cup-c1",
                                    "orderedChoiceIds", List.of(),
                                    "helpStep", 1,
                                    "hinted", true,
                                    "demonstrated", false,
                                    "terminal", false,
                                    "feedbackKind", "TRY_AGAIN",
                                    "blockReason", "NONE",
                                    "soundEnabled", true,
                                    "paused", false),
                            "planActivityStates", Map.of("object-recognition", "IN_PROGRESS"),
                            "lastInteractionAt", Instant.now().toString())), true);
                    assertEquals(200, liveResp.statusCode(), liveResp.body());
                }
                assertEquals(1L, scalar("SELECT count(*) FROM device_live_state WHERE classroom_device_id='" + tablet.classroomDeviceId + "'::uuid"));
                assertEquals(versionBeforeLive, scalar("SELECT version FROM classroom_device WHERE id='" + tablet.classroomDeviceId + "'::uuid"),
                        "Live-state heartbeats must never bump classroom_device.version");

                // BR-39: 3 rapid child help taps -> 1 active OPEN row
                var h1 = tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", true);
                var h2 = tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", true);
                var h3 = tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"learner_button\"}", true);
                assertEquals(200, h1.statusCode());
                assertEquals(body(h1).get("helpRequestId"), body(h2).get("helpRequestId"));
                assertEquals(body(h1).get("helpRequestId"), body(h3).get("helpRequestId"));
                assertEquals(1L, scalar("SELECT count(*) FROM device_help_request WHERE classroom_device_id='"
                        + tablet.classroomDeviceId + "'::uuid AND status IN ('OPEN','ACKNOWLEDGED')"));
                String helpId = (String) body(h1).get("helpRequestId");

                // Snapshot aggregates online=true, frozen bundle, latest liveState (itemIndex=2), and active helpRequest
                var snapResp = teacher.send("GET", "/classroom/devices/" + tablet.classroomDeviceId + "/snapshot", null, false);
                assertEquals(200, snapResp.statusCode(), snapResp.body());
                var snap = body(snapResp);
                assertEquals(true, ((Map<?, ?>) snap.get("device")).get("online"));
                assertEquals(2, ((Map<?, ?>) snap.get("liveState")).get("itemIndex"));
                assertEquals("TRY_AGAIN", ((Map<?, ?>) ((Map<?, ?>) snap.get("liveState")).get("stage")).get("feedbackKind"));
                assertEquals(helpId, ((Map<?, ?>) snap.get("openHelpRequest")).get("helpRequestId"));
                assertNotNull(snap.get("bundle"));

                // V10 UX2-03 & UX2-04: Teacher acknowledge -> ACKNOWLEDGED; Child cancel stamps studentResumedAt WITHOUT resolving!
                assertNull(((Map<?, ?>) snap.get("openHelpRequest")).get("studentResumedAt"));
                var acked = teacher.send("POST", "/classroom/help-requests/" + helpId + "/acknowledge", null, true);
                assertEquals(200, acked.statusCode());
                assertEquals("ACKNOWLEDGED", body(acked).get("status"));
                assertNull(body(acked).get("studentResumedAt"));

                assertEquals(204, tablet.kiosk.send("POST", "/kiosk/help-request/cancel", null, true).statusCode());
                var snapAfterResume = body(teacher.send("GET", "/classroom/devices/" + tablet.classroomDeviceId + "/snapshot", null, false));
                var resumedHelp = (Map<?, ?>) snapAfterResume.get("openHelpRequest");
                assertNotNull(resumedHelp, "Student cancel must preserve teacher visibility with studentResumedAt");
                assertEquals(helpId, resumedHelp.get("helpRequestId"));
                assertEquals("ACKNOWLEDGED", resumedHelp.get("status"));
                assertNotNull(resumedHelp.get("studentResumedAt"));
                // Second cancel is idempotent (preserves studentResumedAt)
                assertEquals(204, tablet.kiosk.send("POST", "/kiosk/help-request/cancel", null, true).statusCode());

                // Student re-requests help after resuming -> reopens same row cleanly to OPEN with cleared studentResumedAt
                var reopened = body(tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"attempt_pause\"}", true));
                assertEquals(helpId, reopened.get("helpRequestId"));
                assertEquals("OPEN", reopened.get("status"));
                assertEquals("attempt_pause", reopened.get("reason"));
                assertNull(reopened.get("acknowledgedAt"));
                assertNull(reopened.get("studentResumedAt"));

                // Student confirms Stop practice -> escalates active ticket to first-class session_stopped
                var stopped = body(tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"session_stopped\"}", true));
                assertEquals(helpId, stopped.get("helpRequestId"));
                assertEquals("OPEN", stopped.get("status"));
                assertEquals("session_stopped", stopped.get("reason"));
                assertNull(stopped.get("studentResumedAt"));

                // Teacher acknowledges session_stopped; idempotent retry from student preserves ACKNOWLEDGED
                var stoppedAck = body(teacher.send("POST", "/classroom/help-requests/" + helpId + "/acknowledge", null, true));
                assertEquals("ACKNOWLEDGED", stoppedAck.get("status"));
                var stoppedRetry = body(tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"session_stopped\"}", true));
                assertEquals(helpId, stoppedRetry.get("helpRequestId"));
                assertEquals("ACKNOWLEDGED", stoppedRetry.get("status"));

                // Teacher explicitly resolves -> RESOLVED
                var resolved = teacher.send("POST", "/classroom/help-requests/" + helpId + "/resolve", null, true);
                assertEquals(200, resolved.statusCode());
                assertEquals("RESOLVED", body(resolved).get("status"));

                // New standalone session_stopped request -> creates a fresh ticket ID and auto-resolves on device unpair/release
                var freshStop = body(tablet.kiosk.send("POST", "/kiosk/help-request", "{\"reason\":\"session_stopped\"}", true));
                assertNotEquals(helpId, freshStop.get("helpRequestId"));
                assertEquals("session_stopped", freshStop.get("reason"));
                assertEquals("OPEN", freshStop.get("status"));
                assertNull(freshStop.get("studentResumedAt"));
            } finally {
                teacher.send("DELETE", "/classroom/devices/" + tablet.classroomDeviceId, null, true);
            }
        }

        @Test void gracefulReleaseForceReleaseBr41OfflineFlushBr43RePairingUnpairSelfAndDeadlockFreeConcurrentUnpair() throws Exception {
            var teacher1 = login(usernameA);
            var teacher2 = login(usernameB);
            ensureHeadroom(teacher1, 4);
            ensureHeadroom(teacher2, 4);

            // 1. Graceful release on ACTIVE -> sets releaseRequestedAt -> Kiosk release-ack closes & returns Standby
            var tablet = pairDevice(teacher1, "Lifecycle Tablet");
            String s1 = createStudent(teacher1, "Student One");
            String s2 = createStudent(teacher1, "Student Two");
            savePlan(teacher1, s1, "object-recognition", "\"0\"");
            savePlan(teacher1, s2, "object-recognition", "\"0\"");

            String ctxGrace = UUID.randomUUID().toString();
            var asgGrace = body(teacher1.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/assign",
                    json.writeValueAsString(Map.of("studentId", s1, "contextId", ctxGrace)), true));
            assertEquals(200, tablet.kiosk.send("POST", "/kiosk/contexts/" + ctxGrace + "/activate",
                    json.writeValueAsString(Map.of("bundleDigest", ((Map<?, ?>) asgGrace.get("context")).get("bundleDigest"))), true).statusCode());

            var graceResp = teacher1.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/release", "{\"force\":false}", true);
            assertEquals(200, graceResp.statusCode());
            assertNotNull(body(graceResp).get("releaseRequestedAt"));
            assertEquals("ACTIVE", body(teacher1.send("GET", "/learning-contexts/" + ctxGrace, null, false)).get("status"));

            var ackState = tablet.kiosk.send("POST", "/kiosk/release-ack", null, true);
            assertEquals(200, ackState.statusCode());
            assertNull(body(ackState).get("assignedContext"));
            assertEquals("CLOSED", body(teacher1.send("GET", "/learning-contexts/" + ctxGrace, null, false)).get("status"));

            // 2. Force release (BR-41): Kiosk completes attempt offline, Teacher force-releases AND rotates tablet to Student Two,
            //    Kiosk flushes queued attempt for Student One -> 201 Created!
            String ctxForce = UUID.randomUUID().toString();
            var asgForce = body(teacher1.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/assign",
                    json.writeValueAsString(Map.of("studentId", s1, "contextId", ctxForce)), true));
            assertEquals(200, tablet.kiosk.send("POST", "/kiosk/contexts/" + ctxForce + "/activate",
                    json.writeValueAsString(Map.of("bundleDigest", ((Map<?, ?>) asgForce.get("context")).get("bundleDigest"))), true).statusCode());

            var forceResp = teacher1.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/release", "{\"force\":true}", true);
            assertEquals(200, forceResp.statusCode());
            assertNull(body(forceResp).get("currentContextId"));
            assertEquals("CLOSED", body(teacher1.send("GET", "/learning-contexts/" + ctxForce, null, false)).get("status"));

            // Immediately rotate same tablet to Student Two
            String ctxRotated = UUID.randomUUID().toString();
            var asgRot = body(teacher1.send("POST", "/classroom/devices/" + tablet.classroomDeviceId + "/assign",
                    json.writeValueAsString(Map.of("studentId", s2, "contextId", ctxRotated)), true));
            assertEquals(200, tablet.kiosk.send("POST", "/kiosk/contexts/" + ctxRotated + "/activate",
                    json.writeValueAsString(Map.of("bundleDigest", ((Map<?, ?>) asgRot.get("context")).get("bundleDigest"))), true).statusCode());

            // Kiosk reconnects and flushes Student One's offline attempt from CLOSED ctxForce -> 201 Created (BR-41)!
            var offlineAttempt = attemptPayload(ctxForce, tablet.deviceId);
            var flushed = tablet.kiosk.send("PUT", "/attempts/" + offlineAttempt.get("attemptId"),
                    json.writeValueAsString(offlineAttempt), true);
            assertEquals(201, flushed.statusCode(), "BR-41 offline attempt flush after force-release & rotation failed: " + flushed.body());

            // 3. BR-43 Re-pairing: same physical browser (tablet.deviceId) pairs with Teacher B's code ->
            //    old Teacher A classroom_device becomes UNPAIRED, new Kiosk session belongs to Teacher B!
            var tokB = body(teacher2.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"RePaired B\"}", true));
            var repaired = tablet.kiosk.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", tokB.get("shortCode"), "deviceId", tablet.deviceId)), true);
            assertEquals(200, repaired.statusCode(), repaired.body());
            tablet.kiosk.refresh();
            String newClsDevB = (String) body(repaired).get("classroomDeviceId");
            assertNotEquals(tablet.classroomDeviceId, newClsDevB);
            assertEquals("UNPAIRED", text("SELECT status FROM classroom_device WHERE id='" + tablet.classroomDeviceId + "'::uuid"));
            assertEquals("PAIRED", text("SELECT status FROM classroom_device WHERE id='" + newClsDevB + "'::uuid"));

            // 4. unpair-self (A2-6): wrong password & non-owner Teacher A password both return non-oracle 401 INVALID_CREDENTIALS
            assertProblem(401, "INVALID_CREDENTIALS", tablet.kiosk.send("POST", "/kiosk/unpair-self",
                    json.writeValueAsString(Map.of("username", usernameB, "password", "wrong-pass")), true));
            assertProblem(401, "INVALID_CREDENTIALS", tablet.kiosk.send("POST", "/kiosk/unpair-self",
                    json.writeValueAsString(Map.of("username", usernameA, "password", password)), true));
            assertEquals("PAIRED", text("SELECT status FROM classroom_device WHERE id='" + newClsDevB + "'::uuid"));

            // Owning Teacher B credentials succeed -> 204, device UNPAIRED, session revoked
            var selfUnpaired = tablet.kiosk.send("POST", "/kiosk/unpair-self",
                    json.writeValueAsString(Map.of("username", usernameB, "password", password)), true);
            assertEquals(204, selfUnpaired.statusCode());
            assertEquals("UNPAIRED", text("SELECT status FROM classroom_device WHERE id='" + newClsDevB + "'::uuid"));
            assertEquals("ANONYMOUS", body(tablet.kiosk.send("GET", "/auth/session", null, false)).get("mode"));

            // 5. Deadlock-free concurrent UnpairDevice vs Kiosk PUT /attempts + PUT /kiosk/live-state (A1-2 / BR-42)
            for (int round = 0; round < 6; round++) {
                var raceTab = pairDevice(teacher1, "Race Unpair " + round);
                String raceCtx = UUID.randomUUID().toString();
                var raceAsg = body(teacher1.send("POST", "/classroom/devices/" + raceTab.classroomDeviceId + "/assign",
                        json.writeValueAsString(Map.of("studentId", s1, "contextId", raceCtx)), true));
                assertEquals(200, raceTab.kiosk.send("POST", "/kiosk/contexts/" + raceCtx + "/activate",
                        json.writeValueAsString(Map.of("bundleDigest", ((Map<?, ?>) raceAsg.get("context")).get("bundleDigest"))), true).statusCode());

                var raceAttempt = attemptPayload(raceCtx, raceTab.deviceId);
                String livePayload = json.writeValueAsString(Map.of(
                        "screen", "ATTEMPT",
                        "contextId", raceCtx,
                        "activityId", "object-recognition",
                        "activityVersion", 1,
                        "itemIndex", 0,
                        "itemCount", 5,
                        "lastInteractionAt", Instant.now().toString()));

                var barrier = new CyclicBarrier(3);
                var pool = Executors.newFixedThreadPool(3);
                try {
                    var fUnpair = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        return teacher1.send("DELETE", "/classroom/devices/" + raceTab.classroomDeviceId, null, true);
                    });
                    var fUpload = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        return raceTab.kiosk.send("PUT", "/attempts/" + raceAttempt.get("attemptId"),
                                json.writeValueAsString(raceAttempt), true);
                    });
                    var fLive = pool.submit(() -> {
                        barrier.await(5, TimeUnit.SECONDS);
                        return raceTab.kiosk.send("PUT", "/kiosk/live-state", livePayload, true);
                    });

                    var rUnpair = fUnpair.get(15, TimeUnit.SECONDS);
                    var rUpload = fUpload.get(15, TimeUnit.SECONDS);
                    var rLive = fLive.get(15, TimeUnit.SECONDS);

                    assertEquals(204, rUnpair.statusCode(), "UnpairDevice failed in concurrent round " + round + ": " + rUnpair.body());
                    assertTrue(Set.of(201, 401).contains(rUpload.statusCode()),
                            "Expected 201 or 401 on concurrent upload, got " + rUpload.statusCode() + ": " + rUpload.body());
                    assertTrue(Set.of(200, 401, 422).contains(rLive.statusCode()),
                            "Unexpected status on concurrent live-state: " + rLive.statusCode() + ": " + rLive.body());
                    assertEquals(0L, scalar("SELECT count(*) FROM browser_session WHERE kiosk_device_id='"
                            + raceTab.classroomDeviceId + "'::uuid AND revoked_at IS NULL"));
                } finally {
                    pool.shutdownNow();
                }
            }
        }

        private record PairedTablet(ClientState kiosk, String classroomDeviceId, String deviceId) { }

        private PairedTablet pairDevice(ClientState teacher, String label) throws Exception {
            var tok = teacher.send("POST", "/classroom/pairing-tokens",
                    json.writeValueAsString(Map.of("suggestedLabel", label)), true);
            assertEquals(201, tok.statusCode(), tok.body());
            String deviceId = UUID.randomUUID().toString();
            var kiosk = fresh();
            var pair = kiosk.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", body(tok).get("shortCode"), "deviceId", deviceId)), true);
            assertEquals(200, pair.statusCode(), pair.body());
            kiosk.refresh();
            return new PairedTablet(kiosk, (String) body(pair).get("classroomDeviceId"), deviceId);
        }

        private void ensureHeadroom(ClientState teacher, int maxKeep) throws Exception {
            var items = (List<?>) body(teacher.send("GET", "/classroom/devices", null, false)).get("devices");
            while (items.size() > maxKeep) {
                String oldest = (String) ((Map<?, ?>) items.getFirst()).get("classroomDeviceId");
                assertEquals(204, teacher.send("DELETE", "/classroom/devices/" + oldest, null, true).statusCode());
                items = (List<?>) body(teacher.send("GET", "/classroom/devices", null, false)).get("devices");
            }
        }

        private String createStudent(ClientState teacher, String alias) throws Exception {
            var resp = teacher.send("POST", "/students", json.writeValueAsString(Map.of(
                    "alias", alias,
                    "avatarKey", "AVATAR_1",
                    "settings", Map.of("optionCount", 3, "soundEnabled", true, "celebrationEnabled", true, "rewardKind", "STAR"))), true);
            assertEquals(201, resp.statusCode(), resp.body());
            return (String) body(resp).get("id");
        }

        private void savePlan(ClientState teacher, String studentId, String activityId, String etag) throws Exception {
            var resp = teacher.send("PUT", "/students/" + studentId + "/plan",
                    json.writeValueAsString(Map.of("entries", List.of(Map.of("activityId", activityId, "activityVersion", 1)))), true, etag);
            assertEquals(200, resp.statusCode(), resp.body());
        }

        private Map<String, Object> attemptPayload(String contextId, String deviceId) {
            Map<String, Object> copy = json.readValue(json.writeValueAsString(goldenAttempt), Map.class);
            copy.put("attemptId", UUID.randomUUID().toString());
            copy.put("contextId", contextId);
            copy.put("deviceId", deviceId);
            return copy;
        }

        private Object canonical(Object value) {
            if (value instanceof Map<?, ?> map) {
                var result = new TreeMap<String, Object>();
                map.forEach((k, v) -> result.put(k.toString(), canonical(v)));
                return result;
            }
            if (value instanceof List<?> list) {
                return list.stream().map(this::canonical).toList();
            }
            return value;
        }

        private ClientState fresh() throws Exception {
            var s = new ClientState(client, base, json);
            s.refresh();
            return s;
        }

        private ClientState login(String username) throws Exception {
            var s = fresh();
            assertEquals(200, s.send("POST", "/auth/login",
                    json.writeValueAsString(Map.of("username", username, "password", password)), true).statusCode());
            s.refresh();
            return s;
        }

        private Map<?, ?> body(HttpResponse<String> r) { return json.readValue(r.body(), Map.class); }

        private void assertProblem(int status, String code, HttpResponse<String> r) {
            assertEquals(status, r.statusCode(), r.body());
            assertEquals(code, body(r).get("code"));
            assertEquals("no-store", r.headers().firstValue("Cache-Control").orElseThrow());
        }

        private long scalar(String sql) throws Exception {
            try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(sql)) {
                assertTrue(r.next());
                return r.getLong(1);
            }
        }

        private String text(String sql) throws Exception {
            try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(sql)) {
                assertTrue(r.next());
                return r.getString(1);
            }
        }

        private void execute(String sql) throws Exception {
            try (var c = database.getConnection(); var s = c.createStatement()) {
                s.execute(sql);
            }
        }
    }

    @Nested
    @SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
            "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
            "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
            "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
            "server.ssl.key-store-type=PKCS12",
            "ppdk.rate-limit.kiosk-live-state.max-requests=4",
            "ppdk.rate-limit.kiosk-live-state.window-seconds=60"
    })
    @TestInstance(TestInstance.Lifecycle.PER_CLASS)
    class IsolatedClassroomRateLimitHttpTest {
        @LocalServerPort int port;
        @Autowired IIdentitySeedCase identities;

        final JsonMapper json = JsonMapper.builder().build();
        final UUID teacherId = UUID.randomUUID();
        final String username = "md-rl-" + teacherId, password = "test-only-" + UUID.randomUUID();
        HttpClient client;
        String base;

        @BeforeAll void setup() throws Exception {
            identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherId, username, password)));
            client = buildHttpClient();
            boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
            base = (tls ? "https" : "http") + "://127.0.0.1:" + port + "/api/v1";
        }

        @AfterAll void close() { if (client != null) client.close(); }

        @Test void liveStatePerDeviceRateLimitAndPairingFailureRateLimitReturn429WithRetryAfter() throws Exception {
            var teacher = new ClientState(client, base, json);
            teacher.refresh();
            assertEquals(200, teacher.send("POST", "/auth/login",
                    json.writeValueAsString(Map.of("username", username, "password", password)), true).statusCode());
            teacher.refresh();

            // Pair one valid Kiosk first (before tripping IP failure lockout) and test per-device live-state rate limit (4/min)
            var tok = json.readValue(teacher.send("POST", "/classroom/pairing-tokens", "{\"suggestedLabel\":\"RL Tablet\"}", true).body(), Map.class);
            var kiosk = new ClientState(client, base, json);
            kiosk.refresh();
            assertEquals(200, kiosk.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", tok.get("shortCode"), "deviceId", UUID.randomUUID().toString())), true).statusCode());
            kiosk.refresh();

            String standbyLive = json.writeValueAsString(Map.of("screen", "STANDBY", "lastInteractionAt", Instant.now().toString()));
            for (int i = 0; i < 4; i++) {
                assertEquals(200, kiosk.send("PUT", "/kiosk/live-state", standbyLive, true).statusCode());
            }
            var liveLimited = kiosk.send("PUT", "/kiosk/live-state", standbyLive, true);
            assertEquals(429, liveLimited.statusCode(), liveLimited.body());
            assertEquals("RATE_LIMITED", json.readValue(liveLimited.body(), Map.class).get("code"));
            assertTrue(Integer.parseInt(liveLimited.headers().firstValue("Retry-After").orElseThrow()) >= 1);

            // Now send 10 invalid pairing codes -> 401 PAIRING_TOKEN_INVALID, 11th -> 429 RATE_LIMITED with Retry-After
            var guesser = new ClientState(client, base, json);
            guesser.refresh();
            for (int i = 0; i < 10; i++) {
                var bad = guesser.send("POST", "/kiosk/pair",
                        json.writeValueAsString(Map.of("code", "234567", "deviceId", UUID.randomUUID().toString())), true);
                assertEquals(401, bad.statusCode(), bad.body());
                assertEquals("PAIRING_TOKEN_INVALID", json.readValue(bad.body(), Map.class).get("code"));
            }
            var pairLimited = guesser.send("POST", "/kiosk/pair",
                    json.writeValueAsString(Map.of("code", "234567", "deviceId", UUID.randomUUID().toString())), true);
            assertEquals(429, pairLimited.statusCode(), pairLimited.body());
            assertEquals("RATE_LIMITED", json.readValue(pairLimited.body(), Map.class).get("code"));
            int retry = Integer.parseInt(pairLimited.headers().firstValue("Retry-After").orElseThrow());
            assertTrue(retry >= 1 && retry <= 300);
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
