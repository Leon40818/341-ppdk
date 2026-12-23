package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.Application;
import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.classroom.IClassroomCase;
import edu.usm.ppdk.cases.identity.IIdentityCase;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.config.SessionCleanupConfiguration;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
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
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies BE-09:
 * 1) Per-IP rate limiting for cookieless anonymous GET /api/v1/auth/csrf (without blocking existing valid sessions),
 * 2) Bounded scheduled batch deletion of expired/revoked >24h browser_session rows preserving active/recent rows,
 * 3) Real PostgreSQL query planner index usage on browser_session_expiry_idx.
 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(classes = Application.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12",
        "ppdk.rate-limit.anonymous-csrf.max-requests=3",
        "ppdk.rate-limit.anonymous-csrf.window-seconds=60",
        "ppdk.session-cleanup.enabled=true",
        "ppdk.session-cleanup.fixed-delay-ms=3600000"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class SessionHygieneHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentityCase identityCase;
    @Autowired IClassroomCase classroomCase;
    @Autowired IIdentitySeedCase identitySeeds;
    @Autowired SessionCleanupConfiguration cleanupConfig;
    @Autowired ICredentialPort credentials;
    @Autowired DataSource database;

    final JsonMapper json = JsonMapper.builder().build();
    final UUID teacherId = UUID.randomUUID();
    final String username = "hygiene-" + teacherId;
    final String password = "test-only-" + UUID.randomUUID();
    HttpClient client;
    String base;

    @BeforeAll void setup() throws Exception {
        identitySeeds.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherId, username, password)));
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

    @Test void cookielessAnonymousCsrfIsRateLimitedPerIpWhileExistingSessionRemainsAllowed() throws Exception {
        assertNotNull(cleanupConfig);
        String validCookie = null;
        for (int i = 0; i < 3; i++) {
            var response = sendGet("/auth/csrf", null);
            assertEquals(200, response.statusCode(), response.body());
            if (validCookie == null) {
                validCookie = response.headers().firstValue("Set-Cookie").orElseThrow().split(";", 2)[0];
            }
        }
        long rowsBeforeLimited = scalar("SELECT count(*) FROM browser_session");
        var limited = sendGet("/auth/csrf", null);
        assertEquals(429, limited.statusCode(), limited.body());
        assertEquals("RATE_LIMITED", json.readValue(limited.body(), Map.class).get("code"));
        String retryAfter = limited.headers().firstValue("Retry-After").orElseThrow();
        assertTrue(retryAfter.matches("\\d+") && Integer.parseInt(retryAfter) >= 1);
        assertEquals(rowsBeforeLimited, scalar("SELECT count(*) FROM browser_session"));

        // Existing valid session refreshing CSRF with its cookie is not blocked by anonymous IP limit
        var existingRefresh = sendGet("/auth/csrf", validCookie);
        assertEquals(200, existingRefresh.statusCode(), existingRefresh.body());
    }

    @Test void boundedSessionCleanupDeletesOnlyExpiredOrRevokedOver24hAndUsesExpiryIndex() throws Exception {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        UUID activeId = insertSession(now.minusSeconds(60), now.plus(Duration.ofHours(8)), null);
        UUID recentExpiredId = insertSession(now.minus(Duration.ofHours(4)), now.minus(Duration.ofHours(2)), null);
        UUID recentRevokedId = insertSession(now.minus(Duration.ofHours(3)), now.plus(Duration.ofHours(5)), now.minus(Duration.ofHours(2)));
        UUID staleExpired1 = insertSession(now.minus(Duration.ofHours(35)), now.minus(Duration.ofHours(27)), null);
        UUID staleExpired2 = insertSession(now.minus(Duration.ofHours(34)), now.minus(Duration.ofHours(26)), null);
        UUID staleExpired3 = insertSession(now.minus(Duration.ofHours(33)), now.minus(Duration.ofHours(25)), null);
        UUID staleRevoked = insertSession(now.minus(Duration.ofHours(26)), now.minus(Duration.ofHours(18)), now.minus(Duration.ofHours(25)));

        // Clean any older rows from previous tests first, then re-insert/measure strictly our bounded batch
        int batchDeleted = identityCase.purgeStaleSessions(Duration.ofHours(24), 2);
        assertEquals(2, batchDeleted, "Batch cleanup must strictly honor LIMIT 2");

        // Drain remaining stale rows with default 1000 bound
        while (identityCase.purgeStaleSessions(Duration.ofHours(24), 1000) > 0) {
            // drain
        }

        // Active and <24h sessions must remain intact
        assertEquals(1L, countSession(activeId));
        assertEquals(1L, countSession(recentExpiredId));
        assertEquals(1L, countSession(recentRevokedId));
        // >24h expired and >24h revoked sessions must be deleted
        assertEquals(0L, countSession(staleExpired1));
        assertEquals(0L, countSession(staleExpired2));
        assertEquals(0L, countSession(staleExpired3));
        assertEquals(0L, countSession(staleRevoked));
        // Teacher row untouched
        assertEquals(1L, scalar("SELECT count(*) FROM teacher WHERE id='" + teacherId + "'::uuid"));

        // Verify PostgreSQL planner uses browser_session_expiry_idx for the exact cleanup predicate
        try (var c = database.getConnection()) {
            c.setAutoCommit(false);
            try (var s = c.createStatement()) {
                s.execute("SET LOCAL enable_seqscan = false");
                s.execute("SET LOCAL enable_bitmapscan = false");
                String explainSql = "EXPLAIN (COSTS OFF) DELETE FROM browser_session WHERE id IN ("
                        + "SELECT id FROM browser_session WHERE expires_at < CURRENT_TIMESTAMP "
                        + "AND (expires_at < CURRENT_TIMESTAMP - interval '24 hours' OR revoked_at < CURRENT_TIMESTAMP - interval '24 hours') "
                        + "ORDER BY expires_at LIMIT 1000)";
                var plan = new StringBuilder();
                try (var rs = s.executeQuery(explainSql)) {
                    while (rs.next()) plan.append(rs.getString(1)).append('\n');
                }
                assertTrue(plan.toString().contains("browser_session_expiry_idx"),
                        "Expected PostgreSQL plan to use browser_session_expiry_idx, actual plan:\n" + plan);
            } finally {
                c.rollback();
            }
        }
    }

    @Test void classroomCleanupDeletesOnlyUnconsumedExpiredPairingTokensAndResolvedHelpOver7Days() throws Exception {
        Instant now = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        UUID classroomDeviceId = UUID.randomUUID();
        try (var c = database.getConnection();
             var ps = c.prepareStatement("INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,version,paired_at,last_seen_at) VALUES (?,?,?,'Cleanup Tablet','PAIRED',1,?,?)")) {
            ps.setObject(1, classroomDeviceId);
            ps.setObject(2, teacherId);
            ps.setObject(3, UUID.randomUUID());
            ps.setTimestamp(4, Timestamp.from(now));
            ps.setTimestamp(5, Timestamp.from(now));
            assertEquals(1, ps.executeUpdate());
        }

        UUID expiredUnconsumedToken = insertPairingToken(now.minus(Duration.ofHours(30)), now.minus(Duration.ofHours(29)), null, null);
        UUID expiredConsumedToken = insertPairingToken(now.minus(Duration.ofHours(30)), now.minus(Duration.ofHours(29)), now.minus(Duration.ofHours(29).plusMinutes(5)), classroomDeviceId);
        UUID activeUnconsumedToken = insertPairingToken(now.minus(Duration.ofMinutes(1)), now.plus(Duration.ofMinutes(9)), null, null);

        while (classroomCase.purgeExpiredUnconsumedPairingTokens(Duration.ofHours(24), 1000) > 0) {
            // drain expired unconsumed tokens
        }
        assertEquals(0L, scalar("SELECT count(*) FROM device_pairing_token WHERE id='" + expiredUnconsumedToken + "'::uuid"));
        assertEquals(1L, scalar("SELECT count(*) FROM device_pairing_token WHERE id='" + expiredConsumedToken + "'::uuid"),
                "Consumed historical pairing tokens must remain for audit");
        assertEquals(1L, scalar("SELECT count(*) FROM device_pairing_token WHERE id='" + activeUnconsumedToken + "'::uuid"));

        UUID oldResolvedHelp = insertHelpRequest(classroomDeviceId, "RESOLVED", now.minus(Duration.ofDays(9)), now.minus(Duration.ofDays(8)));
        UUID recentResolvedHelp = insertHelpRequest(classroomDeviceId, "RESOLVED", now.minus(Duration.ofDays(3)), now.minus(Duration.ofDays(2)));
        UUID openHelp = insertHelpRequest(classroomDeviceId, "OPEN", now.minus(Duration.ofDays(10)), null);

        while (classroomCase.purgeResolvedHelpRequests(Duration.ofDays(7), 1000) > 0) {
            // drain >7d resolved help requests
        }
        assertEquals(0L, scalar("SELECT count(*) FROM device_help_request WHERE id='" + oldResolvedHelp + "'::uuid"));
        assertEquals(1L, scalar("SELECT count(*) FROM device_help_request WHERE id='" + recentResolvedHelp + "'::uuid"));
        assertEquals(1L, scalar("SELECT count(*) FROM device_help_request WHERE id='" + openHelp + "'::uuid"));
    }

    private UUID insertPairingToken(Instant createdAt, Instant expiresAt, Instant consumedAt, UUID consumedDeviceId) throws Exception {
        UUID id = UUID.randomUUID();
        String tokenHash = credentials.hash(credentials.generate());
        String shortHash = credentials.hash(credentials.generate());
        try (var c = database.getConnection();
             var ps = c.prepareStatement("INSERT INTO device_pairing_token(id,owner_teacher_id,token_hash,short_code_hash,created_at,expires_at,consumed_at,consumed_device_id) VALUES (?,?,?,?,?,?,?,?)")) {
            ps.setObject(1, id);
            ps.setObject(2, teacherId);
            ps.setString(3, tokenHash);
            ps.setString(4, shortHash);
            ps.setTimestamp(5, Timestamp.from(createdAt));
            ps.setTimestamp(6, Timestamp.from(expiresAt));
            if (consumedAt == null) {
                ps.setNull(7, java.sql.Types.TIMESTAMP);
                ps.setNull(8, java.sql.Types.OTHER);
            } else {
                ps.setTimestamp(7, Timestamp.from(consumedAt));
                ps.setObject(8, consumedDeviceId);
            }
            assertEquals(1, ps.executeUpdate());
        }
        return id;
    }

    private UUID insertHelpRequest(UUID classroomDeviceId, String status, Instant requestedAt, Instant resolvedAt) throws Exception {
        UUID id = UUID.randomUUID();
        try (var c = database.getConnection();
             var ps = c.prepareStatement("INSERT INTO device_help_request(id,owner_teacher_id,classroom_device_id,status,reason,requested_at,resolved_at) VALUES (?,?,?,?,'learner_button',?,?)")) {
            ps.setObject(1, id);
            ps.setObject(2, teacherId);
            ps.setObject(3, classroomDeviceId);
            ps.setString(4, status);
            ps.setTimestamp(5, Timestamp.from(requestedAt));
            if (resolvedAt == null) ps.setNull(6, java.sql.Types.TIMESTAMP);
            else ps.setTimestamp(6, Timestamp.from(resolvedAt));
            assertEquals(1, ps.executeUpdate());
        }
        return id;
    }

    private UUID insertSession(Instant createdAt, Instant expiresAt, Instant revokedAt) throws Exception {
        UUID id = UUID.randomUUID();
        String hash = credentials.hash(credentials.generate());
        String csrf = credentials.generate();
        try (var c = database.getConnection();
             var ps = c.prepareStatement("INSERT INTO browser_session(id,credential_hash,mode,teacher_id,kiosk_device_id,csrf_secret,created_at,last_seen_at,expires_at,revoked_at) VALUES (?,?,?,?,NULL,?,?,?,?,?)")) {
            ps.setObject(1, id);
            ps.setString(2, hash);
            ps.setString(3, "TEACHER");
            ps.setObject(4, teacherId);
            ps.setString(5, csrf);
            ps.setTimestamp(6, Timestamp.from(createdAt));
            ps.setTimestamp(7, Timestamp.from(createdAt));
            ps.setTimestamp(8, Timestamp.from(expiresAt));
            if (revokedAt == null) ps.setNull(9, java.sql.Types.TIMESTAMP);
            else ps.setTimestamp(9, Timestamp.from(revokedAt));
            assertEquals(1, ps.executeUpdate());
        }
        return id;
    }

    private long countSession(UUID id) throws Exception {
        return scalar("SELECT count(*) FROM browser_session WHERE id='" + id + "'::uuid");
    }

    private HttpResponse<String> sendGet(String path, String cookie) throws Exception {
        var req = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(15)).GET();
        if (cookie != null) req.header("Cookie", cookie);
        return client.send(req.build(), HttpResponse.BodyHandlers.ofString());
    }

    private long scalar(String sql) throws Exception {
        try (var c = database.getConnection(); var s = c.createStatement(); var r = s.executeQuery(sql)) {
            assertTrue(r.next());
            return r.getLong(1);
        }
    }
}
