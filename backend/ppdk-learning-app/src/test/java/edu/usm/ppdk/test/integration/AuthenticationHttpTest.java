package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.transaction.support.TransactionTemplate;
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
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 真实随机端口 HTTP/HTTPS 与 PG；不使用 MockMvc 或内存会话。 */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}", "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}", "server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AuthenticationHttpTest {
    @LocalServerPort private int port;
    @Autowired private IIdentitySeedCase seeds;
    @Autowired private DataSource source;
    @Autowired private ICredentialPort credentials;
    @Autowired private IPasswordPort passwords;
    @Autowired private ISessionService policy;
    @MockitoSpyBean private PlatformTransactionManager manager;
    private final JsonMapper json = JsonMapper.builder().build();
    private final UUID teacherA = UUID.randomUUID(), teacherB = UUID.randomUUID();
    private final String usernameA = "http-" + teacherA, usernameB = "http-" + teacherB;
    private final String password = "test-only-" + UUID.randomUUID();
    private HttpClient client;
    private String base;

    @BeforeAll void configure() throws Exception {
        seeds.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherA, usernameA, password), new TeacherSeedRequestDTO(teacherB, usernameB, password)));
        var builder = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10));
        boolean tls = "true".equals(System.getenv("PPDK_HTTPS_IT"));
        if (tls) {
            var trust = KeyStore.getInstance(KeyStore.getDefaultType()); trust.load(null, null);
            try (var input = Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))) {
                trust.setCertificateEntry("local-test-ca", CertificateFactory.getInstance("X.509").generateCertificate(input));
            }
            var factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()); factory.init(trust);
            var ssl = SSLContext.getInstance("TLS"); ssl.init(null, factory.getTrustManagers(), null); builder.sslContext(ssl);
        }
        client = builder.build(); base = (tls ? "https" : "http") + "://localhost:" + port + "/api/v1";
    }
    @AfterAll void close() { if (client != null) client.close(); }

    @Test void loginRotatesCookieAndCsrfAndLogoutRevokesDatabaseSession() throws Exception {
        var state = fresh(); String oldCookie = state.cookie, oldCsrf = state.csrf;
        var login = state.send("POST", "/auth/login", loginBody(usernameA, password), true, null);
        assertEquals(200, login.statusCode()); assertFalse(state.cookie.equals(oldCookie));
        assertEquals("TEACHER", body(login).get("mode")); assertEquals(teacherA.toString(), body(login).get("teacherId"));
        assertEquals(usernameA, body(login).get("username")); assertEquals(usernameA, body(login).get("displayName"));
        assertEquals(Set.of("mode", "teacherId", "username", "displayName", "expiresAt"), body(login).keySet());
        assertCookie(login); assertEquals("no-store", login.headers().firstValue("Cache-Control").orElseThrow());
        var previous = new State(); previous.cookie = oldCookie;
        assertEquals("ANONYMOUS", body(previous.send("GET", "/auth/session", null, false, null)).get("mode"));
        assertEquals(403, state.send("POST", "/auth/logout", null, true, null).statusCode());
        state.refresh(); assertFalse(state.csrf.equals(oldCsrf)); String currentHash = hashCookie(state.cookie);
        assertEquals(204, state.send("POST", "/auth/logout", null, true, null).statusCode());
        assertEquals(1, count("SELECT count(*) FROM browser_session WHERE credential_hash = ? AND revoked_at IS NOT NULL", currentHash));
        assertEquals(401, state.send("GET", "/students", null, false, null).statusCode());
    }

    @Test void missingIdentityCsrfAndWrongOriginAreDistinctFailures() throws Exception {
        var state = new State();
        assertCode(401, "AUTH_REQUIRED", state.send("POST", "/auth/logout", null, false, null));
        assertCode(403, "CSRF_INVALID", state.send("POST", "/auth/login", loginBody(usernameA, password), false, null));
        assertCode(403, "ORIGIN_FORBIDDEN", state.send("GET", "/auth/csrf", null, false, "null"));
        assertCode(403, "ORIGIN_FORBIDDEN", state.send("GET", "/auth/csrf", null, false, "https://other.invalid"));
        state.refresh();
        assertCode(401, "AUTH_REQUIRED", state.send("POST", "/auth/logout", null, true, null));
        assertCode(401, "AUTH_REQUIRED", state.send("GET", "/students", null, false, null));
    }

    @Test void malformedAndSchemaInvalidBodiesCannotAuthenticate() throws Exception {
        var state = fresh();
        assertCode(400, "MALFORMED_REQUEST", state.send("POST", "/auth/login", "{\"username\":\"a\",\"username\":\"b\",\"password\":\"c\"}", true, null));
        assertCode(400, "MALFORMED_REQUEST", state.send("POST", "/auth/login", loginBody(usernameA, password) + "{}", true, null));
        assertCode(422, "VALIDATION_FAILED", state.send("POST", "/auth/login", "{\"username\":\"a\",\"password\":null}", true, null));
        assertCode(422, "VALIDATION_FAILED", state.send("POST", "/auth/login", "{\"username\":\"a\",\"password\":\"b\",\"extra\":true}", true, null));
        assertCode(413, "PAYLOAD_TOO_LARGE", state.send("POST", "/auth/login", " ".repeat(65537), true, null));
        assertCode(400, "MALFORMED_REQUEST", state.send("GET", "/auth/session?unexpected=1", null, false, null));
        assertEquals("ANONYMOUS", body(state.send("GET", "/auth/session", null, false, null)).get("mode"));
    }

    @Test void invalidUnknownDisabledAndOverlongPasswordsAreGenericAndDoNotRotate() throws Exception {
        var state = fresh(); String original = state.cookie;
        assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody(usernameA, "wrong"), true, null));
        assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody("unknown-" + UUID.randomUUID(), password), true, null));
        assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody("unknown\u0000name", password), true, null));
        assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody(usernameA, "x".repeat(73)), true, null));
        execute("UPDATE teacher SET enabled = false WHERE id = CAST(? AS uuid)", teacherB.toString());
        try { assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody(usernameB, password), true, null)); }
        finally { execute("UPDATE teacher SET enabled = true WHERE id = CAST(? AS uuid)", teacherB.toString()); }
        assertTrue(original.equals(state.cookie));
        String boundary = "x".repeat(72); String encoded = passwords.encodeSeed(boundary);
        assertTrue(encoded.startsWith("{bcrypt}$2a$12$") || encoded.startsWith("{bcrypt}$2b$12$"));
        assertTrue(passwords.matches(boundary, encoded)); assertFalse(passwords.matches(boundary + "x", encoded));
        assertThrows(IllegalArgumentException.class, () -> passwords.encodeSeed(boundary + "x"));
        assertFalse(passwords.matches("\uD800", passwords.encodeSeed("?")));
    }

    @Test void teachersHaveSeparateSessionsAndCsrfBinding() throws Exception {
        var a = loggedIn(); var b = fresh();
        assertEquals(200, b.send("POST", "/auth/login", loginBody(usernameB, password), true, null).statusCode()); b.refresh();
        assertEquals(teacherA.toString(), body(a.send("GET", "/auth/session", null, false, null)).get("teacherId"));
        assertEquals(teacherB.toString(), body(b.send("GET", "/auth/session", null, false, null)).get("teacherId"));
        String correct = b.csrf; b.csrf = a.csrf;
        assertCode(403, "CSRF_INVALID", b.send("POST", "/auth/logout", null, true, null)); b.csrf = correct;
        assertEquals(204, a.send("POST", "/auth/logout", null, true, null).statusCode());
        assertEquals(teacherB.toString(), body(b.send("GET", "/auth/session", null, false, null)).get("teacherId"));
    }

    @Test void idleExpiredCredentialBecomesAnonymousAndCannotCreateAuthenticatedState() throws Exception {
        var state = loggedIn(); String hash = hashCookie(state.cookie);
        execute("UPDATE browser_session SET created_at = now() - interval '1 hour', last_seen_at = now() - interval '31 minutes', expires_at = now() + interval '7 hours' WHERE credential_hash = ?", hash);
        assertCode(401, "AUTH_REQUIRED", state.send("GET", "/students", null, false, null));
        assertEquals("ANONYMOUS", body(state.send("GET", "/auth/session", null, false, null)).get("mode"));
        assertCode(403, "CSRF_INVALID", state.send("POST", "/auth/login", loginBody(usernameA, password), true, null));
        var absolute = loggedIn();
        execute("UPDATE browser_session SET created_at = now() - interval '9 hours', last_seen_at = now() - interval '1 minute', expires_at = now() - interval '1 hour' WHERE credential_hash = ?", hashCookie(absolute.cookie));
        assertEquals("ANONYMOUS", body(absolute.send("GET", "/auth/session", null, false, null)).get("mode"));
    }

    @Test void sessionLockRereadsRevocationInsteadOfUsingEarlyTeacherView() throws Exception {
        var state = loggedIn(); String hash = hashCookie(state.cookie);
        try (var connection = source.getConnection(); var pool = Executors.newSingleThreadExecutor()) {
            connection.setAutoCommit(false);
            try (var update = connection.prepareStatement("UPDATE browser_session SET revoked_at = now() WHERE credential_hash = ?")) {
                update.setString(1, hash); update.executeUpdate();
                var started = new CountDownLatch(1);
                var result = pool.submit(() -> new TransactionTemplate(manager).execute(tx -> {
                    started.countDown();
                    return assertThrows(BusinessException.class, () -> policy.require(hash, state.csrf, Set.of(SessionModeVO.TEACHER), true, false)).code();
                }));
                assertTrue(started.await(5, TimeUnit.SECONDS));
                assertThrows(TimeoutException.class, () -> result.get(150, TimeUnit.MILLISECONDS));
                connection.commit();
                assertEquals("AUTH_REQUIRED", result.get(5, TimeUnit.SECONDS));
            } finally { connection.rollback(); }
        }
    }

    @Test void failedReplacementInsertRollsBackOldSessionRevocation() throws Exception {
        var state = fresh(); String hash = hashCookie(state.cookie);
        String suffix = UUID.randomUUID().toString().replace("-", "");
        String function = "test_identity_failure_" + suffix, trigger = "test_identity_trigger_" + suffix;
        try (var connection = source.getConnection(); var sql = connection.createStatement()) {
            sql.execute("CREATE FUNCTION " + function + "() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Injected identity test failure'; END $$");
            try {
                sql.execute("CREATE TRIGGER " + trigger + " BEFORE INSERT ON browser_session FOR EACH ROW WHEN (NEW.teacher_id = '" + teacherA + "'::uuid) EXECUTE FUNCTION " + function + "()");
                assertCode(500, "INTERNAL_ERROR", state.send("POST", "/auth/login", loginBody(usernameA, password), true, null));
                assertEquals(1, count("SELECT count(*) FROM browser_session WHERE credential_hash = ? AND revoked_at IS NULL", hash));
            } finally {
                sql.execute("DROP TRIGGER IF EXISTS " + trigger + " ON browser_session");
                sql.execute("DROP FUNCTION " + function + "()");
            }
        }
    }

    @Test void tenFailuresProduceBoundedRateLimitWithRetryAfter() throws Exception {
        var state = fresh(); String unknown = "rate-" + UUID.randomUUID();
        for (int i = 0; i < 10; i++) assertCode(401, "INVALID_CREDENTIALS", state.send("POST", "/auth/login", loginBody(unknown, "wrong"), true, null));
        var limited = state.send("POST", "/auth/login", loginBody(unknown, "wrong"), true, null);
        assertCode(429, "RATE_LIMITED", limited);
        int retry = Integer.parseInt(limited.headers().firstValue("Retry-After").orElseThrow()); assertTrue(retry >= 1 && retry <= 300);
    }

    @Test void transactionAcquisitionFailureReturnsSafe503AndRecovers() throws Exception {
        var state = new State();
        // 受控边界故障注入，不停真实 PG，也不把此测试标为实际停库验证。
        doThrow(new CannotCreateTransactionException("Injected transaction acquisition failure")).when(manager).getTransaction(any());
        try {
            var failure = state.send("GET", "/auth/csrf", null, false, null);
            assertCode(503, "RETRYABLE_FAILURE", failure);
            assertEquals("1", failure.headers().firstValue("Retry-After").orElseThrow());
            assertEquals("Service is temporarily unavailable", body(failure).get("detail"));
        } finally {
            doCallRealMethod().when(manager).getTransaction(any());
        }
        assertEquals(200, state.send("GET", "/auth/csrf", null, false, null).statusCode());
    }

    @Test void concurrentLoginsExceedingPoolSizeAndParallelReadsDoNotStarvePool() throws Exception {
        var teacher = loggedIn();
        var loginStates = new ArrayList<State>();
        for (int i = 0; i < 6; i++) loginStates.add(fresh());
        try (var pool = Executors.newFixedThreadPool(10)) {
            var futures = new ArrayList<Future<Integer>>();
            for (int i = 0; i < 6; i++) {
                var st = loginStates.get(i);
                String user = (i % 2 == 0) ? usernameA : usernameB;
                futures.add(pool.submit(() -> st.send("POST", "/auth/login", loginBody(user, password), true, null).statusCode()));
            }
            for (int i = 0; i < 4; i++) {
                futures.add(pool.submit(() -> teacher.send("GET", "/students", null, false, null).statusCode()));
            }
            for (var future : futures) {
                assertEquals(200, future.get(20, TimeUnit.SECONDS));
            }
        }
    }

    @Test void parallelReadOnlyGetsDoNotAcquireSessionForUpdateAndSessionPollDoesNotExtendIdle() throws Exception {
        var teacher = loggedIn();
        String hash = hashCookie(teacher.cookie);
        // Hold FOR SHARE on browser_session in an independent connection:
        // Any FOR UPDATE or UPDATE last_seen_at on fresh read-only GETs would block and time out!
        try (var holder = source.getConnection(); var pool = Executors.newFixedThreadPool(6)) {
            holder.setAutoCommit(false);
            try (var lock = holder.prepareStatement("SELECT id FROM browser_session WHERE credential_hash = ? FOR SHARE")) {
                lock.setString(1, hash);
                try (var rs = lock.executeQuery()) { assertTrue(rs.next()); }
                var paths = List.of("/auth/session", "/auth/csrf", "/students", "/activities", "/students", "/auth/session");
                var futures = paths.stream().map(p -> pool.submit(() -> teacher.send("GET", p, null, false, null).statusCode())).toList();
                for (var future : futures) {
                    assertEquals(200, future.get(5, TimeUnit.SECONDS));
                }
            } finally {
                holder.rollback();
            }
        }
        // Passive GET /auth/session must not extend last_seen_at even when >1 minute stale
        execute("UPDATE browser_session SET created_at = CURRENT_TIMESTAMP(3) - INTERVAL '2 minutes', last_seen_at = CURRENT_TIMESTAMP(3) - INTERVAL '1 minute' WHERE credential_hash = ?", hash);
        String beforeSeen;
        try (var c = source.getConnection(); var s = c.prepareStatement("SELECT last_seen_at::text FROM browser_session WHERE credential_hash = ?")) {
            s.setString(1, hash);
            try (var r = s.executeQuery()) { assertTrue(r.next()); beforeSeen = r.getString(1); }
        }
        assertEquals(200, teacher.send("GET", "/auth/session", null, false, null).statusCode());
        try (var c = source.getConnection(); var s = c.prepareStatement("SELECT last_seen_at::text FROM browser_session WHERE credential_hash = ?")) {
            s.setString(1, hash);
            try (var r = s.executeQuery()) { assertTrue(r.next()); assertEquals(beforeSeen, r.getString(1)); }
        }
    }

    private State fresh() throws Exception { var state = new State(); state.refresh(); return state; }
    private State loggedIn() throws Exception {
        var state = fresh(); assertEquals(200, state.send("POST", "/auth/login", loginBody(usernameA, password), true, null).statusCode()); state.refresh(); return state;
    }
    private String loginBody(String username, String password) { return json.writeValueAsString(Map.of("username", username, "password", password)); }
    @SuppressWarnings("unchecked") private Map<String, Object> body(HttpResponse<String> response) { return json.readValue(response.body(), Map.class); }
    private void assertCode(int status, String code, HttpResponse<String> response) {
        assertEquals(status, response.statusCode()); assertEquals(code, body(response).get("code"));
        assertTrue(response.headers().firstValue("Content-Type").orElse("").startsWith("application/problem+json"));
    }
    private void assertCookie(HttpResponse<String> response) {
        String header = response.headers().firstValue("Set-Cookie").orElseThrow();
        assertTrue(header.startsWith("__Host-ppdk-session=")); assertTrue(header.contains("Secure"));
        assertTrue(header.contains("HttpOnly")); assertTrue(header.contains("SameSite=Lax"));
        assertTrue(header.contains("Path=/")); assertFalse(header.contains("Domain="));
    }
    private String hashCookie(String cookie) { return credentials.hash(cookie.substring(cookie.indexOf('=') + 1)); }
    private int count(String query, String value) throws Exception {
        try (var c = source.getConnection(); var s = c.prepareStatement(query)) { s.setString(1, value); try (var r = s.executeQuery()) { r.next(); return r.getInt(1); } }
    }
    private void execute(String query, String value) throws Exception {
        try (var c = source.getConnection(); var s = c.prepareStatement(query)) { s.setString(1, value); s.executeUpdate(); }
    }
    private class State {
        String cookie, csrf;
        void refresh() throws Exception { var r = send("GET", "/auth/csrf", null, false, null); assertEquals(200, r.statusCode()); csrf = (String) body(r).get("token"); assertCookieIfPresent(r); }
        void assertCookieIfPresent(HttpResponse<String> response) { if (response.headers().firstValue("Set-Cookie").isPresent()) assertCookie(response); }
        HttpResponse<String> send(String method, String path, String body, boolean includeCsrf, String origin) throws Exception {
            var request = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(20));
            if (cookie != null && !cookie.endsWith("=")) request.header("Cookie", cookie);
            if (includeCsrf && csrf != null) request.header("X-CSRF-TOKEN", csrf);
            if (origin != null) request.header("Origin", origin);
            if (body != null) request.header("Content-Type", "application/json");
            request.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
            var result = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
            result.headers().firstValue("Set-Cookie").ifPresent(value -> cookie = value.split(";", 2)[0]);
            return result;
        }
    }
}
