package edu.usm.ppdk.test.unit;

import edu.usm.ppdk.trigger.http.SlidingWindowRateLimiter;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import static org.junit.jupiter.api.Assertions.*;

class SlidingWindowRateLimiterTest {
    private final Instant base = Instant.parse("2026-12-01T12:00:00Z");
    private final Clock clock = Clock.fixed(base, ZoneOffset.UTC);

    @Test void allowsFiftyConsecutiveOfflineFlushBurstAndDefaultOneHundredTwenty() {
        var limiter = new SlidingWindowRateLimiter(120, Duration.ofSeconds(60), 1000, clock);
        for (int i = 0; i < 50; i++) {
            assertDoesNotThrow(() -> limiter.acquire("KIOSK:dev-1\u0000127.0.0.1", base));
        }
        for (int i = 50; i < 120; i++) {
            assertDoesNotThrow(() -> limiter.acquire("KIOSK:dev-1\u0000127.0.0.1", base));
        }
        var limited = assertThrows(BusinessException.class,
                () -> limiter.acquire("KIOSK:dev-1\u0000127.0.0.1", base.plusSeconds(10)));
        assertEquals("RATE_LIMITED", limited.code());
        assertEquals(Duration.ofSeconds(50), limited.retryDelay());
        // Different principal is unaffected
        assertDoesNotThrow(() -> limiter.acquire("KIOSK:dev-2\u0000127.0.0.1", base.plusSeconds(10)));
    }

    @Test void roundsRetryAfterUpToIntegerSecondsAndRecoversAfterWindowExpires() {
        var limiter = new SlidingWindowRateLimiter(50, Duration.ofSeconds(60), 100, clock);
        for (int i = 0; i < 50; i++) {
            limiter.acquire("key", base);
        }
        var limited = assertThrows(BusinessException.class,
                () -> limiter.acquire("key", base.plusMillis(59_200)));
        assertEquals("RATE_LIMITED", limited.code());
        assertEquals(Duration.ofSeconds(1), limited.retryDelay());
        assertDoesNotThrow(() -> limiter.acquire("key", base.plusSeconds(60)));
    }

    @Test void evictsExpiredAndLruBucketsUnderBoundedCapacity() {
        var limiter = new SlidingWindowRateLimiter(2, Duration.ofSeconds(60), 2, clock);
        limiter.acquire("k1", base);
        limiter.acquire("k2", base);
        limiter.acquire("k1", base.plusSeconds(1)); // k1 now most recently used, k2 is LRU
        limiter.acquire("k3", base.plusSeconds(2)); // evicts k2
        // k1 still has 2 requests -> limited
        assertEquals("RATE_LIMITED", assertThrows(BusinessException.class,
                () -> limiter.acquire("k1", base.plusSeconds(3))).code());
        // k2 was evicted -> starts fresh
        assertDoesNotThrow(() -> limiter.acquire("k2", base.plusSeconds(3)));
    }

    @Test void failureOnlyCheckAndRecordAllowsValidPairingsWhileLimitingFailedAttempts() {
        var failureLimiter = new SlidingWindowRateLimiter(10, Duration.ofMinutes(5), 100, clock);
        // 15 valid pairing checks from the same classroom NAT IP never record failures
        for (int i = 0; i < 15; i++) {
            Instant stamp = base.plusSeconds(i);
            assertDoesNotThrow(() -> failureLimiter.checkOnly("PAIR_FAIL_IP:10.0.0.1", stamp));
        }
        // 10 failed pairing attempts record events and trigger 429 on the 11th check
        for (int i = 0; i < 10; i++) {
            Instant stamp = base.plusSeconds(20 + i);
            assertDoesNotThrow(() -> failureLimiter.checkOnly("PAIR_FAIL_IP:10.0.0.1", stamp));
            failureLimiter.recordEvent("PAIR_FAIL_IP:10.0.0.1", stamp);
        }
        var limited = assertThrows(BusinessException.class,
                () -> failureLimiter.checkOnly("PAIR_FAIL_IP:10.0.0.1", base.plusSeconds(35)));
        assertEquals("RATE_LIMITED", limited.code());
        assertTrue(limited.retryDelay().toSeconds() >= 285);
    }
}
