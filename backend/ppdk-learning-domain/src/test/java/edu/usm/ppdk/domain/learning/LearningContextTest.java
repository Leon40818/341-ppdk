package edu.usm.ppdk.domain.learning;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.entity.SelectItemEntity;
import edu.usm.ppdk.domain.curriculum.model.valobj.*;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.*;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class LearningContextTest {
    final Instant now = Instant.parse("2026-12-08T01:00:00Z");
    final TeacherId owner = new TeacherId(UUID.randomUUID());
    final StudentId student = new StudentId(UUID.randomUUID());
    final ContextId id = new ContextId(UUID.randomUUID());
    final UUID tabletDeviceId = UUID.randomUUID();
    final String digest = "a".repeat(64);
    final SupportSettingsVO settings = new SupportSettingsVO(2, false, false, RewardKindVO.LEAF);
    final OwnedStudentSnapshotVO profile = new OwnedStudentSnapshotVO(student, owner, "Demo", AvatarKeyVO.AVATAR_1, settings, false, 1);
    final UUID revision = UUID.randomUUID(), planId = UUID.randomUUID();
    final PrepareContextCommandEntity command = new PrepareContextCommandEntity(id, student, revision, 1, tabletDeviceId);
    final ContextCallerVO teacherCaller = ContextCallerVO.teacher(owner);
    final ContextCallerVO boundKiosk = ContextCallerVO.kiosk(owner, id);

    @Test void kioskReadsPreparedAndActiveContextsAndActivatesPreservingFrozenSnapshot() {
        var prepared = prepared();
        assertDoesNotThrow(() -> prepared.requireAccess(boundKiosk));
        var active = prepared.activateForKiosk(boundKiosk, profile, plan(), digest, false, now.plusSeconds(1));
        assertEquals(ContextStatusVO.PREPARED, prepared.status());
        assertEquals(ContextStatusVO.ACTIVE, active.status());
        assertDoesNotThrow(() -> active.requireAccess(boundKiosk));
        assertSame(prepared.bundle(), active.bundle());
        assertSame(prepared.preparation(), active.preparation());
        assertSame(active, active.activateForKiosk(boundKiosk, edited(true), null, digest, true, now.plusSeconds(10)));

        var closed = active.close(owner, now.plusSeconds(2));
        assertEquals(ContextStatusVO.CLOSED, closed.status());
        assertEquals(active.activatedAt(), closed.activatedAt());
        assertSame(closed, closed.close(owner, now.plusSeconds(3)));
        assertEquals("CONTEXT_CLOSED", assertThrows(BusinessException.class,
                () -> closed.activateForKiosk(boundKiosk, profile, plan(), digest, false, now.plusSeconds(4))).code());
        var preparedClosed = prepared.close(owner, now.minusSeconds(2));
        assertEquals(now, preparedClosed.closedAt());
        assertNull(preparedClosed.activatedAt());
    }

    @Test void firstKioskActivationChecksDigestProfilePlanArchiveAndSingleActive() {
        var p = prepared();
        assertEquals("BUNDLE_MISMATCH", assertThrows(BusinessException.class,
                () -> p.activateForKiosk(boundKiosk, profile, plan(), "b".repeat(64), false, now)).code());
        assertEquals("CONTEXT_STALE", assertThrows(BusinessException.class,
                () -> p.activateForKiosk(boundKiosk, edited(false), plan(), digest, false, now)).code());
        assertEquals("CONTEXT_STALE", assertThrows(BusinessException.class,
                () -> p.activateForKiosk(boundKiosk, profile, null, digest, false, now)).code());
        assertEquals("STUDENT_ARCHIVED", assertThrows(BusinessException.class,
                () -> p.activateForKiosk(boundKiosk, edited(true), plan(), digest, false, now)).code());
        assertEquals("ACTIVE_CONTEXT_EXISTS", assertThrows(BusinessException.class,
                () -> p.activateForKiosk(boundKiosk, profile, plan(), digest, true, now)).code());
        assertNull(p.activatedAt());
    }

    @Test void br41RetainsKioskUploadAccessAcrossForceReleaseCloseWhileRejectingUnactivatedOrMismatchedDevice() {
        Instant pairedAt = now.minusSeconds(300);
        var kioskUploader = UploadCallerVO.kiosk(owner, tabletDeviceId, pairedAt);
        var prepared = prepared();
        var unactivated = assertThrows(BusinessException.class, () -> prepared.requireUploadAccess(kioskUploader));
        assertEquals("CONTEXT_NOT_ACTIVATED", unactivated.code());
        assertTrue(unactivated.accessDenied());

        var cancelledPrepared = prepared.close(owner, now.plusSeconds(5));
        assertEquals("CONTEXT_NOT_ACTIVATED", assertThrows(BusinessException.class,
                () -> cancelledPrepared.requireUploadAccess(kioskUploader)).code());

        var active = prepared.activateForKiosk(boundKiosk, profile, plan(), digest, false, now.plusSeconds(1));
        assertDoesNotThrow(() -> active.requireUploadAccess(kioskUploader));

        // Force-released / closed previously ACTIVE context STILL allows upload from same paired Kiosk (BR-41)!
        var forceClosed = active.close(owner, now.plusSeconds(20));
        assertDoesNotThrow(() -> forceClosed.requireUploadAccess(kioskUploader));

        // Re-paired later (createdAt < newPairedAt) or different deviceId is rejected with ROLE_FORBIDDEN
        var repairedLater = UploadCallerVO.kiosk(owner, tabletDeviceId, now.plusSeconds(10));
        assertEquals("ROLE_FORBIDDEN", assertThrows(BusinessException.class,
                () -> forceClosed.requireUploadAccess(repairedLater)).code());
        var otherTablet = UploadCallerVO.kiosk(owner, UUID.randomUUID(), pairedAt);
        assertEquals("ROLE_FORBIDDEN", assertThrows(BusinessException.class,
                () -> forceClosed.requireUploadAccess(otherTablet)).code());
        var otherTeacher = UploadCallerVO.kiosk(new TeacherId(UUID.randomUUID()), tabletDeviceId, pairedAt);
        assertEquals("RESOURCE_NOT_FOUND", assertThrows(BusinessException.class,
                () -> forceClosed.requireUploadAccess(otherTeacher)).code());
    }

    @Test void closedKioskReadIsForbiddenWhileOtherContextOrTeacherIsNotFound() {
        var closed = prepared().activateForKiosk(boundKiosk, profile, plan(), digest, false, now).close(owner, now);
        var denied = assertThrows(BusinessException.class, () -> closed.requireAccess(boundKiosk));
        assertEquals("CONTEXT_CLOSED", denied.code());
        assertTrue(denied.accessDenied());
        assertDoesNotThrow(() -> closed.requireAccess(teacherCaller));

        var otherContextKiosk = ContextCallerVO.kiosk(owner, new ContextId(UUID.randomUUID()));
        assertEquals("RESOURCE_NOT_FOUND", assertThrows(BusinessException.class,
                () -> closed.requireAccess(otherContextKiosk)).code());
    }

    @Test void ownerIsHiddenBeforeComparingPreparationAndClosedReplayRemainsOriginal() {
        var closed = prepared().close(owner, now);
        assertDoesNotThrow(() -> closed.requireSamePreparation(owner, "canonical-input"));
        assertEquals("CONTEXT_ID_CONFLICT", assertThrows(BusinessException.class,
                () -> closed.requireSamePreparation(owner, "changed")).code());
        assertEquals("RESOURCE_NOT_FOUND", assertThrows(BusinessException.class,
                () -> closed.requireSamePreparation(new TeacherId(UUID.randomUUID()), "changed")).code());
    }

    @Test void frozenCollectionsAreDefensiveAndImpossibleTimelinesFail() {
        var original = prepared();
        assertThrows(UnsupportedOperationException.class, () -> original.bundle().activities().clear());
        assertEquals(3, original.bundle().activities().getFirst().items().getFirst().options().size());
        assertEquals(2, original.bundle().settings().optionCount());
        assertThrows(IllegalArgumentException.class,
                () -> new LearningContextAggregate(command, owner, planId, "canonical-input", original.bundle(), ContextStatusVO.ACTIVE, now, null, null));
        assertThrows(IllegalArgumentException.class,
                () -> new LearningContextAggregate(command, owner, planId, "canonical-input", original.bundle(), ContextStatusVO.CLOSED, now, now, now.minusSeconds(1)));
    }

    @Test void mergedBundleEnforcesThirtyMiBDeduplicatedResourceLimitAndIdentityConsistency() {
        var a1 = sizedActivity("act-one", "/content/act-one/v1/", 3, 4L * 1024 * 1024);
        var a2 = sizedActivity("act-two", "/content/act-two/v1/", 3, 4L * 1024 * 1024);
        var a3 = sizedActivity("act-three", "/content/act-three/v1/", 3, 4L * 1024 * 1024);
        var over = assertThrows(BusinessException.class, () -> new LearningBundleVO(id,
                new StudentDisplayVO(student, "Demo", AvatarKeyVO.AVATAR_1, owner), settings, revision, List.of(a1, a2, a3), digest));
        assertEquals("VALIDATION_FAILED", over.code());
        assertTrue(over.fieldErrors().containsKey("activities"));
        var s1 = sizedActivity("shared-one", "/content/shared/v1/", 3, 4L * 1024 * 1024);
        var s2 = sizedActivity("shared-two", "/content/shared/v1/", 3, 4L * 1024 * 1024);
        var s3 = sizedActivity("shared-three", "/content/shared/v1/", 3, 4L * 1024 * 1024);
        assertDoesNotThrow(() -> new LearningBundleVO(id,
                new StudentDisplayVO(student, "Demo", AvatarKeyVO.AVATAR_1, owner), settings, revision, List.of(s1, s2, s3), digest));
        var conflict = sizedActivity("shared-bad", "/content/shared/v1/", 1, 1024, "f".repeat(64));
        assertEquals("VALIDATION_FAILED", assertThrows(BusinessException.class, () -> new LearningBundleVO(id,
                new StudentDisplayVO(student, "Demo", AvatarKeyVO.AVATAR_1, owner), settings, revision, List.of(s1, conflict), digest)).code());
    }

    private ActivityVersionAggregate sizedActivity(String actId, String prefix, int extraCount, long extraBytes) {
        return sizedActivity(actId, prefix, extraCount, extraBytes, "0".repeat(64));
    }

    private ActivityVersionAggregate sizedActivity(String actId, String prefix, int extraCount, long extraBytes, String hash) {
        String image = prefix + "a.svg", audio = prefix + "a.wav";
        var choices = List.of(new ActivityChoiceVO("a", "A", image, null), new ActivityChoiceVO("b", "B", image, null), new ActivityChoiceVO("c", "C", image, null));
        var resources = new ArrayList<ContentResourceVO>();
        resources.add(new ContentResourceVO(image, hash, 10, "image/svg+xml"));
        resources.add(new ContentResourceVO(audio, hash, 10, "audio/wav"));
        for (int i = 0; i < extraCount; i++) {
            resources.add(new ContentResourceVO(prefix + "extra-" + i + ".svg", hash, extraBytes, "image/svg+xml"));
        }
        return new ActivityVersionAggregate(new ActivityKeyVO(actId, 1), "Demo " + actId, "SELECT_ONE", 1, "en",
                List.of(new SelectItemEntity("one", "Find.", audio, choices, "a")), resources, hash);
    }

    private OwnedStudentSnapshotVO edited(boolean archived) {
        return new OwnedStudentSnapshotVO(student, owner, "Edited", AvatarKeyVO.AVATAR_2, settings, archived, 2);
    }

    private LearningContextAggregate prepared() {
        return new LearningContextAggregate(command, owner, planId, "canonical-input",
                new LearningBundleVO(id, new StudentDisplayVO(student, "Demo", AvatarKeyVO.AVATAR_1, owner), settings, revision, List.of(activity()), digest),
                ContextStatusVO.PREPARED, now, null, null);
    }

    private ExecutablePlanVO plan() { return new ExecutablePlanVO(planId, revision, List.of(activity())); }

    private ActivityVersionAggregate activity() {
        String image = "/content/demo/v1/a.svg", audio = "/content/demo/v1/a.wav", hash = "0".repeat(64);
        var choices = List.of(new ActivityChoiceVO("a", "A", image, null), new ActivityChoiceVO("b", "B", image, null), new ActivityChoiceVO("c", "C", image, null));
        return new ActivityVersionAggregate(new ActivityKeyVO("demo", 1), "Demo", "SELECT_ONE", 1, "en",
                List.of(new SelectItemEntity("one", "Find.", audio, choices, "a")),
                List.of(new ContentResourceVO(image, hash, 10, "image/svg+xml"), new ContentResourceVO(audio, hash, 10, "audio/wav")), hash);
    }
}
