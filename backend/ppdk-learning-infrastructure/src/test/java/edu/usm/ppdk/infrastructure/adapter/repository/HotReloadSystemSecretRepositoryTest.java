package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.domain.identity.service.ITeacherRegistrationService;
import edu.usm.ppdk.infrastructure.adapter.port.PasswordPort;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

class HotReloadSystemSecretRepositoryTest {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-08T08:00:00Z"), ZoneOffset.UTC);

    @Test
    void hotReloadsDotEnvChangesImmediatelyWithoutRestartAndPreservesSqlRotation(@TempDir Path dir) throws Exception {
        Path envFile = dir.resolve(".env");
        Files.writeString(envFile, """
                # Local runtime secrets
                PPDK_DEMO_PASSWORD_A=synthetic-placeholder-a
                PPDK_REGISTRATION_KEY="alpha-key-v1"
                """, StandardCharsets.UTF_8);

        var db = new InMemorySecretRepository();
        var repo = new HotReloadSystemSecretRepository(db, FIXED_CLOCK, List.of(envFile));
        var passwords = new PasswordPort();

        String h1 = repo.findSecretHash(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY).orElseThrow();
        assertTrue(passwords.matchesSecret("alpha-key-v1", h1));
        assertFalse(passwords.matchesSecret("beta-key-v2", h1));
        assertEquals(1, db.upsertCount);

        // Unchanged file delegates directly to DB, so live SQL rotation works while file is untouched
        String sqlHash = HotReloadSystemSecretRepository.encodeSecret("sql-rotated-key");
        db.store.put(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY, sqlHash);
        String fromSql = repo.findSecretHash(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY).orElseThrow();
        assertTrue(passwords.matchesSecret("sql-rotated-key", fromSql));
        assertEquals(1, db.upsertCount);

        // Editing .env immediately overrides with hot-reloaded key on next lookup
        Files.writeString(envFile, """
                PPDK_DEMO_PASSWORD_A=synthetic-placeholder-a
                PPDK_REGISTRATION_KEY=beta-key-v2 # rotated inline
                """, StandardCharsets.UTF_8);
        String h2 = repo.findSecretHash(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY).orElseThrow();
        assertTrue(passwords.matchesSecret("beta-key-v2", h2));
        assertFalse(passwords.matchesSecret("alpha-key-v1", h2));
        assertFalse(passwords.matchesSecret("sql-rotated-key", h2));
        assertEquals(2, db.upsertCount);
    }

    @Test
    void dedicatedKeyFileTakesPrecedenceAndIgnoresBlankEnvFallback(@TempDir Path dir) throws Exception {
        Path keyFile = dir.resolve("registration.key");
        Path envFile = dir.resolve(".env");
        Files.writeString(envFile, "PPDK_REGISTRATION_KEY=from-env\n", StandardCharsets.UTF_8);
        Files.writeString(keyFile, "# dedicated key\nfrom-key-file\n", StandardCharsets.UTF_8);

        var db = new InMemorySecretRepository();
        var repo = new HotReloadSystemSecretRepository(db, FIXED_CLOCK, List.of(keyFile, envFile));
        var passwords = new PasswordPort();

        String hash = repo.findSecretHash(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY).orElseThrow();
        assertTrue(passwords.matchesSecret("from-key-file", hash));

        // Blank key file falls back cleanly to .env
        Files.writeString(keyFile, "   \n", StandardCharsets.UTF_8);
        String fallback = repo.findSecretHash(ITeacherRegistrationService.TEACHER_REGISTRATION_KEY).orElseThrow();
        assertTrue(passwords.matchesSecret("from-env", fallback));
    }

    private static final class InMemorySecretRepository implements ISystemSecretRepository {
        final Map<String, String> store = new HashMap<>();
        int upsertCount = 0;

        @Override
        public Optional<String> findSecretHash(String name) {
            return Optional.ofNullable(store.get(name));
        }

        @Override
        public boolean insertIfAbsent(String name, String secretHash, Instant updatedAt) {
            return store.putIfAbsent(name, secretHash) == null;
        }

        @Override
        public void upsert(String name, String secretHash, Instant updatedAt) {
            store.put(name, secretHash);
            upsertCount++;
        }
    }
}
