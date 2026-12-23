package edu.usm.ppdk.cases.classroom.impl;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.classroom.ClassroomViews;
import edu.usm.ppdk.cases.classroom.IClassroomCase;
import edu.usm.ppdk.cases.common.AfterCommitEvents;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.learning.LearningViews;
import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceWithStateVO;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomRealtimeMessageVO;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.curriculum.service.ICurriculumService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.ContextStatusVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Strict DAG lock order: own browser_session -> classroom_device -> student_profile -> learning_context -> device_help_request.
 * Never locks another caller's browser_session inside Tx 1; post-commit Tx 2 stamps browser_session.revoked_at (A1-2 / BR-42).
 */
@Service
@Profile("db")
public final class ClassroomCaseImpl implements IClassroomCase {
    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IIdentityPolicy identity;
    private final ICurriculumService curriculum;
    private final ILearningContextService contexts;
    private final ILearningBundlePort bundles;
    private final IClassroomService classroom;
    private final IClassroomRealtimePort realtime;
    private final Clock clock;

    public ClassroomCaseImpl(CaseTransactions transactions,
                             ISessionService sessions,
                             ICredentialPort credentials,
                             IIdentityPolicy identity,
                             ICurriculumService curriculum,
                             ILearningContextService contexts,
                             ILearningBundlePort bundles,
                             IClassroomService classroom,
                             IClassroomRealtimePort realtime,
                             Clock clock) {
        this.transactions = transactions;
        this.sessions = sessions;
        this.credentials = credentials;
        this.identity = identity;
        this.curriculum = curriculum;
        this.contexts = contexts;
        this.bundles = bundles;
        this.classroom = classroom;
        this.realtime = realtime;
        this.clock = clock;
    }

    public PairingTokenResponseDTO issuePairingToken(CallerSecurityDTO caller, IssuePairingTokenRequestDTO request) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var issued = classroom.issuePairingToken(session.teacherId(),
                    request == null ? null : request.suggestedLabel());
            sessions.recordSuccessfulRequest(session);
            var agg = issued.tokenAggregate();
            return new PairingTokenResponseDTO(
                    agg.id().value(),
                    issued.rawToken(),
                    issued.formattedShortCode(),
                    issued.pairUrlPath(),
                    agg.suggestedLabel() == null ? null : agg.suggestedLabel().value(),
                    agg.expiresAt());
        });
    }

    public void revokePairingToken(CallerSecurityDTO caller, UUID tokenId) {
        transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            classroom.revokePairingToken(session.teacherId(), new PairingTokenId(tokenId));
            sessions.recordSuccessfulRequest(session);
            return null;
        });
    }

    public ClassroomDeviceListResponseDTO listDevices(CallerSecurityDTO caller) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, false);
            Instant stamp = now();
            var rows = classroom.listPairedDevices(session.teacherId());
            var activeHelps = new HashMap<ClassroomDeviceId, HelpRequestAggregate>();
            for (var h : classroom.listActiveHelpRequests(session.teacherId())) {
                activeHelps.put(h.classroomDeviceId(), h);
            }
            var views = rows.stream()
                    .map(row -> hydrateDeviceView(session.teacherId(), row, activeHelps.get(row.device().id()), stamp))
                    .toList();
            sessions.recordSuccessfulRequest(session);
            return new ClassroomDeviceListResponseDTO(views, classroom.maxPairedDevices(), stamp);
        });
    }

    public ClassroomDeviceResponseDTO renameDevice(CallerSecurityDTO caller, UUID classroomDeviceId,
                                                   long expectedVersion, RenameDeviceRequestDTO request) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var deviceId = new ClassroomDeviceId(classroomDeviceId);
            var locked = classroom.requireOwnedPairedDevice(session.teacherId(), deviceId, true);
            var renamed = classroom.renameDevice(locked, request.label(), expectedVersion);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "device_updated", renamed.id(), renamed.currentContextId(), null, null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(renamed.id(), "device_updated", renamed.currentContextId(), null, stamp));
            });
            return buildDeviceResponse(session.teacherId(), renamed.id(), stamp);
        });
    }

    public void unpairDevice(CallerSecurityDTO caller, UUID classroomDeviceId) {
        var targetId = new ClassroomDeviceId(classroomDeviceId);
        transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var lockedDevice = classroom.requireOwnedPairedDevice(session.teacherId(), targetId, true);
            if (lockedDevice.currentStudentId() != null && lockedDevice.currentContextId() != null) {
                identity.requireOwnedStudent(session.teacherId(), lockedDevice.currentStudentId(), true);
                var ctx = contexts.load(lockedDevice.currentContextId(), true);
                contexts.close(ctx, session.teacherId());
            }
            var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(lockedDevice.id());
            classroom.unpairDevice(lockedDevice);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        session.teacherId(), "help_resolved", lockedDevice.id(), h.contextId(), h.id(), null, stamp)));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        session.teacherId(), "device_unpaired", lockedDevice.id(), null, null, null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.evictDevice(lockedDevice.id(), stamp));
            });
            return null;
        });
        // Separate post-commit Tx 2 stamps browser_session.revoked_at (zero AB-BA lock cycle; auth already blocked in Tx 1 via status='PAIRED')
        transactions.execute(() -> {
            sessions.revokeActiveKioskSessions(targetId);
            return null;
        });
    }

    public DeviceAssignmentResponseDTO assignStudent(CallerSecurityDTO caller, UUID classroomDeviceId, AssignDeviceRequestDTO request) {
        var deviceId = new ClassroomDeviceId(classroomDeviceId);
        var studentId = new StudentId(request.studentId());
        var contextId = new ContextId(request.contextId());

        // BE-07 lock-free authorization precheck & immutable classpath media SHA-256 verification before DB locks
        var preSession = requireTeacherUnlocked(caller);
        var preDevice = classroom.requireOwnedPairedDevice(preSession.teacherId(), deviceId, false);
        var preProfile = identity.requireOwnedStudent(preSession.teacherId(), studentId, false);
        if (!contextId.equals(preDevice.currentContextId()) && contexts.reference(contextId).isEmpty()) {
            var prePlan = curriculum.requireExecutablePlanForDispatch(preProfile);
            bundles.verifyActivities(prePlan.activities());
        }

        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var lockedDevice = classroom.requireOwnedPairedDevice(session.teacherId(), deviceId, true);
            var lockedProfile = identity.requireOwnedStudent(session.teacherId(), studentId, true);

            // Idempotent retry of the exact same contextId on this tablet
            if (contextId.equals(lockedDevice.currentContextId())) {
                var existing = contexts.load(contextId, false);
                if (!existing.preparation().studentId().equals(studentId)) {
                    throw new BusinessException("CONTEXT_ID_CONFLICT", "Context ID is bound to a different student");
                }
                sessions.recordSuccessfulRequest(session);
                return new DeviceAssignmentResponseDTO(
                        buildDeviceResponse(session.teacherId(), lockedDevice.id(), now()),
                        LearningViews.context(existing),
                        true);
            }

            if (lockedDevice.currentContextId() != null) {
                throw new BusinessException("DEVICE_BUSY", "Classroom tablet already has an assigned learning session");
            }
            if (contexts.reference(contextId).isPresent()) {
                throw new BusinessException("CONTEXT_ID_CONFLICT", "Context ID is already used by a previous session");
            }
            checkStudentNotAlreadyActiveOrAssigned(studentId);

            var plan = curriculum.requireExecutablePlanForDispatch(lockedProfile);
            var command = new PrepareContextCommandEntity(contextId, studentId, plan.revisionId(),
                    lockedProfile.version(), lockedDevice.deviceId());
            LearningContextAggregate created;
            try {
                created = contexts.create(command, session.teacherId(), lockedProfile, plan);
            } catch (StorageFailure failure) {
                if (failure.kind() == StorageFailure.Kind.CONFLICT
                        && failure.conflictTarget() == StorageFailure.ConflictTarget.CONTEXT_ID) {
                    throw new BusinessException("CONTEXT_ID_CONFLICT", "Context ID is already used by a previous session");
                }
                throw failure;
            }
            var assignedDevice = classroom.assignDevice(lockedDevice, created.id(), studentId);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(assignedDevice.id(), "assignment_ready", created.id(), null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "device_updated", assignedDevice.id(), created.id(), null, null, stamp));
            });
            return new DeviceAssignmentResponseDTO(
                    buildDeviceResponse(session.teacherId(), assignedDevice.id(), stamp),
                    LearningViews.context(created),
                    false);
        });
    }

    public ClassroomDeviceResponseDTO cancelAssignment(CallerSecurityDTO caller, UUID classroomDeviceId) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var lockedDevice = classroom.requireOwnedPairedDevice(session.teacherId(), new ClassroomDeviceId(classroomDeviceId), true);
            if (lockedDevice.currentContextId() == null) {
                sessions.recordSuccessfulRequest(session);
                return buildDeviceResponse(session.teacherId(), lockedDevice.id(), now());
            }
            identity.requireOwnedStudent(session.teacherId(), lockedDevice.currentStudentId(), true);
            var context = contexts.load(lockedDevice.currentContextId(), true);
            if (context.status() == ContextStatusVO.ACTIVE) {
                throw new BusinessException("DEVICE_BUSY", "Session is already active; use release to end active learning");
            }
            contexts.close(context, session.teacherId());
            var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(lockedDevice.id());
            var released = classroom.completeDeviceRelease(lockedDevice);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        session.teacherId(), "help_resolved", released.id(), h.contextId(), h.id(), null, stamp)));
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(released.id(), "assignment_cancelled", context.id(), null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "device_updated", released.id(), null, null, null, stamp));
            });
            return buildDeviceResponse(session.teacherId(), released.id(), stamp);
        });
    }

    public ClassroomDeviceResponseDTO releaseDevice(CallerSecurityDTO caller, UUID classroomDeviceId, ReleaseDeviceRequestDTO request) {
        boolean force = request != null && request.force();
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var lockedDevice = classroom.requireOwnedPairedDevice(session.teacherId(), new ClassroomDeviceId(classroomDeviceId), true);
            if (lockedDevice.currentContextId() == null) {
                sessions.recordSuccessfulRequest(session);
                return buildDeviceResponse(session.teacherId(), lockedDevice.id(), now());
            }
            identity.requireOwnedStudent(session.teacherId(), lockedDevice.currentStudentId(), true);
            var context = contexts.load(lockedDevice.currentContextId(), true);
            Instant stamp = now();

            // BR-44 & A1-6: PREPARED dispatches or force=true close immediately and return to Standby
            if (context.status() != ContextStatusVO.ACTIVE || force) {
                contexts.close(context, session.teacherId());
                var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(lockedDevice.id());
                var released = classroom.completeDeviceRelease(lockedDevice);
                sessions.recordSuccessfulRequest(session);
                AfterCommitEvents.runAfterCommit(() -> {
                    resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                            session.teacherId(), "help_resolved", released.id(), h.contextId(), h.id(), null, stamp)));
                    realtime.publish(ClassroomRealtimeMessageVO.toKiosk(released.id(), "device_released", context.id(), null, stamp));
                    realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "device_updated", released.id(), null, null, null, stamp));
                });
                return buildDeviceResponse(session.teacherId(), released.id(), stamp);
            }

            // Graceful release on ACTIVE context: mark release_requested_at and notify Kiosk SSE
            var requested = classroom.requestDeviceRelease(lockedDevice);
            sessions.recordSuccessfulRequest(session);
            AfterCommitEvents.runAfterCommit(() -> {
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(requested.id(), "release_requested", context.id(), null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "device_updated", requested.id(), context.id(), null, null, stamp));
            });
            return buildDeviceResponse(session.teacherId(), requested.id(), stamp);
        });
    }

    public DeviceObservationSnapshotResponseDTO readObservationSnapshot(CallerSecurityDTO caller, UUID classroomDeviceId) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, false);
            var deviceId = new ClassroomDeviceId(classroomDeviceId);
            var device = classroom.requireOwnedPairedDevice(session.teacherId(), deviceId, false);
            Instant stamp = now();
            var withState = classroom.requireDeviceWithState(device.id());
            OwnedStudentSnapshotVO student = device.currentStudentId() == null
                    ? null
                    : identity.requireOwnedStudent(session.teacherId(), device.currentStudentId(), false);
            LearningContextAggregate context = device.currentContextId() == null
                    ? null
                    : contexts.load(device.currentContextId(), false);
            var openHelp = classroom.findActiveHelpRequest(device.id(), false).orElse(null);
            var deviceDto = ClassroomViews.device(withState, student, context, openHelp, stamp);
            sessions.recordSuccessfulRequest(session);
            return new DeviceObservationSnapshotResponseDTO(
                    deviceDto,
                    deviceDto.liveState(),
                    deviceDto.openHelpRequest(),
                    context == null ? null : LearningViews.bundle(context.bundle()),
                    stamp);
        });
    }

    public HelpRequestResponseDTO acknowledgeHelpRequest(CallerSecurityDTO caller, UUID helpRequestId) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var acked = classroom.acknowledgeHelpRequest(session.teacherId(), new HelpRequestId(helpRequestId));
            var device = classroom.requireOwnedPairedDevice(session.teacherId(), acked.classroomDeviceId(), false);
            String alias = resolveStudentAlias(session.teacherId(), acked.studentId(), acked.contextId());
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(device.id(), "help_acknowledged", acked.contextId(), acked.id(), stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "help_updated", device.id(), acked.contextId(), acked.id(), null, stamp));
            });
            return ClassroomViews.helpRequest(acked, device.label().value(), alias);
        });
    }

    public HelpRequestResponseDTO resolveHelpRequest(CallerSecurityDTO caller, UUID helpRequestId) {
        return transactions.execute(() -> {
            var session = requireTeacher(caller, true);
            var resolved = classroom.resolveHelpRequestByTeacher(session.teacherId(), new HelpRequestId(helpRequestId));
            String deviceLabel = classroom.findDevice(resolved.classroomDeviceId(), false)
                    .map(d -> d.label().value())
                    .orElse("Unpaired tablet");
            String alias = resolveStudentAlias(session.teacherId(), resolved.studentId(), resolved.contextId());
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                realtime.publish(ClassroomRealtimeMessageVO.toKiosk(resolved.classroomDeviceId(), "help_resolved", resolved.contextId(), resolved.id(), stamp));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(session.teacherId(), "help_resolved", resolved.classroomDeviceId(), resolved.contextId(), resolved.id(), null, stamp));
            });
            return ClassroomViews.helpRequest(resolved, deviceLabel, alias);
        });
    }

    public int purgeExpiredUnconsumedPairingTokens(Duration retention, int batchSize) {
        return transactions.execute(() -> classroom.purgeExpiredUnconsumedTokens(retention, batchSize));
    }

    public int purgeResolvedHelpRequests(Duration retention, int batchSize) {
        return transactions.execute(() -> classroom.purgeResolvedHelpRequests(retention, batchSize));
    }

    private void checkStudentNotAlreadyActiveOrAssigned(StudentId studentId) {
        var assignedDevice = classroom.findByCurrentStudentId(studentId);
        if (assignedDevice.isPresent()) {
            var other = assignedDevice.get();
            throw BusinessException.withExtensions(
                    "ACTIVE_CONTEXT_EXISTS",
                    "Student is already assigned to " + other.label().value(),
                    Map.of(
                            "activeDeviceLabel", other.label().value(),
                            "activeClassroomDeviceId", other.id().value().toString()));
        }
        var activeContext = contexts.findActiveContextIdByStudent(studentId);
        if (activeContext.isPresent()) {
            var onDevice = classroom.findByCurrentContextId(activeContext.get(), false);
            if (onDevice.isPresent()) {
                var other = onDevice.get();
                throw BusinessException.withExtensions(
                        "ACTIVE_CONTEXT_EXISTS",
                        "Student already has an active learning context on " + other.label().value(),
                        Map.of(
                                "activeDeviceLabel", other.label().value(),
                                "activeClassroomDeviceId", other.id().value().toString()));
            }
            throw new BusinessException("ACTIVE_CONTEXT_EXISTS", "Another learning context is active for this student");
        }
    }

    private ClassroomDeviceResponseDTO buildDeviceResponse(TeacherId teacherId, ClassroomDeviceId deviceId, Instant now) {
        var withState = classroom.requireDeviceWithState(deviceId);
        var openHelp = classroom.findActiveHelpRequest(deviceId, false).orElse(null);
        return hydrateDeviceView(teacherId, withState, openHelp, now);
    }

    private ClassroomDeviceResponseDTO hydrateDeviceView(
            TeacherId teacherId,
            ClassroomDeviceWithStateVO row,
            HelpRequestAggregate openHelp,
            Instant now) {
        ClassroomDeviceAggregate d = row.device();
        OwnedStudentSnapshotVO student = d.currentStudentId() == null
                ? null
                : identity.requireOwnedStudent(teacherId, d.currentStudentId(), false);
        LearningContextAggregate context = d.currentContextId() == null
                ? null
                : contexts.load(d.currentContextId(), false);
        return ClassroomViews.device(row, student, context, openHelp, now);
    }

    private String resolveStudentAlias(TeacherId teacherId, StudentId studentId, ContextId contextId) {
        if (contextId != null) {
            return contexts.load(contextId, false).bundle().student().alias();
        }
        if (studentId != null) {
            return identity.requireOwnedStudent(teacherId, studentId, false).alias();
        }
        return null;
    }

    private BrowserSessionAggregate requireTeacher(CallerSecurityDTO caller, boolean write) {
        return sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.TEACHER), write, false);
    }

    private BrowserSessionAggregate requireTeacherUnlocked(CallerSecurityDTO caller) {
        return sessions.requireUnlocked(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.TEACHER), true, false);
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }
}
