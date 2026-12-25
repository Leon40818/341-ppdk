package edu.usm.ppdk.cases.classroom.impl;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.classroom.ClassroomViews;
import edu.usm.ppdk.cases.classroom.IKioskCase;
import edu.usm.ppdk.cases.common.AfterCommitEvents;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.*;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.curriculum.service.ICurriculumService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.domain.identity.service.IAuthenticationService;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.identity.service.impl.LoginAttemptLimiter;
import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.valobj.ContextCallerVO;
import edu.usm.ppdk.domain.learning.model.valobj.ContextStatusVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Kiosk student tablet orchestration enforcing strict DAG lock order:
 * own browser_session -> pairing_token -> teacher (FOR NO KEY UPDATE) -> classroom_device (id ASC) -> student_profile -> learning_context -> help_request.
 */
@Service
@Profile("db")
public final class KioskCaseImpl implements IKioskCase {
    private static final Set<String> AUTO_CLEAR_ACTIVATION_CODES = Set.of(
            "CONTEXT_STALE", "STUDENT_ARCHIVED", "ACTIVE_CONTEXT_EXISTS");

    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IAuthenticationService authentication;
    private final LoginAttemptLimiter loginLimiter;
    private final IIdentityPolicy identity;
    private final ICurriculumService curriculum;
    private final ILearningContextService contexts;
    private final ILearningBundlePort bundles;
    private final IClassroomService classroom;
    private final IClassroomRealtimePort realtime;
    private final Clock clock;

    public KioskCaseImpl(CaseTransactions transactions,
                         ISessionService sessions,
                         ICredentialPort credentials,
                         IAuthenticationService authentication,
                         LoginAttemptLimiter loginLimiter,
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
        this.authentication = authentication;
        this.loginLimiter = loginLimiter;
        this.identity = identity;
        this.curriculum = curriculum;
        this.contexts = contexts;
        this.bundles = bundles;
        this.classroom = classroom;
        this.realtime = realtime;
        this.clock = clock;
    }

    public IdentityResultDTO pair(CallerSecurityDTO caller, PairDeviceRequestDTO request) {
        var replacedDeviceIds = new ArrayList<ClassroomDeviceId>();
        var result = transactions.execute(() -> {
            // 1. Lock caller's own session (ANONYMOUS or existing KIOSK allowed; TEACHER gets 403 ROLE_FORBIDDEN)
            var oldSession = sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                    Set.of(SessionModeVO.ANONYMOUS, SessionModeVO.KIOSK), true, true);
            // 2. Lock and validate single-use pairing token
            var lockedToken = classroom.lockAndValidatePairingCode(request.code());
            // 2b. Serialize concurrent redemptions for the target teacher via FOR NO KEY UPDATE (never conflicts with FK KEY SHARE)
            authentication.lockTeacherForPairing(lockedToken.ownerTeacherId());

            // 3. Collect and lock any pre-existing PAIRED classroom_device rows for this cookie or browser deviceId in UUID ASC order (BR-43)
            var toReplace = new TreeSet<UUID>();
            if (oldSession.mode() == SessionModeVO.KIOSK && oldSession.kioskDeviceId() != null) {
                toReplace.add(oldSession.kioskDeviceId().value());
            }
            classroom.findPairedByBrowserDeviceId(request.deviceId(), false)
                    .ifPresent(existing -> toReplace.add(existing.id().value()));

            Instant stamp = now();
            for (UUID oldId : toReplace) {
                var cid = new ClassroomDeviceId(oldId);
                var oldDeviceOpt = classroom.findDevice(cid, true);
                if (oldDeviceOpt.isPresent() && oldDeviceOpt.get().status() == ClassroomDeviceStatusVO.PAIRED) {
                    var oldDevice = oldDeviceOpt.get();
                    if (oldDevice.currentStudentId() != null && oldDevice.currentContextId() != null) {
                        identity.requireOwnedStudent(oldDevice.ownerTeacherId(), oldDevice.currentStudentId(), true);
                        var ctx = contexts.load(oldDevice.currentContextId(), true);
                        contexts.close(ctx, oldDevice.ownerTeacherId());
                    }
                    var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(oldDevice.id());
                    classroom.unpairDevice(oldDevice);
                    replacedDeviceIds.add(oldDevice.id());
                    AfterCommitEvents.runAfterCommit(() -> {
                        resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                                oldDevice.ownerTeacherId(), "help_resolved", oldDevice.id(), h.contextId(), h.id(), null, stamp)));
                        realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                                oldDevice.ownerTeacherId(), "device_unpaired", oldDevice.id(), null, null, null, stamp));
                        realtime.publish(ClassroomRealtimeMessageVO.evictDevice(oldDevice.id(), stamp));
                    });
                }
            }

            // 4. Enforce max-paired-devices cap (default 10) and create new PAIRED device + rotate session to 12h KIOSK
            var label = classroom.resolvePairLabel(lockedToken.ownerTeacherId(), request.label(), lockedToken.suggestedLabel());
            var pairedDevice = classroom.pairNewDevice(lockedToken.ownerTeacherId(), request.deviceId(), label);
            classroom.redeemPairingToken(lockedToken, pairedDevice.id());
            var rotated = sessions.rotateToKiosk(oldSession, pairedDevice.id());

            AfterCommitEvents.runAfterCommit(() -> {
                if (oldSession.mode() == SessionModeVO.KIOSK) {
                    realtime.publish(ClassroomRealtimeMessageVO.evictSession(oldSession.id(), stamp));
                }
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        pairedDevice.ownerTeacherId(), "device_paired", pairedDevice.id(), null, null, null, stamp));
            });

            var view = SessionResponseDTO.kiosk(
                    pairedDevice.ownerTeacherId().value(),
                    pairedDevice.id().value(),
                    pairedDevice.deviceId(),
                    pairedDevice.label().value(),
                    null,
                    rotated.session().effectiveExpiry());
            return new IdentityResultDTO(view, null, rotated.credential(), false);
        });

        // Post-commit Tx 2 revokes any other browser_session rows bound to replaced devices (BR-43 / A1-2)
        if (!replacedDeviceIds.isEmpty()) {
            transactions.execute(() -> {
                for (var oldDeviceId : replacedDeviceIds) {
                    sessions.revokeActiveKioskSessions(oldDeviceId);
                }
                return null;
            });
        }
        return result;
    }

    public KioskStateResponseDTO readState(CallerSecurityDTO caller) {
        return transactions.execute(() -> {
            var session = requireKiosk(caller, false);
            var device = classroom.requirePairedKioskDevice(session.kioskDeviceId(), false);
            classroom.touchDeviceLastSeen(device);
            LearningContextAggregate context = device.currentContextId() == null
                    ? null
                    : contexts.load(device.currentContextId(), false);
            var activeHelp = classroom.findActiveHelpRequest(device.id(), false).orElse(null);
            sessions.recordSuccessfulRequest(session);
            return ClassroomViews.kioskState(device, context, activeHelp, now());
        });
    }

    public ActivationReceiptResponseDTO activateContext(CallerSecurityDTO caller, UUID contextId, String bundleDigest) {
        var targetId = new ContextId(contextId);
        // BE-07 lock-free authorization precheck & media resource SHA-256 verification before DB locks
        var preSession = requireKioskUnlocked(caller);
        var preDevice = classroom.requirePairedKioskDevice(preSession.kioskDeviceId(), false);
        var preContext = contexts.load(targetId, false);
        var preCaller = ContextCallerVO.kiosk(preDevice.ownerTeacherId(), preDevice.currentContextId());
        var preProfile = identity.requireOwnedStudent(preContext.ownerTeacherId(), preContext.preparation().studentId(), false);
        // Only run lock-free media check when context matches device and isn't already closed/digest-mismatched
        if (preContext.ownerTeacherId().equals(preDevice.ownerTeacherId())
                && targetId.equals(preDevice.currentContextId())
                && preContext.status() != ContextStatusVO.CLOSED
                && preContext.bundle().bundleDigest().equals(bundleDigest)) {
            bundles.verifyResources(preContext.bundle());
        } else {
            // Let domain throw deterministic 404/409 error without acquiring write locks if already invalid
            preContext.requireKioskActivationPrecheck(preCaller, preProfile, bundleDigest);
        }

        ActivationTxOutcome outcome;
        try {
            outcome = transactions.execute(() -> activateInTransaction(caller, targetId, bundleDigest));
        } catch (StorageFailure failure) {
            if (failure.kind() == StorageFailure.Kind.CONFLICT
                    && failure.conflictTarget() == StorageFailure.ConflictTarget.ACTIVE_CONTEXT) {
                // DB partial unique index one_active_context_per_student triggered rollback: commit BR-38 auto-clear in fresh TX!
                autoClearStalePreparedDispatch(caller, targetId);
                throw new BusinessException("ACTIVE_CONTEXT_EXISTS", "Another learning context is active for this student");
            }
            throw failure;
        }
        if (outcome.staleFailure() != null) {
            throw outcome.staleFailure();
        }
        return outcome.receipt();
    }

    private ActivationTxOutcome activateInTransaction(CallerSecurityDTO caller, ContextId targetId, String bundleDigest) {
        var session = requireKiosk(caller, true);
        var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
        var context = contexts.load(targetId, false);
        var callerVo = ContextCallerVO.kiosk(lockedDevice.ownerTeacherId(), lockedDevice.currentContextId());
        if (!context.ownerTeacherId().equals(lockedDevice.ownerTeacherId()) || !targetId.equals(lockedDevice.currentContextId())) {
            throw new BusinessException("RESOURCE_NOT_FOUND", "Context was not found");
        }
        var lockedProfile = identity.requireOwnedStudent(lockedDevice.ownerTeacherId(), context.preparation().studentId(), true);
        var lockedContext = contexts.load(targetId, true);

        try {
            ExecutablePlanVO currentPlan = null;
            if (lockedContext.status() == ContextStatusVO.PREPARED) {
                currentPlan = curriculum.requireCurrentExecutablePlan(
                        lockedProfile,
                        lockedContext.preparation().planRevisionId(),
                        lockedContext.preparation().expectedProfileVersion());
            }
            var after = contexts.activateForKiosk(lockedContext, callerVo, lockedProfile, currentPlan, bundleDigest);
            classroom.touchDeviceLastSeen(lockedDevice);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            if (lockedContext.status() == ContextStatusVO.PREPARED) {
                AfterCommitEvents.runAfterCommit(() -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        lockedDevice.ownerTeacherId(), "device_updated", lockedDevice.id(), after.id(), null, null, stamp)));
            }
            return new ActivationTxOutcome(
                    new ActivationReceiptResponseDTO(targetId.value(), "KIOSK", after.activatedAt(), lockedContext.status() == ContextStatusVO.ACTIVE),
                    null);
        } catch (BusinessException failure) {
            if (lockedContext.status() == ContextStatusVO.PREPARED && AUTO_CLEAR_ACTIVATION_CODES.contains(failure.code())) {
                // BR-38: Commit auto-closing the stale PREPARED context (activated_at = null) & returning tablet to Standby!
                contexts.close(lockedContext, lockedDevice.ownerTeacherId());
                var released = classroom.completeDeviceRelease(lockedDevice);
                sessions.recordSuccessfulRequest(session);
                Instant stamp = now();
                AfterCommitEvents.runAfterCommit(() -> {
                    realtime.publish(ClassroomRealtimeMessageVO.toKiosk(released.id(), "assignment_cancelled", lockedContext.id(), null, stamp));
                    realtime.publish(ClassroomRealtimeMessageVO.toTeacher(lockedDevice.ownerTeacherId(), "device_updated", released.id(), null, null, null, stamp));
                });
                return new ActivationTxOutcome(null, failure);
            }
            throw failure;
        }
    }

    private void autoClearStalePreparedDispatch(CallerSecurityDTO caller, ContextId targetId) {
        transactions.execute(() -> {
            var session = requireKiosk(caller, true);
            var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
            if (!targetId.equals(lockedDevice.currentContextId())) return null;
            identity.requireOwnedStudent(lockedDevice.ownerTeacherId(), lockedDevice.currentStudentId(), true);
            var lockedContext = contexts.load(targetId, true);
            if (lockedContext.status() == ContextStatusVO.PREPARED) {
                contexts.close(lockedContext, lockedDevice.ownerTeacherId());
                var released = classroom.completeDeviceRelease(lockedDevice);
                Instant stamp = now();
                AfterCommitEvents.runAfterCommit(() -> {
                    realtime.publish(ClassroomRealtimeMessageVO.toKiosk(released.id(), "assignment_cancelled", lockedContext.id(), null, stamp));
                    realtime.publish(ClassroomRealtimeMessageVO.toTeacher(lockedDevice.ownerTeacherId(), "device_updated", released.id(), null, null, null, stamp));
                });
            }
            return null;
        });
    }

    public DeviceLiveStateResponseDTO updateLiveState(CallerSecurityDTO caller, LiveStateUpdateRequestDTO request) {
        return transactions.execute(() -> {
            var session = requireKiosk(caller, false);
            // Verify CSRF explicitly without locking browser_session or bumping classroom_device.version (BR-40 / A2-7)
            sessions.requireUnlocked(credentials.hash(caller.credential()), caller.csrfToken(),
                    Set.of(SessionModeVO.KIOSK), true, false);
            var device = classroom.requirePairedKioskDevice(session.kioskDeviceId(), false);
            if (request.contextId() != null) {
                if (device.currentContextId() == null || !device.currentContextId().value().equals(request.contextId())) {
                    throw BusinessException.invalid("contextId", "Live state contextId does not match the tablet's active assignment");
                }
            }
            Instant stamp = now();
            var domainState = toDomainLiveState(device.id(), request, stamp);
            var saved = classroom.upsertLiveState(device, domainState);
            sessions.recordSuccessfulRequest(session);
            AfterCommitEvents.runAfterCommit(() -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                    device.ownerTeacherId(), "device_live_state", device.id(), saved.contextId(), null, saved, stamp)));
            return ClassroomViews.liveState(saved);
        });
    }

    public HelpRequestResponseDTO requestHelp(CallerSecurityDTO caller, CreateHelpRequestDTO request) {
        return transactions.execute(() -> {
            var session = requireKiosk(caller, true);
            var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
            var reason = HelpReasonVO.parseOrDefault(request == null ? null : request.reason());
            var activeBefore = classroom.findActiveHelpRequest(lockedDevice.id(), false);
            var help = classroom.openOrGetHelpRequest(lockedDevice, reason);
            classroom.touchDeviceLastSeen(lockedDevice);
            String alias = lockedDevice.currentContextId() == null
                    ? null
                    : contexts.load(lockedDevice.currentContextId(), false).bundle().student().alias();
            sessions.recordSuccessfulRequest(session);
            if (activeBefore.isEmpty() || !activeBefore.get().equals(help)) {
                Instant stamp = now();
                AfterCommitEvents.runAfterCommit(() -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        lockedDevice.ownerTeacherId(), "help_requested", lockedDevice.id(), help.contextId(), help.id(), null, stamp)));
            }
            return ClassroomViews.helpRequest(help, lockedDevice.label().value(), alias);
        });
    }

    public void cancelHelp(CallerSecurityDTO caller) {
        transactions.execute(() -> {
            var session = requireKiosk(caller, true);
            var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
            var resumed = classroom.markActiveHelpRequestStudentResumed(lockedDevice.id());
            classroom.touchDeviceLastSeen(lockedDevice);
            sessions.recordSuccessfulRequest(session);
            Instant stamp = now();
            resumed.ifPresent(h -> AfterCommitEvents.runAfterCommit(() -> realtime.publish(
                    ClassroomRealtimeMessageVO.toTeacher(lockedDevice.ownerTeacherId(), "help_updated",
                            lockedDevice.id(), h.contextId(), h.id(), null, stamp))));
            return null;
        });
    }

    public KioskStateResponseDTO acknowledgeRelease(CallerSecurityDTO caller) {
        return transactions.execute(() -> {
            var session = requireKiosk(caller, true);
            var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
            ClassroomDeviceAggregate current = lockedDevice;
            if (lockedDevice.currentStudentId() != null && lockedDevice.currentContextId() != null) {
                identity.requireOwnedStudent(lockedDevice.ownerTeacherId(), lockedDevice.currentStudentId(), true);
                var ctx = contexts.load(lockedDevice.currentContextId(), true);
                contexts.close(ctx, lockedDevice.ownerTeacherId());
                var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(lockedDevice.id());
                current = classroom.completeDeviceRelease(lockedDevice);
                ClassroomDeviceAggregate releasedRef = current;
                Instant stamp = now();
                AfterCommitEvents.runAfterCommit(() -> {
                    resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                            releasedRef.ownerTeacherId(), "help_resolved", releasedRef.id(), h.contextId(), h.id(), null, stamp)));
                    realtime.publish(ClassroomRealtimeMessageVO.toKiosk(releasedRef.id(), "device_released", ctx.id(), null, stamp));
                    realtime.publish(ClassroomRealtimeMessageVO.toTeacher(releasedRef.ownerTeacherId(), "device_updated", releasedRef.id(), null, null, null, stamp));
                });
            }
            sessions.recordSuccessfulRequest(session);
            return ClassroomViews.kioskState(current, null, null, now());
        });
    }

    public void unpairSelf(CallerSecurityDTO caller, LoginRequestDTO request, String sourceIp) {
        // Non-oracle BCrypt-outside-DB-locks pattern (A2-6, modeled on ADR-0001 D1):
        // Invalid credentials AND valid credentials of a DIFFERENT teacher both return generic 401 INVALID_CREDENTIALS,
        // both count against LoginAttemptLimiter, and neither revokes or touches the KIOSK session!
        var preSession = requireKioskUnlocked(caller);
        var preDevice = classroom.requirePairedKioskDevice(preSession.kioskDeviceId(), false);
        var username = new UsernameVO(request.username());
        var authenticatedTeacher = loginLimiter.authenticate(username.value() + '\u0000' + sourceIp, now(), () -> {
            var matched = authentication.authenticate(username, request.password());
            if (!preDevice.ownerTeacherId().equals(matched)) {
                throw new BusinessException("INVALID_CREDENTIALS", "Invalid credentials");
            }
            return matched;
        });

        ClassroomDeviceId deviceToRevoke = preDevice.id();
        transactions.execute(() -> {
            var lockedSession = requireKiosk(caller, true);
            var lockedDevice = classroom.requirePairedKioskDevice(lockedSession.kioskDeviceId(), true);
            if (!lockedDevice.ownerTeacherId().equals(authenticatedTeacher)) {
                throw new BusinessException("INVALID_CREDENTIALS", "Invalid credentials");
            }
            if (lockedDevice.currentStudentId() != null && lockedDevice.currentContextId() != null) {
                identity.requireOwnedStudent(lockedDevice.ownerTeacherId(), lockedDevice.currentStudentId(), true);
                var ctx = contexts.load(lockedDevice.currentContextId(), true);
                contexts.close(ctx, lockedDevice.ownerTeacherId());
            }
            var resolvedHelp = classroom.resolveActiveHelpRequestOnDevice(lockedDevice.id());
            classroom.unpairDevice(lockedDevice);
            sessions.revoke(lockedSession);
            Instant stamp = now();
            AfterCommitEvents.runAfterCommit(() -> {
                resolvedHelp.ifPresent(h -> realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        lockedDevice.ownerTeacherId(), "help_resolved", lockedDevice.id(), h.contextId(), h.id(), null, stamp)));
                realtime.publish(ClassroomRealtimeMessageVO.toTeacher(
                        lockedDevice.ownerTeacherId(), "device_unpaired", lockedDevice.id(), null, null, null, stamp));
                realtime.publish(ClassroomRealtimeMessageVO.evictDevice(lockedDevice.id(), stamp));
                realtime.publish(ClassroomRealtimeMessageVO.evictSession(lockedSession.id(), stamp));
            });
            return null;
        });
        transactions.execute(() -> {
            sessions.revokeActiveKioskSessions(deviceToRevoke);
            return null;
        });
    }

    private DeviceLiveStateVO toDomainLiveState(ClassroomDeviceId deviceId, LiveStateUpdateRequestDTO r, Instant now) {
        LiveStageMirrorVO stage = null;
        if (r.stage() != null) {
            var s = r.stage();
            stage = new LiveStageMirrorVO(
                    s.selectedChoiceId(),
                    s.orderedChoiceIds(),
                    s.helpStep(),
                    s.hinted(),
                    s.demonstrated(),
                    s.terminal(),
                    StageFeedbackKindVO.parse(s.feedbackKind()),
                    StageBlockReasonVO.parse(s.blockReason()),
                    s.soundEnabled(),
                    s.paused());
        }
        Map<String, PlanActivityStatusVO> planStates = null;
        if (r.planActivityStates() != null) {
            planStates = new LinkedHashMap<>();
            for (var entry : r.planActivityStates().entrySet()) {
                planStates.put(entry.getKey(), PlanActivityStatusVO.parse(entry.getValue()));
            }
        }
        ResultMirrorSummaryVO resultSummary = null;
        if (r.resultSummary() != null) {
            var rs = r.resultSummary();
            resultSummary = new ResultMirrorSummaryVO(rs.state(), rs.rewardKind(), rs.skippedItems(), rs.resting());
        }
        return new DeviceLiveStateVO(
                deviceId,
                DeviceScreenVO.parse(r.screen()),
                r.contextId() == null ? null : new ContextId(r.contextId()),
                r.activityId(),
                r.activityVersion(),
                r.attemptId(),
                r.itemIndex(),
                r.itemCount(),
                r.displaySeed(),
                stage,
                planStates,
                resultSummary,
                r.lastInteractionAt(),
                now);
    }

    private BrowserSessionAggregate requireKiosk(CallerSecurityDTO caller, boolean write) {
        return sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.KIOSK), write, false);
    }

    private BrowserSessionAggregate requireKioskUnlocked(CallerSecurityDTO caller) {
        return sessions.requireUnlocked(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.KIOSK), true, false);
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }

    private record ActivationTxOutcome(ActivationReceiptResponseDTO receipt, BusinessException staleFailure) { }
}
