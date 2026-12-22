package edu.usm.ppdk.infrastructure.adapter.port;

import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomRealtimeMessageVO;
import java.util.Objects;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

/**
 * Pure Java transport-agnostic in-process classroom event bus (ADR-0003 D3/D4, A2-1).
 * Zero spring-webmvc or SseEmitter dependencies inside ppdk-learning-infrastructure.
 */
public final class InProcessClassroomEventBus implements IClassroomRealtimePort {
    private final CopyOnWriteArrayList<Consumer<ClassroomRealtimeMessageVO>> listeners = new CopyOnWriteArrayList<>();

    @Override
    public void publish(ClassroomRealtimeMessageVO message) {
        Objects.requireNonNull(message, "Realtime message is required");
        for (var listener : listeners) {
            listener.accept(message);
        }
    }

    @Override
    public AutoCloseable subscribe(Consumer<ClassroomRealtimeMessageVO> listener) {
        Objects.requireNonNull(listener, "Listener is required");
        listeners.add(listener);
        return () -> listeners.remove(listener);
    }
}
