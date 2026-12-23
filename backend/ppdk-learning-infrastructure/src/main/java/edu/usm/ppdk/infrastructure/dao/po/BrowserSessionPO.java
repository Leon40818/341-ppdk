package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record BrowserSessionPO(String id, String credentialHash, String mode, String teacherId,
                               String kioskDeviceId, String csrfSecret, Instant createdAt,
                               Instant lastSeenAt, Instant expiresAt, Instant revokedAt) {
    @Override public String toString() { return "BrowserSessionPO[id=" + id + ", mode=" + mode + "]"; }
}
