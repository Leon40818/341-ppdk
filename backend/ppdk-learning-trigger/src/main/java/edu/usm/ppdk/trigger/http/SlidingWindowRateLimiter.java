package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Objects;

/**
 * Thread-safe bounded in-memory sliding-window burst rate limiter for single-process HTTP endpoints.
 */
public final class SlidingWindowRateLimiter {
    private final int maxRequests;
    private final Duration window;
    private final int maxKeys;
    private final Clock clock;
    private final LinkedHashMap<String, Deque<Instant>> buckets = new LinkedHashMap<>(16, 0.75f, true);

    public SlidingWindowRateLimiter(int maxRequests, Duration window, int maxKeys, Clock clock) {
        if (maxRequests < 1) {
            throw new IllegalArgumentException("maxRequests must be positive");
        }
        if (window == null || window.isZero() || window.isNegative()) {
            throw new IllegalArgumentException("window must be positive");
        }
        if (maxKeys < 1) {
            throw new IllegalArgumentException("maxKeys must be positive");
        }
        this.maxRequests = maxRequests;
        this.window = window;
        this.maxKeys = maxKeys;
        this.clock = Objects.requireNonNull(clock, "clock is required");
    }

    public int maxRequests() {
        return maxRequests;
    }

    public Duration window() {
        return window;
    }

    public void acquire(String key) {
        acquire(key, clock.instant());
    }

    public synchronized void acquire(String key, Instant now) {
        checkOnly(key, now);
        recordEvent(key, now);
    }

    public void checkOnly(String key) {
        checkOnly(key, clock.instant());
    }

    public synchronized void checkOnly(String key, Instant now) {
        Objects.requireNonNull(key, "key is required");
        Objects.requireNonNull(now, "now is required");
        Instant cutoff = now.minus(window);
        Deque<Instant> timestamps = buckets.get(key);
        if (timestamps != null) {
            evictExpired(timestamps, cutoff);
            if (timestamps.size() >= maxRequests) {
                Instant retryAt = timestamps.peekFirst().plus(window);
                long seconds = ceilSeconds(Duration.between(now, retryAt));
                throw new BusinessException("RATE_LIMITED", "Too many requests; retry later", Duration.ofSeconds(seconds));
            }
        }
    }

    public void recordEvent(String key) {
        recordEvent(key, clock.instant());
    }

    public synchronized void recordEvent(String key, Instant now) {
        Objects.requireNonNull(key, "key is required");
        Objects.requireNonNull(now, "now is required");
        Instant cutoff = now.minus(window);
        Deque<Instant> timestamps = buckets.get(key);
        if (timestamps != null) {
            evictExpired(timestamps, cutoff);
        } else {
            if (buckets.size() >= maxKeys) {
                purgeExpiredBuckets(cutoff);
            }
            while (buckets.size() >= maxKeys) {
                String lru = buckets.keySet().iterator().next();
                buckets.remove(lru);
            }
            timestamps = new ArrayDeque<>();
            buckets.put(key, timestamps);
        }
        timestamps.addLast(now);
    }

    private static void evictExpired(Deque<Instant> timestamps, Instant cutoff) {
        while (!timestamps.isEmpty() && !timestamps.peekFirst().isAfter(cutoff)) {
            timestamps.pollFirst();
        }
    }

    private void purgeExpiredBuckets(Instant cutoff) {
        var iterator = buckets.entrySet().iterator();
        while (iterator.hasNext()) {
            var entry = iterator.next();
            evictExpired(entry.getValue(), cutoff);
            if (entry.getValue().isEmpty()) {
                iterator.remove();
            }
        }
    }

    private static long ceilSeconds(Duration remaining) {
        if (remaining.isZero() || remaining.isNegative()) {
            return 1L;
        }
        long seconds = remaining.toSeconds();
        return remaining.toNanosPart() > 0 ? seconds + 1L : Math.max(1L, seconds);
    }
}
