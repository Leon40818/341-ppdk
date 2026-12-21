package edu.usm.ppdk.infrastructure.adapter.port;

import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;

public final class PasswordPort implements IPasswordPort {
    private static final String SHA256_PREFIX = "{sha256}";
    private final DelegatingPasswordEncoder encoder = new DelegatingPasswordEncoder("bcrypt", Map.of("bcrypt", new BCryptPasswordEncoder(12)));
    private final String dummy = encoder.encode("dummy-verification-only-not-a-login");

    public String encodeSeed(String password) {
        if (!validLength(password)) throw new IllegalArgumentException("Seed password must contain 1 to 72 UTF-8 bytes");
        return encoder.encode(password);
    }

    public boolean matches(String password, String encodedHash) {
        boolean usable = validLength(password) && encodedHash != null && encodedHash.matches("\\{bcrypt}\\$2[aby]\\$12\\$.{53}");
        boolean matched = encoder.matches(usable ? password : "dummy-verification-only-not-a-login", usable ? encodedHash : dummy);
        return usable && matched;
    }

    public boolean matchesSecret(String rawSecret, String encodedHash) {
        if (encodedHash != null && encodedHash.matches("\\{sha256}[0-9a-f]{64}")) {
            boolean usable = rawSecret != null && !rawSecret.isEmpty() && StandardCharsets.UTF_8.newEncoder().canEncode(rawSecret);
            byte[] candidate = sha256((usable ? rawSecret : "dummy-verification-only-not-a-secret").getBytes(StandardCharsets.UTF_8));
            byte[] expected = HexFormat.of().parseHex(encodedHash.substring(SHA256_PREFIX.length()));
            return usable && MessageDigest.isEqual(candidate, expected);
        }
        return matches(rawSecret, encodedHash);
    }

    private static byte[] sha256(byte[] value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private boolean validLength(String password) {
        if (password == null || !StandardCharsets.UTF_8.newEncoder().canEncode(password)) return false;
        int bytes = password.getBytes(StandardCharsets.UTF_8).length;
        return bytes >= 1 && bytes <= 72;
    }
}
