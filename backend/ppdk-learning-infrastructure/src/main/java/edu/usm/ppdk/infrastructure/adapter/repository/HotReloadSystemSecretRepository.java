package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.domain.identity.service.ITeacherRegistrationService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Wraps the database {@link ISystemSecretRepository} with zero-restart hot-reload from an external
 * registration-key file or {@code .env} file (e.g. {@code PPDK_REGISTRATION_KEY_FILE} / {@code PPDK_ENV_FILE}).
 *
 * <p>When a configured external file is edited on disk, the next secret lookup synchronizes the updated
 * {@code {sha256}} (or pre-encoded {@code {bcrypt}}/{@code {sha256}}) hash into {@code system_secret}
 * immediately without restarting the JVM. When the external file is unchanged or absent, lookups delegate
 * directly to PostgreSQL so live SQL secret rotation remains fully supported. Never logs secret material.
 */
public final class HotReloadSystemSecretRepository implements ISystemSecretRepository {
    private static final Logger LOG = LoggerFactory.getLogger(HotReloadSystemSecretRepository.class);
    private static final String ENV_KEY_NAME = "PPDK_REGISTRATION_KEY";
    private static final long MAX_CONFIG_FILE_BYTES = 65_536L;
    private static final Pattern ENV_ASSIGNMENT = Pattern.compile("^[ \\t]*(?:export[ \\t]+)?([A-Z][A-Z0-9_]*)[ \\t]*=(.*)$");
    private static final Pattern SHA256_ENCODED = Pattern.compile("\\{sha256}[0-9a-f]{64}");
    private static final Pattern BCRYPT_ENCODED = Pattern.compile("\\{bcrypt}\\$2[aby]\\$12\\$.{53}");

    private final ISystemSecretRepository delegate;
    private final Clock clock;
    private final List<Path> candidateSources;
    private volatile String lastSyncedValueDigest;

    public HotReloadSystemSecretRepository(ISystemSecretRepository delegate, Clock clock, List<Path> candidateSources) {
        this.delegate = Objects.requireNonNull(delegate);
        this.clock = Objects.requireNonNull(clock);
        this.candidateSources = List.copyOf(Objects.requireNonNull(candidateSources));
    }

    @Override
    public Optional<String> findSecretHash(String name) {
        if (ITeacherRegistrationService.TEACHER_REGISTRATION_KEY.equals(name) && !candidateSources.isEmpty()) {
            Optional<String> reloaded = syncExternalSecretIfPresent();
            if (reloaded.isPresent()) {
                return reloaded;
            }
        }
        return delegate.findSecretHash(name);
    }

    @Override
    public boolean insertIfAbsent(String name, String secretHash, Instant updatedAt) {
        return delegate.insertIfAbsent(name, secretHash, updatedAt);
    }

    @Override
    public void upsert(String name, String secretHash, Instant updatedAt) {
        delegate.upsert(name, secretHash, updatedAt);
    }

    /** Synchronizes the external key file/.env into {@code system_secret} whenever its effective value changes. */
    public synchronized Optional<String> syncExternalSecretIfPresent() {
        String raw = readConfiguredSecret(candidateSources);
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        String digest = sha256Hex(raw.getBytes(StandardCharsets.UTF_8));
        if (digest.equals(lastSyncedValueDigest)) {
            return Optional.empty();
        }
        String encoded = encodeSecret(raw);
        delegate.upsert(
                ITeacherRegistrationService.TEACHER_REGISTRATION_KEY,
                encoded,
                clock.instant().truncatedTo(ChronoUnit.MILLIS));
        lastSyncedValueDigest = digest;
        LOG.info("Hot-reloaded TEACHER_REGISTRATION_KEY from external configuration file");
        return Optional.of(encoded);
    }

    static String readConfiguredSecret(List<Path> sources) {
        for (Path path : sources) {
            if (path == null || !Files.isRegularFile(path)) {
                continue;
            }
            String value = parseSecretFile(path);
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }

    static String parseSecretFile(Path path) {
        try {
            if (Files.size(path) > MAX_CONFIG_FILE_BYTES) {
                LOG.warn("Ignoring oversized registration secret config file (>64 KiB)");
                return null;
            }
            String content = Files.readString(path, StandardCharsets.UTF_8);
            if (content.startsWith("\uFEFF")) {
                content = content.substring(1);
            }
            String fileName = path.getFileName() == null ? "" : path.getFileName().toString();
            boolean looksLikeEnv = fileName.startsWith(".env") || fileName.endsWith(".env");
            String firstPlainLine = null;
            boolean sawEnvAssignment = false;

            for (String rawLine : content.split("\\R")) {
                String line = rawLine.trim();
                if (line.isEmpty() || line.startsWith("#")) {
                    continue;
                }
                Matcher matcher = ENV_ASSIGNMENT.matcher(line);
                if (matcher.matches()) {
                    sawEnvAssignment = true;
                    if (ENV_KEY_NAME.equals(matcher.group(1))) {
                        String parsed = unquoteEnvValue(matcher.group(2));
                        return isValidSecretValue(parsed) ? parsed : null;
                    }
                    continue;
                }
                if (firstPlainLine == null) {
                    firstPlainLine = line;
                }
            }
            if (looksLikeEnv || sawEnvAssignment) {
                return null;
            }
            return isValidSecretValue(firstPlainLine) ? firstPlainLine : null;
        } catch (IOException error) {
            LOG.warn("Unable to read external registration secret file; retaining database value");
            return null;
        }
    }

    private static String unquoteEnvValue(String raw) {
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return "";
        }
        char first = trimmed.charAt(0);
        if ((first == '"' || first == '\'') && trimmed.length() >= 2 && trimmed.charAt(trimmed.length() - 1) == first) {
            return trimmed.substring(1, trimmed.length() - 1);
        }
        int commentIdx = trimmed.indexOf(" #");
        if (commentIdx < 0) {
            commentIdx = trimmed.indexOf("\t#");
        }
        if (commentIdx >= 0) {
            trimmed = trimmed.substring(0, commentIdx).trim();
        }
        return trimmed;
    }

    private static boolean isValidSecretValue(String value) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0) {
            return false;
        }
        int codePoints = value.codePointCount(0, value.length());
        return codePoints >= 1 && codePoints <= 256;
    }

    static String encodeSecret(String raw) {
        if (SHA256_ENCODED.matcher(raw).matches() || BCRYPT_ENCODED.matcher(raw).matches()) {
            return raw;
        }
        return "{sha256}" + sha256Hex(raw.getBytes(StandardCharsets.UTF_8));
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 unavailable", impossible);
        }
    }
}
