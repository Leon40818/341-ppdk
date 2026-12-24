package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.ClassroomEventDTO;
import edu.usm.ppdk.api.dto.StreamSubscriptionDTO;
import edu.usm.ppdk.cases.classroom.IClassroomStreamCase;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Trigger-layer owner of Spring WebMVC SseEmitter instances (ADR-0003 D3/D4, A2-1, A2-5, A2-7).
 * Indexes emitters by sessionId + effectiveExpiry, caps per-teacher (5) and per-device (2) connections,
 * performs all emitter.send() calls outside locks, emits 15s keepalives, and closes cleanly on shutdown.
 */
@Component
@Profile("db")
public class ClassroomSseRegistry implements IClassroomStreamCase.Listener {
    private static final int MAX_EMITTERS_PER_TEACHER = 5;
    private static final int MAX_EMITTERS_PER_DEVICE = 2;

    private final IClassroomStreamCase streamCase;
    private final Clock clock;
    private final long emitterTimeoutMs;
    private final Map<UUID, RegisteredEmitter> emitters = new ConcurrentHashMap<>();
    private final AtomicLong registrationSequence = new AtomicLong();
    private final Object registrationMonitor = new Object();
    private volatile AutoCloseable subscription;

    public ClassroomSseRegistry(IClassroomStreamCase streamCase,
                                Clock clock,
                                @Value("${ppdk.classroom.sse-timeout-ms:0}") long emitterTimeoutMs) {
        this.streamCase = streamCase;
        this.clock = clock;
        this.emitterTimeoutMs = emitterTimeoutMs;
    }

    @PostConstruct
    public void start() {
        this.subscription = streamCase.subscribe(this);
    }

    @EventListener(ContextClosedEvent.class)
    public void onContextClosed() {
        shutdown();
    }

    @PreDestroy
    public void shutdown() {
        AutoCloseable sub = this.subscription;
        this.subscription = null;
        if (sub != null) {
            try {
                sub.close();
            } catch (Exception ignored) { }
        }
        List<RegisteredEmitter> snapshot = new ArrayList<>(emitters.values());
        emitters.clear();
        for (var entry : snapshot) {
            completeQuietly(entry.emitter());
        }
    }

    public SseEmitter registerTeacher(StreamSubscriptionDTO auth) {
        return register(auth, true);
    }

    public SseEmitter registerKiosk(StreamSubscriptionDTO auth) {
        return register(auth, false);
    }

    public int activeEmitterCount() {
        return emitters.size();
    }

    private SseEmitter register(StreamSubscriptionDTO auth, boolean teacherStream) {
        UUID emitterId = UUID.randomUUID();
        SseEmitter emitter = new SseEmitter(emitterTimeoutMs);
        Instant now = now();
        var entry = new RegisteredEmitter(
                emitterId,
                registrationSequence.incrementAndGet(),
                emitter,
                auth.sessionId(),
                auth.effectiveExpiry(),
                teacherStream ? auth.teacherId() : null,
                teacherStream ? null : auth.classroomDeviceId(),
                now);

        emitter.onCompletion(() -> emitters.remove(emitterId));
        emitter.onTimeout(() -> {
            emitters.remove(emitterId);
            completeQuietly(emitter);
        });
        emitter.onError(err -> {
            emitters.remove(emitterId);
            completeQuietly(emitter);
        });

        List<RegisteredEmitter> evicted = new ArrayList<>();
        synchronized (registrationMonitor) {
            List<RegisteredEmitter> matching = emitters.values().stream()
                    .filter(e -> teacherStream
                            ? auth.teacherId().equals(e.teacherId())
                            : auth.classroomDeviceId().equals(e.classroomDeviceId()))
                    .sorted(Comparator.comparingLong(RegisteredEmitter::sequence))
                    .toList();
            int cap = teacherStream ? MAX_EMITTERS_PER_TEACHER : MAX_EMITTERS_PER_DEVICE;
            int overflow = (matching.size() + 1) - cap;
            for (int i = 0; i < overflow; i++) {
                RegisteredEmitter oldest = matching.get(i);
                if (emitters.remove(oldest.id()) != null) {
                    evicted.add(oldest);
                }
            }
            emitters.put(emitterId, entry);
        }

        // Complete evicted overflow emitters and send initial connected frame strictly outside locks
        for (var old : evicted) {
            completeQuietly(old.emitter());
        }
        var connected = new ClassroomEventDTO(
                "connected",
                now,
                auth.classroomDeviceId(),
                null,
                null,
                null,
                null,
                null);
        sendFrame(entry, connected);
        return emitter;
    }

    @Scheduled(fixedDelayString = "${ppdk.classroom.sse-keepalive-ms:15000}")
    public void sendKeepalivesAndEvictExpired() {
        Instant now = now();
        List<RegisteredEmitter> snapshot = new ArrayList<>(emitters.values());
        for (var entry : snapshot) {
            if (!entry.effectiveExpiry().isAfter(now)) {
                if (emitters.remove(entry.id()) != null) {
                    completeQuietly(entry.emitter());
                }
                continue;
            }
            try {
                entry.emitter().send(SseEmitter.event().comment("keepalive"));
            } catch (IOException | RuntimeException dead) {
                emitters.remove(entry.id());
                completeQuietly(entry.emitter());
            }
        }
    }

    @Override
    public void onTeacherEvent(UUID teacherId, ClassroomEventDTO event) {
        Instant now = now();
        List<RegisteredEmitter> targets = emitters.values().stream()
                .filter(e -> teacherId.equals(e.teacherId()))
                .toList();
        for (var entry : targets) {
            if (!entry.effectiveExpiry().isAfter(now)) {
                emitters.remove(entry.id());
                completeQuietly(entry.emitter());
            } else {
                sendFrame(entry, event);
            }
        }
    }

    @Override
    public void onKioskEvent(UUID classroomDeviceId, ClassroomEventDTO event) {
        Instant now = now();
        List<RegisteredEmitter> targets = emitters.values().stream()
                .filter(e -> classroomDeviceId.equals(e.classroomDeviceId()))
                .toList();
        for (var entry : targets) {
            if (!entry.effectiveExpiry().isAfter(now)) {
                emitters.remove(entry.id());
                completeQuietly(entry.emitter());
            } else {
                sendFrame(entry, event);
            }
        }
    }

    @Override
    public void onEvictSession(UUID sessionId) {
        List<RegisteredEmitter> matching = emitters.values().stream()
                .filter(e -> sessionId.equals(e.sessionId()))
                .toList();
        for (var entry : matching) {
            if (emitters.remove(entry.id()) != null) {
                completeQuietly(entry.emitter());
            }
        }
    }

    @Override
    public void onEvictDevice(UUID classroomDeviceId) {
        Instant now = now();
        var farewell = new ClassroomEventDTO("device_unpaired", now, classroomDeviceId, null, null, null, null, null);
        List<RegisteredEmitter> matching = emitters.values().stream()
                .filter(e -> classroomDeviceId.equals(e.classroomDeviceId()))
                .toList();
        for (var entry : matching) {
            if (emitters.remove(entry.id()) != null) {
                try {
                    entry.emitter().send(SseEmitter.event()
                            .name("device_unpaired")
                            .data(farewell, MediaType.APPLICATION_JSON));
                } catch (IOException | RuntimeException ignored) { }
                completeQuietly(entry.emitter());
            }
        }
    }

    private void sendFrame(RegisteredEmitter entry, ClassroomEventDTO payload) {
        try {
            entry.emitter().send(SseEmitter.event()
                    .id(UUID.randomUUID().toString())
                    .name(payload.eventType())
                    .data(payload, MediaType.APPLICATION_JSON));
        } catch (IOException | RuntimeException dead) {
            emitters.remove(entry.id());
            completeQuietly(entry.emitter());
        }
    }

    private static void completeQuietly(SseEmitter emitter) {
        try {
            emitter.complete();
        } catch (RuntimeException ignored) { }
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    private record RegisteredEmitter(
            UUID id,
            long sequence,
            SseEmitter emitter,
            UUID sessionId,
            Instant effectiveExpiry,
            UUID teacherId,
            UUID classroomDeviceId,
            Instant registeredAt) { }
}
