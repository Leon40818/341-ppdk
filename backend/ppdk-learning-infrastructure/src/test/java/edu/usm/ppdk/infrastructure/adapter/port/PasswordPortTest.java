package edu.usm.ppdk.infrastructure.adapter.port;

import org.junit.jupiter.api.Test;
import java.nio.charset.StandardCharsets;
import static org.junit.jupiter.api.Assertions.*;

class PasswordPortTest {
    @Test void matchesSecretSupportsBcryptSha256AndConstantTimeAbsentFallback() {
        var port = new PasswordPort();
        String bcrypt = port.encodeSeed("secret-key-2026");
        assertTrue(port.matchesSecret("secret-key-2026", bcrypt));
        assertFalse(port.matchesSecret("wrong-key", bcrypt));
        String sha256 = "{sha256}" + ActivityDefinitionCodec.sha256("rotated-live-secret".getBytes(StandardCharsets.UTF_8));
        assertTrue(port.matchesSecret("rotated-live-secret", sha256));
        assertFalse(port.matchesSecret("secret-key-2026", sha256));
        assertFalse(port.matchesSecret("secret-key-2026", null));
        assertFalse(port.matchesSecret("secret-key-2026", "{md5}invalid"));
    }
}
