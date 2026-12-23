package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Transport-agnostic domain realtime message routed by InProcessClassroomEventBus after transaction commit (BR-45). */
public record ClassroomRealtimeMessageVO(
        TargetKind targetKind,
        TeacherId teacherId,
        ClassroomDeviceId classroomDeviceId,
        UUID sessionId,
        String eventType,
        ContextId contextId,
        HelpRequestId helpRequestId,
        DeviceLiveStateVO liveState,
        Instant occurredAt) {

    public enum TargetKind {
        TEACHER,
        KIOSK_DEVICE,
        EVICT_SESSION,
        EVICT_DEVICE
    }

    public ClassroomRealtimeMessageVO {
        Objects.requireNonNull(targetKind);
        Objects.requireNonNull(occurredAt);
    }

    public static ClassroomRealtimeMessageVO toTeacher(TeacherId teacherId, String eventType,
                                                       ClassroomDeviceId deviceId, ContextId contextId,
                                                       HelpRequestId helpRequestId, DeviceLiveStateVO liveState,
                                                       Instant occurredAt) {
        return new ClassroomRealtimeMessageVO(TargetKind.TEACHER, Objects.requireNonNull(teacherId),
                deviceId, null, Objects.requireNonNull(eventType), contextId, helpRequestId, liveState, occurredAt);
    }

    public static ClassroomRealtimeMessageVO toKiosk(ClassroomDeviceId deviceId, String eventType,
                                                     ContextId contextId, HelpRequestId helpRequestId,
                                                     Instant occurredAt) {
        return new ClassroomRealtimeMessageVO(TargetKind.KIOSK_DEVICE, null, Objects.requireNonNull(deviceId),
                null, Objects.requireNonNull(eventType), contextId, helpRequestId, null, occurredAt);
    }

    public static ClassroomRealtimeMessageVO evictSession(UUID sessionId, Instant occurredAt) {
        return new ClassroomRealtimeMessageVO(TargetKind.EVICT_SESSION, null, null,
                Objects.requireNonNull(sessionId), "session_evicted", null, null, null, occurredAt);
    }

    public static ClassroomRealtimeMessageVO evictDevice(ClassroomDeviceId deviceId, Instant occurredAt) {
        return new ClassroomRealtimeMessageVO(TargetKind.EVICT_DEVICE, null, Objects.requireNonNull(deviceId),
                null, "device_unpaired", null, null, null, occurredAt);
    }
}
