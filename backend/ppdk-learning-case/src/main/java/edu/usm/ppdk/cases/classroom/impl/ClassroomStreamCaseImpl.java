package edu.usm.ppdk.cases.classroom.impl;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.classroom.ClassroomViews;
import edu.usm.ppdk.cases.classroom.IClassroomStreamCase;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceStatusVO;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomRealtimeMessageVO;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.util.Objects;
import java.util.Set;

/** Bridges pure-Java domain realtime messages into hydrated ClassroomEventDTO payloads for trigger-layer SSE emitters. */
@Service
@Profile("db")
public final class ClassroomStreamCaseImpl implements IClassroomStreamCase {
    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IIdentityPolicy identity;
    private final ILearningContextService contexts;
    private final IClassroomService classroom;
    private final IClassroomRealtimePort realtime;
    private final Clock clock;

    public ClassroomStreamCaseImpl(CaseTransactions transactions,
                                   ISessionService sessions,
                                   ICredentialPort credentials,
                                   IIdentityPolicy identity,
                                   ILearningContextService contexts,
                                   IClassroomService classroom,
                                   IClassroomRealtimePort realtime,
                                   Clock clock) {
        this.transactions = transactions;
        this.sessions = sessions;
        this.credentials = credentials;
        this.identity = identity;
        this.contexts = contexts;
        this.classroom = classroom;
        this.realtime = realtime;
        this.clock = clock;
    }

    public StreamSubscriptionDTO authorizeTeacherStream(CallerSecurityDTO caller) {
        return transactions.execute(() -> {
            var session = sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                    Set.of(SessionModeVO.TEACHER), false, false);
            sessions.recordSuccessfulRequest(session);
            return new StreamSubscriptionDTO(session.id(), session.effectiveExpiry(), session.teacherId().value(), null);
        });
    }

    public StreamSubscriptionDTO authorizeKioskStream(CallerSecurityDTO caller) {
        return transactions.execute(() -> {
            var session = sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                    Set.of(SessionModeVO.KIOSK), false, false);
            var device = classroom.requirePairedKioskDevice(session.kioskDeviceId(), false);
            classroom.touchDeviceLastSeen(device);
            sessions.recordSuccessfulRequest(session);
            return new StreamSubscriptionDTO(session.id(), session.effectiveExpiry(),
                    device.ownerTeacherId().value(), device.id().value());
        });
    }

    public AutoCloseable subscribe(Listener listener) {
        Objects.requireNonNull(listener);
        return realtime.subscribe(msg -> dispatch(listener, msg));
    }

    private void dispatch(Listener listener, ClassroomRealtimeMessageVO msg) {
        switch (msg.targetKind()) {
            case EVICT_SESSION -> listener.onEvictSession(msg.sessionId());
            case EVICT_DEVICE -> listener.onEvictDevice(msg.classroomDeviceId().value());
            case TEACHER -> listener.onTeacherEvent(msg.teacherId().value(), buildTeacherEvent(msg));
            case KIOSK_DEVICE -> listener.onKioskEvent(msg.classroomDeviceId().value(), buildKioskEvent(msg));
        }
    }

    private ClassroomEventDTO buildTeacherEvent(ClassroomRealtimeMessageVO msg) {
        ClassroomDeviceResponseDTO deviceDto = null;
        HelpRequestResponseDTO helpDto = null;
        DeviceLiveStateResponseDTO liveDto = ClassroomViews.liveState(msg.liveState());
        TeacherId owner = msg.teacherId();
        ClassroomDeviceId cid = msg.classroomDeviceId();

        if (cid != null && !"device_unpaired".equals(msg.eventType())) {
            var deviceOpt = classroom.findDevice(cid, false)
                    .filter(d -> d.status() == ClassroomDeviceStatusVO.PAIRED && d.ownerTeacherId().equals(owner));
            if (deviceOpt.isPresent()) {
                var withState = classroom.requireDeviceWithState(cid);
                ClassroomDeviceAggregate d = withState.device();
                OwnedStudentSnapshotVO student = d.currentStudentId() == null
                        ? null
                        : identity.requireOwnedStudent(owner, d.currentStudentId(), false);
                LearningContextAggregate context = d.currentContextId() == null
                        ? null
                        : contexts.load(d.currentContextId(), false);
                var openHelp = classroom.findActiveHelpRequest(cid, false).orElse(null);
                deviceDto = ClassroomViews.device(withState, student, context, openHelp, clock.instant());
                helpDto = deviceDto.openHelpRequest();
                if (liveDto == null) {
                    liveDto = deviceDto.liveState();
                }
            }
        }
        return new ClassroomEventDTO(
                msg.eventType(),
                msg.occurredAt(),
                cid == null ? null : cid.value(),
                msg.contextId() == null ? null : msg.contextId().value(),
                deviceDto,
                null,
                liveDto,
                helpDto);
    }

    private ClassroomEventDTO buildKioskEvent(ClassroomRealtimeMessageVO msg) {
        ClassroomDeviceId cid = msg.classroomDeviceId();
        KioskStateResponseDTO kioskState = null;
        HelpRequestResponseDTO helpDto = null;
        if (cid != null && !"device_unpaired".equals(msg.eventType())) {
            var deviceOpt = classroom.findDevice(cid, false)
                    .filter(d -> d.status() == ClassroomDeviceStatusVO.PAIRED);
            if (deviceOpt.isPresent()) {
                var d = deviceOpt.get();
                LearningContextAggregate context = d.currentContextId() == null
                        ? null
                        : contexts.load(d.currentContextId(), false);
                var openHelp = classroom.findActiveHelpRequest(cid, false).orElse(null);
                kioskState = ClassroomViews.kioskState(d, context, openHelp, clock.instant());
                helpDto = kioskState.activeHelpRequest();
            }
        }
        return new ClassroomEventDTO(
                msg.eventType(),
                msg.occurredAt(),
                cid == null ? null : cid.value(),
                msg.contextId() == null ? null : msg.contextId().value(),
                null,
                kioskState,
                null,
                helpDto);
    }
}
