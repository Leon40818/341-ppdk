package edu.usm.ppdk.cases.learning.impl;

import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.api.dto.ContextInfoResponseDTO;
import edu.usm.ppdk.api.dto.LearningBundleResponseDTO;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.learning.ILearningContextCase;
import edu.usm.ppdk.cases.learning.LearningViews;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.learning.model.valobj.ContextCallerVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.ContextId;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.util.Set;
import java.util.UUID;

/** Read-only context & frozen bundle queries for owner TEACHER or bound PAIRED KIOSK (PREPARED or ACTIVE). */
@Service
@Profile("db")
public final class LearningContextCaseImpl implements ILearningContextCase {
    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IClassroomService classroom;
    private final ILearningContextService contexts;

    public LearningContextCaseImpl(CaseTransactions transactions,
                                   ISessionService sessions,
                                   ICredentialPort credentials,
                                   IClassroomService classroom,
                                   ILearningContextService contexts) {
        this.transactions = transactions;
        this.sessions = sessions;
        this.credentials = credentials;
        this.classroom = classroom;
        this.contexts = contexts;
    }

    public ContextInfoResponseDTO read(CallerSecurityDTO caller, UUID id) {
        return transactions.execute(() -> {
            var session = requireReadSession(caller);
            var callerVo = resolveContextCaller(session);
            var context = contexts.load(new ContextId(id), false);
            context.requireAccess(callerVo);
            sessions.recordSuccessfulRequest(session);
            return LearningViews.context(context);
        });
    }

    public LearningBundleResponseDTO bundle(CallerSecurityDTO caller, UUID id) {
        return transactions.execute(() -> {
            var session = requireReadSession(caller);
            var callerVo = resolveContextCaller(session);
            var context = contexts.load(new ContextId(id), false);
            context.requireAccess(callerVo);
            var result = LearningViews.bundle(context.bundle());
            sessions.recordSuccessfulRequest(session);
            return result;
        });
    }

    private BrowserSessionAggregate requireReadSession(CallerSecurityDTO caller) {
        return sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.TEACHER, SessionModeVO.KIOSK), false, false);
    }

    private ContextCallerVO resolveContextCaller(BrowserSessionAggregate session) {
        if (session.mode() == SessionModeVO.TEACHER) {
            return ContextCallerVO.teacher(session.teacherId());
        }
        var device = classroom.requirePairedKioskDevice(session.kioskDeviceId(), false);
        classroom.touchDeviceLastSeen(device);
        return ContextCallerVO.kiosk(device.ownerTeacherId(), device.currentContextId());
    }
}
