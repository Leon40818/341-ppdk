package edu.usm.ppdk.domain.classroom;

import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.DevicePairingTokenAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.*;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ClassroomDomainTest {
    private final Instant now = Instant.parse("2026-12-08T01:00:00Z");
    private final TeacherId teacher = new TeacherId(UUID.randomUUID());
    private final ClassroomDeviceId deviceId = new ClassroomDeviceId(UUID.randomUUID());
    private final UUID browserDeviceUuid = UUID.randomUUID();
    private final ContextId contextId = new ContextId(UUID.randomUUID());
    private final StudentId studentId = new StudentId(UUID.randomUUID());

    @Test
    void deviceLifecycleEnforcesSingleAssignmentOptimisticRenameGracefulReleaseAndUnpair() {
        var paired = ClassroomDeviceAggregate.pairNew(deviceId, teacher, browserDeviceUuid, new DeviceLabelVO("  Tablet 1  "), now);
        assertEquals("Tablet 1", paired.label().value());
        assertTrue(paired.isOnlineAt(now, now.plusSeconds(45)));
        assertFalse(paired.isOnlineAt(now, now.plusSeconds(46)));

        var assigned = paired.assign(contextId, studentId, now.plusSeconds(5));
        assertEquals(contextId, assigned.currentContextId());
        assertEquals(studentId, assigned.currentStudentId());
        assertEquals(2L, assigned.version());
        assertEquals("DEVICE_BUSY", assertThrows(BusinessException.class,
                () -> assigned.assign(new ContextId(UUID.randomUUID()), studentId, now.plusSeconds(6))).code());

        var releaseReq = assigned.requestRelease(now.plusSeconds(10));
        assertEquals(now.plusSeconds(10), releaseReq.releaseRequestedAt());
        assertSame(releaseReq, releaseReq.requestRelease(now.plusSeconds(11)));

        var standby = releaseReq.completeRelease(now.plusSeconds(12));
        assertNull(standby.currentContextId());
        assertNull(standby.currentStudentId());
        assertNull(standby.releaseRequestedAt());

        assertEquals("VERSION_MISMATCH", assertThrows(BusinessException.class,
                () -> standby.rename(new DeviceLabelVO("Tablet A"), 1L, now.plusSeconds(13))).code());
        var renamed = standby.rename(new DeviceLabelVO("Tablet A"), standby.version(), now.plusSeconds(13));
        assertEquals("Tablet A", renamed.label().value());

        var unpaired = renamed.unpair(now.plusSeconds(20));
        assertEquals(ClassroomDeviceStatusVO.UNPAIRED, unpaired.status());
        assertNotNull(unpaired.unpairedAt());
        assertFalse(unpaired.isOnlineAt(now.plusSeconds(20), now.plusSeconds(20)));
        assertSame(unpaired, unpaired.unpair(now.plusSeconds(25)));
    }

    @Test
    void pairingTokenEnforcesTenMinuteTtlSingleUseAndRevocation() {
        var token = DevicePairingTokenAggregate.issue(new PairingTokenId(UUID.randomUUID()), teacher,
                "a".repeat(64), "b".repeat(64), new DeviceLabelVO("Tablet 2"), now);
        assertEquals(now.plusSeconds(600), token.expiresAt());
        assertEquals("PAIRING_TOKEN_INVALID", assertThrows(BusinessException.class,
                () -> token.redeem(deviceId, now.plusSeconds(600))).code());

        var redeemed = token.redeem(deviceId, now.plusSeconds(120));
        assertEquals(deviceId, redeemed.consumedDeviceId());
        assertEquals("PAIRING_TOKEN_INVALID", assertThrows(BusinessException.class,
                () -> redeemed.redeem(deviceId, now.plusSeconds(121))).code());

        var revoked = token.revoke(teacher, now.plusSeconds(30));
        assertEquals("PAIRING_TOKEN_INVALID", assertThrows(BusinessException.class,
                () -> revoked.redeem(deviceId, now.plusSeconds(31))).code());
    }

    @Test
    void helpRequestAndLiveStageMirrorValidateCompleteClassroomFields() {
        var open = HelpRequestAggregate.open(new HelpRequestId(UUID.randomUUID()), deviceId, teacher,
                contextId, studentId, HelpReasonVO.LEARNER_BUTTON, now);
        assertNull(open.studentResumedAt());
        assertEquals(HelpReasonVO.SESSION_STOPPED, HelpReasonVO.parseOrDefault("session_stopped"));

        // Student resumes without revoking teacher visibility -> status remains OPEN with studentResumedAt populated
        var resumed = open.markStudentResumed(now.plusSeconds(3));
        assertEquals(HelpRequestStatusVO.OPEN, resumed.status());
        assertEquals(now.plusSeconds(3), resumed.studentResumedAt());
        assertSame(resumed, resumed.markStudentResumed(now.plusSeconds(4)));

        // Teacher acknowledge preserves studentResumedAt
        var ackResumed = resumed.acknowledge(teacher, now.plusSeconds(5));
        assertEquals(HelpRequestStatusVO.ACKNOWLEDGED, ackResumed.status());
        assertEquals(now.plusSeconds(3), ackResumed.studentResumedAt());
        assertSame(ackResumed, ackResumed.acknowledge(teacher, now.plusSeconds(6)));

        // Reopen by student clears studentResumedAt and resets to OPEN with new reason
        var reopened = ackResumed.reopenByStudent(HelpReasonVO.PLAN, now.plusSeconds(8));
        assertEquals(HelpRequestStatusVO.OPEN, reopened.status());
        assertEquals(HelpReasonVO.PLAN, reopened.reason());
        assertEquals(now.plusSeconds(8), reopened.requestedAt());
        assertNull(reopened.acknowledgedAt());
        assertNull(reopened.studentResumedAt());

        // Transition active help into terminal all_ended completion notice without losing idempotency
        var allDone = reopened.escalateToAllEnded(now.plusSeconds(9));
        assertEquals(HelpRequestStatusVO.OPEN, allDone.status());
        assertEquals(HelpReasonVO.ALL_ENDED, allDone.reason());
        assertNull(allDone.acknowledgedAt());
        assertNull(allDone.studentResumedAt());
        assertSame(allDone, allDone.escalateToAllEnded(now.plusSeconds(9)));

        // Escalate to session_stopped overwrites active request cleanly and preserves ACKNOWLEDGED on idempotent retry
        var stopped = allDone.escalateToStopped(now.plusSeconds(10));
        assertEquals(HelpRequestStatusVO.OPEN, stopped.status());
        assertEquals(HelpReasonVO.SESSION_STOPPED, stopped.reason());
        assertNull(stopped.acknowledgedAt());
        assertNull(stopped.studentResumedAt());
        assertSame(stopped, stopped.escalateToAllEnded(now.plusSeconds(11)));
        var stoppedAck = stopped.acknowledge(teacher, now.plusSeconds(12));
        assertSame(stoppedAck, stoppedAck.escalateToStopped(now.plusSeconds(13)));

        var resolved = stoppedAck.resolve(now.plusSeconds(15));
        assertEquals(HelpRequestStatusVO.RESOLVED, resolved.status());
        assertSame(resolved, resolved.resolve(now.plusSeconds(20)));
        assertEquals("VALIDATION_FAILED", assertThrows(BusinessException.class,
                () -> resolved.acknowledge(teacher, now.plusSeconds(25))).code());

        var stage = new LiveStageMirrorVO("c1", List.of("s1", "s2"), 2, true, true, false,
                StageFeedbackKindVO.TRY_AGAIN, StageBlockReasonVO.BUDGET, false, false);
        var summary = new ResultMirrorSummaryVO("completed", "STAR", 0, false);
        var state = new DeviceLiveStateVO(deviceId, DeviceScreenVO.ATTEMPT, contextId,
                "object-recognition", 1, UUID.randomUUID(), 1, 5, contextId.value() + ":object-recognition",
                stage, Map.of("object-recognition", PlanActivityStatusVO.IN_PROGRESS), summary, now, now);
        assertEquals(StageBlockReasonVO.BUDGET, state.stage().blockReason());
        assertEquals(StageFeedbackKindVO.TRY_AGAIN, state.stage().feedbackKind());
        assertThrows(BusinessException.class, () -> new DeviceLiveStateVO(deviceId, DeviceScreenVO.ATTEMPT, contextId,
                "object-recognition", 1, null, 5, 5, null, stage, null, null, now, now));
    }
}
