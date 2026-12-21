package edu.usm.ppdk.cases.learning.impl;

import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.api.dto.IdentityResultDTO;
import edu.usm.ppdk.api.dto.LoginRequestDTO;
import edu.usm.ppdk.api.dto.SessionResponseDTO;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.learning.IContextTeacherCase;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.domain.identity.service.IAuthenticationService;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.identity.service.impl.LoginAttemptLimiter;
import edu.usm.ppdk.domain.learning.model.valobj.ContextReferenceVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.time.Clock;
import java.util.Set;
import java.util.UUID;

/** Session→Student→Context锁序；验证成功前不触碰会话持久化。 */
@Service
@Profile("db")
public final class ContextTeacherCaseImpl implements IContextTeacherCase {
    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IAuthenticationService authentication;
    private final LoginAttemptLimiter limiter;
    private final IIdentityPolicy identity;
    private final ILearningContextService contexts;
    private final Clock clock;

    public ContextTeacherCaseImpl(CaseTransactions transactions, ISessionService sessions,
                                  ICredentialPort credentials,
                                  IAuthenticationService authentication, LoginAttemptLimiter limiter,
                                  IIdentityPolicy identity, ILearningContextService contexts, Clock clock) {
        this.transactions = transactions; this.sessions = sessions;
        this.credentials = credentials; this.authentication = authentication; this.limiter = limiter;
        this.identity = identity; this.contexts = contexts; this.clock = clock;
    }
    @Override
    public IdentityResultDTO teacherSession(CallerSecurityDTO caller, UUID id, LoginRequestDTO request, String sourceIp) {
        // 先无锁核验当前 LEARNER 会话/CSRF 与绑定 Context（不存在或非当前绑定上下文才返回 404）；
        // 进入凭据核验后，无效凭据与非当前上下文原教师的有效凭据统一返回 401 INVALID_CREDENTIALS，
        // 均计入限流且绝不清除失败窗口或撤销原 LEARNER 会话，消除跨教师凭据 Oracle（ADR-0001 D1）。
        var pre = sessions.requireUnlocked(credentials.hash(caller.credential()), caller.csrfToken(), Set.of(SessionModeVO.LEARNER), true, false);
        var preRef = reference(id);
        if (!preRef.id().equals(pre.contextId())) { throw notFound(); }
        var username = new UsernameVO(request.username());
        var teacher = limiter.authenticate(username.value() + '\u0000' + sourceIp, clock.instant(), () -> {
            var authenticated = authentication.authenticate(username, request.password());
            if (!preRef.ownerTeacherId().equals(authenticated)) { throw invalidCredentials(); }
            return authenticated;
        });
        return transactions.execute(() -> {
            var old = require(caller, SessionModeVO.LEARNER);
            var reference = reference(id);
            if (!reference.id().equals(old.contextId())) { throw notFound(); }
            if (!reference.ownerTeacherId().equals(teacher)) { throw invalidCredentials(); }
            identity.requireOwnedStudent(teacher, reference.studentId(), true);
            var context = contexts.load(reference.id(), true);
            context.requireTeacherHelp(old.principal(clock.instant()), teacher);
            return rotate(old, teacher, null);
        });
    }
    @Override
    public IdentityResultDTO resume(CallerSecurityDTO caller, UUID id) {
        return transactions.execute(() -> {
            var old = require(caller, SessionModeVO.TEACHER);
            var reference = reference(id);
            if (!reference.ownerTeacherId().equals(old.teacherId())) { throw notFound(); }
            var profile = identity.requireOwnedStudent(old.teacherId(), reference.studentId(), true);
            var context = contexts.load(reference.id(), true);
            context.requireResume(old.teacherId(), profile);
            return rotate(old, old.teacherId(), context.id());
        });
    }
    private BrowserSessionAggregate require(CallerSecurityDTO caller, SessionModeVO mode) {
        return sessions.require(credentials.hash(caller.credential()), caller.csrfToken(), Set.of(mode), true, false);
    }
    private ContextReferenceVO reference(UUID id) {
        return contexts.reference(new ContextId(id)).orElseThrow(ContextTeacherCaseImpl::notFound);
    }
    private static BusinessException notFound() {
        return new BusinessException("RESOURCE_NOT_FOUND", "Context was not found");
    }
    private static BusinessException invalidCredentials() {
        return new BusinessException("INVALID_CREDENTIALS", "Invalid credentials");
    }
    private IdentityResultDTO rotate(BrowserSessionAggregate old, TeacherId teacher, ContextId context) {
        var result = sessions.rotate(old, teacher, context);
        var replacement = result.session();
        SessionResponseDTO view;
        if (replacement.mode() == SessionModeVO.TEACHER) {
            var account = authentication.findTeacher(replacement.teacherId())
                    .orElseThrow(() -> new IllegalStateException("Session teacher account was not found"));
            view = new SessionResponseDTO(replacement.mode().name(), account.id().value(),
                    account.username().value(), account.effectiveDisplayName(), null, replacement.effectiveExpiry());
        } else {
            view = new SessionResponseDTO(replacement.mode().name(),
                    replacement.teacherId() == null ? null : replacement.teacherId().value(),
                    replacement.contextId() == null ? null : replacement.contextId().value(), replacement.effectiveExpiry());
        }
        return new IdentityResultDTO(view, null, result.credential(), false);
    }
}
