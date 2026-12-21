package edu.usm.ppdk.test.unit;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.identity.impl.IdentityCaseImpl;
import edu.usm.ppdk.cases.learning.impl.ContextTeacherCaseImpl;
import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.adapter.repository.*;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.domain.identity.service.*;
import edu.usm.ppdk.domain.identity.service.impl.*;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.valobj.ContextReferenceVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.infrastructure.adapter.port.CredentialPort;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.*;
import org.springframework.transaction.*;
import org.springframework.transaction.support.SimpleTransactionStatus;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/** 内存仓储/空事务边界；不能证明PG回滚或HTTP过滤器，Context规则另有纯模型测试。 */
class ContextTeacherCaseTest {
    final Instant now = Instant.parse("2026-11-12T00:00:00Z");
    final Clock clock = Clock.fixed(now, ZoneOffset.UTC);
    final CredentialPort credentials = new CredentialPort();
    final MemorySessions repository = new MemorySessions();
    final SessionServiceImpl sessions = new SessionServiceImpl(repository, credentials, clock);
    final IAuthenticationService authentication = mock(IAuthenticationService.class);
    final IIdentityPolicy identity = mock(IIdentityPolicy.class);
    final ILearningContextService contexts = mock(ILearningContextService.class);
    final LoginAttemptLimiter limiter = new LoginAttemptLimiter();
    final PlatformTransactionManager manager = new PlatformTransactionManager() {
        public TransactionStatus getTransaction(TransactionDefinition definition) { return new SimpleTransactionStatus(); }
        public void commit(TransactionStatus status) { }
        public void rollback(TransactionStatus status) { }
    };
    final TeacherId owner = new TeacherId(UUID.randomUUID());
    final StudentId student = new StudentId(UUID.randomUUID());
    final ContextId id = new ContextId(UUID.randomUUID());
    final LearningContextAggregate context = mock(LearningContextAggregate.class);
    final ContextTeacherCaseImpl cases = new ContextTeacherCaseImpl(new CaseTransactions(manager), sessions, credentials,
            authentication, limiter, identity, contexts, clock);
    String learner;
    @BeforeEach void setup() {
        when(contexts.reference(id)).thenReturn(Optional.of(new ContextReferenceVO(id, owner, student)));
        when(contexts.load(id, true)).thenReturn(context); when(context.id()).thenReturn(id);
        when(authentication.authenticate(new UsernameVO("owner"), "unit-password")).thenReturn(owner);
        when(authentication.findTeacher(owner)).thenReturn(Optional.of(
                new edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity(owner, new UsernameVO("owner"), "Owner Display", "hash", true)));
        learner = teacherCredential(owner); sessions.downgradeToLearner(current(learner), id);
    }
    @Test void wrongTeacherAndInvalidPasswordKeepLearnerAndAllOtherSessions() {
        var stranger = new TeacherId(UUID.randomUUID());
        when(authentication.authenticate(new UsernameVO("other"), "unit-password")).thenReturn(stranger);
        var before = new HashMap<>(repository.rows);
        assertCode("INVALID_CREDENTIALS", () -> help("other", "unit-password"));
        assertEquals(before, repository.rows);
        when(authentication.authenticate(new UsernameVO("owner"), "bad")).thenThrow(new BusinessException("INVALID_CREDENTIALS", "Invalid credentials"));
        assertCode("INVALID_CREDENTIALS", () -> help("owner", "bad")); assertEquals(before, repository.rows);
        verify(identity, never()).requireOwnedStudent(any(), any(), anyBoolean());
    }
    @Test void helpAndResumeRotateOnlyThisBrowserAndDoNotMutateContext() {
        String management = teacherCredential(owner), otherLearner = teacherCredential(owner);
        sessions.downgradeToLearner(current(otherLearner), new ContextId(UUID.randomUUID()));
        var managementBefore = current(management); var otherBefore = current(otherLearner); var learnerBefore = current(learner);
        var help = help("owner", "unit-password");
        assertEquals("TEACHER", help.session().mode()); assertEquals(owner.value(), help.session().teacherId());
        assertEquals("owner", help.session().username()); assertEquals("Owner Display", help.session().displayName());
        assertFalse(current(learner).currentAt(now)); assertNotEquals(learner, help.credential());
        assertNotEquals(learnerBefore.csrfSecret(), current(help.credential()).csrfSecret());
        var resumed = cases.resume(caller(help.credential()), id.value());
        assertEquals("LEARNER", resumed.session().mode()); assertEquals(id.value(), resumed.session().contextId()); assertNull(resumed.session().teacherId());
        assertFalse(current(help.credential()).currentAt(now)); assertNotEquals(help.credential(), resumed.credential());
        assertEquals(now.plusSeconds(28800), resumed.session().expiresAt());
        assertEquals(managementBefore, current(management)); assertEquals(otherBefore, current(otherLearner));
        verify(context).requireTeacherHelp(learnerBefore.principal(now), owner); verify(context).requireResume(owner, null);
        verify(contexts, never()).activate(any(), any(), any(), any(), anyString()); verify(contexts, never()).close(any(), any());
    }
    @Test void wrongContextOrCsrfCannotRotateOrAuthenticate() {
        var other = new ContextId(UUID.randomUUID());
        when(contexts.reference(other)).thenReturn(Optional.of(new ContextReferenceVO(other, owner, student)));
        var before = new HashMap<>(repository.rows);
        assertCode("RESOURCE_NOT_FOUND", () -> cases.teacherSession(caller(learner), other.value(), new LoginRequestDTO("owner", "unit-password"), "unit-source"));
        assertCode("CSRF_INVALID", () -> cases.teacherSession(new CallerSecurityDTO(learner, "bad"), id.value(), new LoginRequestDTO("owner", "unit-password"), "unit-source"));
        assertEquals(before, repository.rows); verifyNoInteractions(authentication);
    }
    @Test void resumeRuleFailureCannotRotateAndWrongOwnerIsHidden() {
        String teacher = teacherCredential(owner); var before = new HashMap<>(repository.rows);
        doThrow(new BusinessException("CONTEXT_CLOSED", "Context is closed")).when(context).requireResume(owner, null);
        assertCode("CONTEXT_CLOSED", () -> cases.resume(caller(teacher), id.value())); assertEquals(before, repository.rows);
        String other = teacherCredential(new TeacherId(UUID.randomUUID())); var beforeOther = new HashMap<>(repository.rows);
        assertCode("RESOURCE_NOT_FOUND", () -> cases.resume(caller(other), id.value())); assertEquals(beforeOther, repository.rows);
    }
    @Test void genericLoginCannotRevokeLearnerOrBypassOwnerCheck() {
        var identityCase = new IdentityCaseImpl(new CaseTransactions(manager), credentials,
                sessions, authentication, mock(ITeacherRegistrationService.class), mock(ITeacherSeedService.class), limiter, clock);
        var before = new HashMap<>(repository.rows);
        assertCode("ROLE_FORBIDDEN", () -> identityCase.login(caller(learner), new LoginRequestDTO("owner", "unit-password"), "unit-source"));
        assertEquals(before, repository.rows); verifyNoInteractions(authentication);
    }
    @Test void retiredAvatarIsRejectedByDomain() { assertThrows(IllegalArgumentException.class, () -> AvatarKeyVO.valueOf("AVATAR_3")); }
    @Test void nonOwnerTeacherCredentialsDoNotClearTargetTeachersRateLimitWindow() {
        var stranger = new TeacherId(UUID.randomUUID());
        when(authentication.authenticate(new UsernameVO("other"), "bad")).thenThrow(new BusinessException("INVALID_CREDENTIALS", "Invalid credentials"));
        when(authentication.authenticate(new UsernameVO("other"), "unit-password")).thenReturn(stranger);
        for (int i = 0; i < 9; i++) {
            assertCode("INVALID_CREDENTIALS", () -> help("other", "bad"));
        }
        assertCode("INVALID_CREDENTIALS", () -> help("other", "unit-password"));
        assertCode("RATE_LIMITED", () -> help("other", "unit-password"));
    }
    @Test void readOnlyRequireSkipsExclusiveLockAndThrottlesLastSeenUpdates() {
        String teacher = teacherCredential(owner);
        String hash = credentials.hash(teacher);
        repository.forUpdateCalls = 0;
        repository.touchCalls = 0;
        var found = sessions.require(hash, null, Set.of(SessionModeVO.TEACHER), false, false);
        assertEquals(0, repository.forUpdateCalls);
        sessions.recordSuccessfulRequest(found);
        assertEquals(0, repository.touchCalls);
        // Move lastSeenAt 31 seconds behind clock -> touchIfStale should trigger once
        var staleClock = Clock.fixed(now.plusSeconds(31), ZoneOffset.UTC);
        var staleSessions = new SessionServiceImpl(repository, credentials, staleClock);
        staleSessions.recordSuccessfulRequest(found);
        assertEquals(1, repository.touchCalls);
        assertEquals(now.plusSeconds(31), current(teacher).lastSeenAt());
    }
    private IdentityResultDTO help(String username, String password) { return cases.teacherSession(caller(learner), id.value(), new LoginRequestDTO(username, password), "unit-source"); }
    private String teacherCredential(TeacherId teacher) {
        String opaque = credentials.generate(); repository.insert(BrowserSessionAggregate.teacher(UUID.randomUUID(), credentials.hash(opaque), teacher, credentials.generate(), now)); return opaque;
    }
    private BrowserSessionAggregate current(String opaque) { return repository.rows.get(credentials.hash(opaque)); }
    private CallerSecurityDTO caller(String opaque) { return new CallerSecurityDTO(opaque, current(opaque).csrfSecret()); }
    private void assertCode(String code, Runnable operation) { assertEquals(code, assertThrows(BusinessException.class, operation::run).code()); }
    static final class MemorySessions implements IBrowserSessionRepository {
        final Map<String, BrowserSessionAggregate> rows = new HashMap<>();
        int forUpdateCalls, touchCalls;
        public Optional<BrowserSessionAggregate> findByCredentialHash(String hash) { return Optional.ofNullable(rows.get(hash)); }
        public Optional<BrowserSessionAggregate> findByCredentialHashForUpdate(String hash) { forUpdateCalls++; return findByCredentialHash(hash); }
        public void insert(BrowserSessionAggregate session) { rows.put(session.credentialHash(), session); }
        public void update(BrowserSessionAggregate session) { rows.put(session.credentialHash(), session); }
        public void touchIfStale(UUID id, Instant lastSeenAt, Instant staleBefore) {
            touchCalls++;
            rows.replaceAll((hash, session) -> session.id().equals(id) && session.revokedAt() == null
                    && !session.lastSeenAt().isAfter(staleBefore) ? session.touch(lastSeenAt) : session);
        }
        public int revokeActiveLearnerSessions(ContextId contextId, Instant revokedAt) {
            int count = 0;
            for (var entry : new ArrayList<>(rows.entrySet())) {
                var s = entry.getValue();
                if (s.mode() == SessionModeVO.LEARNER && contextId.equals(s.contextId()) && s.revokedAt() == null) {
                    rows.put(entry.getKey(), s.revoke(revokedAt));
                    count++;
                }
            }
            return count;
        }
        public int deleteExpiredOrRevokedBefore(Instant now, Instant cutoff, int limit) {
            int count = 0;
            for (var entry : new ArrayList<>(rows.entrySet())) {
                if (count >= limit) break;
                var s = entry.getValue();
                boolean stale = s.expiresAt().isBefore(now)
                        && (s.expiresAt().isBefore(cutoff) || (s.revokedAt() != null && s.revokedAt().isBefore(cutoff)));
                if (stale) {
                    rows.remove(entry.getKey());
                    count++;
                }
            }
            return count;
        }
    }
}
