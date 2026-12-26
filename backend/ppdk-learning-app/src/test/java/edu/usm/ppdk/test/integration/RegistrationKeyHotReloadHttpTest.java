package edu.usm.ppdk.test.integration;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.json.JsonMapper;

import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import javax.sql.DataSource;
import java.io.IOException;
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

/** Verifies zero-restart hot-reload of PPDK_REGISTRATION_KEY from an external .env file against real PostgreSQL 18. */
@EnabledIfEnvironmentVariable(named = "SERVICE_DB_IT", matches = "true")
@ActiveProfiles({"test", "db"})
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}",
        "server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}",
        "server.ssl.key-store-type=PKCS12",
        "ppdk.rate-limit.register.max-requests=20",
        "ppdk.rate-limit.register.window-seconds=60"
})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RegistrationKeyHotReloadHttpTest {
    private static final String TEST_PROFILE_DEFAULT_KEY = "ppdk-test-registration-key-2026";
    private static Path tempEnvFile;

    @DynamicPropertySource
    static void configureEnvFile(DynamicPropertyRegistry registry) throws IOException {
        tempEnvFile = Files.createTempFile("ppdk-hot-reload-", ".env");
        Files.writeString(tempEnvFile, "PPDK_REGISTRATION_KEY=" + TEST_PROFILE_DEFAULT_KEY + "\n", StandardCharsets.UTF_8);
        registry.add("ppdk.security.env-file", () -> tempEnvFile.toAbsolutePath().toString());
    }

    @LocalServerPort int port;
    @Autowired DataSource database;
    final JsonMapper json = JsonMapper.builder().build();
    HttpClient client;
    String base;
    String savedSecretHash;

    @BeforeAll void setup() throws Exception {
        savedSecretHash = querySecretHash();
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

    @AfterAll void cleanup() throws Exception {
        if (savedSecretHash != null) {
            try (var c = database.getConnection();
                 var s = c.prepareStatement("INSERT INTO system_secret(name,secret_hash,updated_at) VALUES('TEACHER_REGISTRATION_KEY',?,CURRENT_TIMESTAMP(3)) ON CONFLICT(name) DO UPDATE SET secret_hash=EXCLUDED.secret_hash, updated_at=EXCLUDED.updated_at")) {
                s.setString(1, savedSecretHash);
                s.executeUpdate();
            }
        }
        if (tempEnvFile != null) Files.deleteIfExists(tempEnvFile);
        if (client != null) client.close();
    }

    @Test void editingEnvFileHotReloadsRegistrationKeyWithoutJvmRestart() throws Exception {
        // 1. Register succeeds with initial .env key
        var s1 = fresh();
        String u1 = "hot-v1-" + UUID.randomUUID();
        var ok1 = s1.register(TEST_PROFILE_DEFAULT_KEY, u1, "synthetic-test-pass-2026", "Hot Key Teacher 1");
        assertEquals(201, ok1.statusCode(), ok1.body());

        // 2. Edit external .env file while Spring Boot stays running
        String rotated = "hot-key-rotated-" + UUID.randomUUID();
        Files.writeString(tempEnvFile, "# Updated key\nPPDK_REGISTRATION_KEY=\"" + rotated + "\"\n", StandardCharsets.UTF_8);

        // 3. Old key immediately fails 403 without restart
        var s2 = fresh();
        String u2 = "hot-v2-" + UUID.randomUUID();
        var rejected = s2.register(TEST_PROFILE_DEFAULT_KEY, u2, "synthetic-test-pass-2026", "Hot Key Teacher 2");
        assertEquals(403, rejected.statusCode(), rejected.body());
        assertEquals("INVALID_REGISTRATION_SECRET", json.readValue(rejected.body(), Map.class).get("code"));

        // 4. New key immediately succeeds 201 without restart
        var ok2 = s2.register(rotated, u2, "synthetic-test-pass-2026", "Hot Key Teacher 2");
        assertEquals(201, ok2.statusCode(), ok2.body());
    }

    private String querySecretHash() throws Exception {
        try (var c = database.getConnection();
             var s = c.prepareStatement("SELECT secret_hash FROM system_secret WHERE name='TEACHER_REGISTRATION_KEY'");
             var r = s.executeQuery()) {
            return r.next() ? r.getString(1) : null;
        }
    }

    private Session fresh() throws Exception {
        var session = new Session();
        var csrf = session.send("GET", "/auth/csrf", null, false);
        assertEquals(200, csrf.statusCode());
        session.csrf = (String) json.readValue(csrf.body(), Map.class).get("token");
        return session;
    }

    final class Session {
        String cookie;
        String csrf;

        HttpResponse<String> register(String key, String username, String password, String displayName) throws Exception {
            String body = json.writeValueAsString(Map.of(
                    "registrationKey", key,
                    "username", username,
                    "password", password,
                    "displayName", displayName));
            return send("POST", "/auth/register", body, true);
        }

        HttpResponse<String> send(String method, String path, String body, boolean withCsrf) throws Exception {
            var b = HttpRequest.newBuilder(URI.create(base + path)).timeout(Duration.ofSeconds(10));
            if (cookie != null) b.header("Cookie", cookie);
            if (withCsrf && csrf != null) b.header("X-CSRF-TOKEN", csrf);
            if (body != null) b.header("Content-Type", "application/json");
            b.method(method, body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(body));
            var r = client.send(b.build(), HttpResponse.BodyHandlers.ofString());
            r.headers().allValues("Set-Cookie").forEach(v -> {
                String pair = v.split(";", 2)[0];
                if (pair.startsWith("__Host-ppdk-session=")) {
                    cookie = pair.endsWith("=") ? null : pair;
                }
            });
            return r;
        }
    }
}
