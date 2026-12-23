package edu.usm.ppdk.test.unit;

import edu.usm.ppdk.api.dto.AssignDeviceRequestDTO;
import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.cases.classroom.impl.ClassroomCaseImpl;
import edu.usm.ppdk.cases.classroom.impl.KioskCaseImpl;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.domain.classroom.adapter.port.IClassroomRealtimePort;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.*;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.curriculum.service.ICurriculumService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.domain.identity.service.IAuthenticationService;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.identity.service.impl.LoginAttemptLimiter;
import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.ContextStatusVO;
import edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO;
import edu.usm.ppdk.domain.learning.model.valobj.StudentDisplayVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import edu.usm.ppdk.infrastructure.adapter.port.CredentialPort;
import edu.usm.ppdk.infrastructure.adapter.repository.DeviceLiveStateRepository;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import edu.usm.ppdk.infrastructure.dao.po.DeviceLiveStatePO;
import edu.usm.ppdk.trigger.http.ApiExceptionAdvice;
import edu.usm.ppdk.trigger.http.ApiProblems;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.context.request.async.AsyncRequestTimeoutException;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Verifies BE-07 lock-free media verification order in ClassroomCaseImpl/KioskCaseImpl,
 * ApiExceptionAdvice SSE committed/client-abort guards, and DeviceLiveStateRepository/Codec round-trip invariants.
 */
class ClassroomUnitAndGuardTest {
    private static final Instant NOW = Instant.parse("2026-12-08T01:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);

    private ActivityVersionAggregate sampleSeedActivity() throws Exception {
        var json = JsonMapper.builder().build();
        var codec = new ActivityDefinitionCodec();
        try (var in = getClass().getClassLoader().getResourceAsStream("seed/activities.json")) {
            assertNotNull(in);
            var first = ((List<?>) json.readValue(in, Map.class).get("activities")).getFirst();
            return codec.read(json.writeValueAsString(first));
        }
    }

    @Test void assignStudentVerifiesClasspathMediaBeforeOpeningAnyDatabaseTransaction() throws Exception {
        var txBeginCount = new AtomicInteger();
        PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
        when(txManager.getTransaction(any())).thenAnswer(inv -> {
            txBeginCount.incrementAndGet();
            throw new AssertionError("Transaction must not open when pre-lock media verification fails");
        });

        ISessionService sessions = mock(ISessionService.class);
        ICredentialPort credentials = mock(ICredentialPort.class);
        IIdentityPolicy identity = mock(IIdentityPolicy.class);
        ICurriculumService curriculum = mock(ICurriculumService.class);
        ILearningContextService contexts = mock(ILearningContextService.class);
        ILearningBundlePort bundles = mock(ILearningBundlePort.class);
        IClassroomService classroom = mock(IClassroomService.class);
        IClassroomRealtimePort realtime = mock(IClassroomRealtimePort.class);

        TeacherId teacherId = new TeacherId(UUID.randomUUID());
        ClassroomDeviceId deviceId = new ClassroomDeviceId(UUID.randomUUID());
        StudentId studentId = new StudentId(UUID.randomUUID());
        UUID contextUuid = UUID.randomUUID();
        var realCreds = new CredentialPort();
        String rawCookie = realCreds.generate();
        String hashedCookie = realCreds.hash(rawCookie);
        String csrf = realCreds.generate();
        var activeTeacherSession = BrowserSessionAggregate.teacher(UUID.randomUUID(), hashedCookie, teacherId, csrf, NOW);

        when(credentials.hash(rawCookie)).thenReturn(hashedCookie);
        when(sessions.requireUnlocked(eq(hashedCookie), eq(csrf), anySet(), eq(true), eq(false)))
                .thenReturn(activeTeacherSession);
        var pairedDevice = ClassroomDeviceAggregate.pairNew(deviceId, teacherId, UUID.randomUUID(),
                new DeviceLabelVO("Tablet 1"), NOW);
        when(classroom.requireOwnedPairedDevice(teacherId, deviceId, false)).thenReturn(pairedDevice);
        var snapshot = new OwnedStudentSnapshotVO(studentId, teacherId, "Aina",
                AvatarKeyVO.AVATAR_1, new SupportSettingsVO(3, true, true, RewardKindVO.STAR, "en"),
                false, 1L);
        when(identity.requireOwnedStudent(teacherId, studentId, false)).thenReturn(snapshot);
        when(contexts.reference(new ContextId(contextUuid))).thenReturn(Optional.empty());

        var activity = sampleSeedActivity();
        when(curriculum.requireExecutablePlanForDispatch(snapshot))
                .thenReturn(new ExecutablePlanVO(UUID.randomUUID(), UUID.randomUUID(), List.of(activity)));
        doThrow(BusinessException.invalid("resources", "Corrupted SHA-256 media asset"))
                .when(bundles).verifyActivities(anyList());

        var classroomCase = new ClassroomCaseImpl(new CaseTransactions(txManager), sessions, credentials,
                identity, curriculum, contexts, bundles, classroom, realtime, CLOCK);

        var ex = assertThrows(BusinessException.class, () -> classroomCase.assignStudent(
                new CallerSecurityDTO(rawCookie, csrf),
                deviceId.value(),
                new AssignDeviceRequestDTO(studentId.value(), contextUuid)));
        assertEquals("VALIDATION_FAILED", ex.code());
        assertEquals(0, txBeginCount.get(), "Media verification failure must short-circuit before starting any DB transaction");
    }

    @Test void kioskActivateVerifiesFrozenBundleResourcesBeforeOpeningAnyDatabaseTransaction() throws Exception {
        var txBeginCount = new AtomicInteger();
        PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
        when(txManager.getTransaction(any())).thenAnswer(inv -> {
            txBeginCount.incrementAndGet();
            throw new AssertionError("Transaction must not open when pre-lock bundle verification fails");
        });

        ISessionService sessions = mock(ISessionService.class);
        ICredentialPort credentials = mock(ICredentialPort.class);
        IAuthenticationService auth = mock(IAuthenticationService.class);
        IIdentityPolicy identity = mock(IIdentityPolicy.class);
        ICurriculumService curriculum = mock(ICurriculumService.class);
        ILearningContextService contexts = mock(ILearningContextService.class);
        ILearningBundlePort bundles = mock(ILearningBundlePort.class);
        IClassroomService classroom = mock(IClassroomService.class);
        IClassroomRealtimePort realtime = mock(IClassroomRealtimePort.class);

        TeacherId teacherId = new TeacherId(UUID.randomUUID());
        ClassroomDeviceId classroomDeviceId = new ClassroomDeviceId(UUID.randomUUID());
        UUID browserDeviceId = UUID.randomUUID();
        StudentId studentId = new StudentId(UUID.randomUUID());
        ContextId contextId = new ContextId(UUID.randomUUID());
        UUID planId = UUID.randomUUID();
        UUID revisionId = UUID.randomUUID();
        var realCreds = new CredentialPort();
        String kioskCookie = realCreds.generate();
        String kioskHash = realCreds.hash(kioskCookie);
        String csrf = realCreds.generate();
        var activeKioskSession = BrowserSessionAggregate.kiosk(UUID.randomUUID(), kioskHash, classroomDeviceId, csrf, NOW);

        when(credentials.hash(kioskCookie)).thenReturn(kioskHash);
        when(sessions.requireUnlocked(eq(kioskHash), eq(csrf), anySet(), eq(true), eq(false)))
                .thenReturn(activeKioskSession);
        var assignedDevice = ClassroomDeviceAggregate.pairNew(classroomDeviceId, teacherId, browserDeviceId,
                new DeviceLabelVO("Tablet 1"), NOW).assign(contextId, studentId, NOW);
        when(classroom.requirePairedKioskDevice(classroomDeviceId, false)).thenReturn(assignedDevice);
        var settings = new SupportSettingsVO(3, true, true, RewardKindVO.STAR, "en");
        var snapshot = new OwnedStudentSnapshotVO(studentId, teacherId, "Aina",
                AvatarKeyVO.AVATAR_1, settings, false, 1L);
        when(identity.requireOwnedStudent(teacherId, studentId, false)).thenReturn(snapshot);

        var prepCmd = new PrepareContextCommandEntity(contextId, studentId, revisionId, 1L, browserDeviceId);
        var bundle = new LearningBundleVO(contextId,
                new StudentDisplayVO(studentId, "Aina", AvatarKeyVO.AVATAR_1, teacherId),
                settings, revisionId, List.of(sampleSeedActivity()), "b".repeat(64));
        var preparedCtx = new LearningContextAggregate(prepCmd, teacherId, planId, "{\"canonical\":true}",
                bundle, ContextStatusVO.PREPARED, NOW, null, null);
        when(contexts.load(contextId, false)).thenReturn(preparedCtx);
        doThrow(BusinessException.invalid("bundle", "Missing classpath media resource"))
                .when(bundles).verifyResources(bundle);

        var kioskCase = new KioskCaseImpl(new CaseTransactions(txManager), sessions, credentials, auth,
                new LoginAttemptLimiter(),
                identity, curriculum, contexts, bundles, classroom, realtime, CLOCK);

        var ex = assertThrows(BusinessException.class, () -> kioskCase.activateContext(
                new CallerSecurityDTO(kioskCookie, csrf),
                contextId.value(),
                "b".repeat(64)));
        assertEquals("VALIDATION_FAILED", ex.code());
        assertEquals(0, txBeginCount.get(), "Frozen bundle verification must run outside DB transactions");
    }

    @Test void apiExceptionAdviceSkipsProblemWriteOnCommittedSseResponseOrClientAbortAndAsyncTimeout() throws Exception {
        var advice = new ApiExceptionAdvice(new ApiProblems());

        var reqCommitted = new MockHttpServletRequest("GET", "/api/v1/classroom/events");
        var resCommitted = new MockHttpServletResponse();
        resCommitted.setContentType("text/event-stream");
        resCommitted.flushBuffer();
        assertTrue(resCommitted.isCommitted());
        advice.failure(reqCommitted, resCommitted, new IllegalStateException("after-commit-error"));
        assertEquals("", resCommitted.getContentAsString());
        assertEquals("text/event-stream", resCommitted.getContentType());

        for (Exception abort : List.of(
                new AsyncRequestTimeoutException(),
                new AsyncRequestNotUsableException("Stream closed"),
                new IOException("Broken pipe"),
                new IOException("Connection reset by peer"))) {
            var req = new MockHttpServletRequest("GET", "/api/v1/kiosk/events");
            var res = new MockHttpServletResponse();
            advice.failure(req, res, abort);
            assertEquals("", res.getContentAsString(), "Must not write Problem JSON for " + abort);
        }
    }

    @Test void deviceLiveStateRepositoryRoundTripsFullStageMirrorThroughCodec() {
        var stored = new AtomicReference<DeviceLiveStatePO>();
        IClassroomDao dao = mock(IClassroomDao.class);
        when(dao.upsertLiveState(any())).thenAnswer(inv -> {
            stored.set(inv.getArgument(0));
            return 1;
        });
        when(dao.findLiveStateByDeviceId(anyString())).thenAnswer(inv -> stored.get());

        var repo = new DeviceLiveStateRepository(dao);
        var mirror = new LiveStageMirrorVO(
                "cup",
                List.of("c1", "c2", "c3"),
                2,
                true,
                true,
                false,
                StageFeedbackKindVO.TRY_AGAIN,
                StageBlockReasonVO.BUDGET,
                true,
                false);
        var state = new DeviceLiveStateVO(
                new ClassroomDeviceId(UUID.randomUUID()),
                DeviceScreenVO.ATTEMPT,
                new ContextId(UUID.randomUUID()),
                "object-recognition",
                1,
                UUID.randomUUID(),
                2,
                5,
                "seed-abc",
                mirror,
                Map.of("object-recognition", PlanActivityStatusVO.IN_PROGRESS,
                        "daily-sequences", PlanActivityStatusVO.UP_NEXT),
                new ResultMirrorSummaryVO("completed", "STAR", 0, false),
                NOW.minusSeconds(2),
                NOW);
        repo.upsert(new TeacherId(UUID.randomUUID()), state);
        var restored = repo.findByDeviceId(state.classroomDeviceId()).orElseThrow();
        assertEquals(state, restored);
    }
}
