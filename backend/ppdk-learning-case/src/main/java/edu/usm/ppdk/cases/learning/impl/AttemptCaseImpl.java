package edu.usm.ppdk.cases.learning.impl;

import edu.usm.ppdk.api.dto.AttemptDocumentRequestDTO;
import edu.usm.ppdk.api.dto.AttemptReceiptResponseDTO;
import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.learning.AttemptViews;
import edu.usm.ppdk.cases.learning.IAttemptCase;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.ISessionService;
import edu.usm.ppdk.domain.learning.adapter.port.IAttemptDocumentPort;
import edu.usm.ppdk.domain.learning.model.entity.AttemptEnvelopeEntity;
import edu.usm.ppdk.domain.learning.model.valobj.CanonicalEvidenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.UploadCallerVO;
import edu.usm.ppdk.domain.learning.service.IAttemptService;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.util.Set;
import java.util.UUID;

/** Enforces DAG lock order (own session -> classroom_device -> student_profile -> learning_context) and BR-41 Kiosk upload retention. */
@Service
@Profile("db")
public final class AttemptCaseImpl implements IAttemptCase {
    private final CaseTransactions transactions;
    private final ISessionService sessions;
    private final ICredentialPort credentials;
    private final IIdentityPolicy identity;
    private final IClassroomService classroom;
    private final ILearningContextService contexts;
    private final IAttemptService attempts;
    private final IAttemptDocumentPort documents;

    public AttemptCaseImpl(CaseTransactions transactions, ISessionService sessions, ICredentialPort credentials,
                           IIdentityPolicy identity, IClassroomService classroom, ILearningContextService contexts,
                           IAttemptService attempts, IAttemptDocumentPort documents) {
        this.transactions = transactions;
        this.sessions = sessions;
        this.credentials = credentials;
        this.identity = identity;
        this.classroom = classroom;
        this.contexts = contexts;
        this.attempts = attempts;
        this.documents = documents;
    }

    public AttemptReceiptResponseDTO receive(CallerSecurityDTO caller, UUID pathId, AttemptDocumentRequestDTO request) {
        var evidence = documents.decode(request.document());
        if (!pathId.equals(evidence.attemptId())) {
            throw new BusinessException("ID_MISMATCH", "Path and body attempt identifiers must match");
        }
        var canonical = documents.canonicalize(evidence);
        try {
            return transactions.execute(() -> receive(caller, evidence, canonical, false));
        } catch (OriginalAttemptAppeared raced) {
            return transactions.execute(() -> receive(caller, evidence, canonical, true));
        } catch (StorageFailure failure) {
            if (failure.kind() != StorageFailure.Kind.CONFLICT || failure.conflictTarget() != StorageFailure.ConflictTarget.ATTEMPT_ID) {
                throw failure;
            }
            return transactions.execute(() -> receive(caller, evidence, canonical, true));
        }
    }

    private AttemptReceiptResponseDTO receive(CallerSecurityDTO caller, AttemptEnvelopeEntity evidence, CanonicalEvidenceVO canonical, boolean existingOnly) {
        var session = sessions.require(credentials.hash(caller.credential()), caller.csrfToken(),
                Set.of(SessionModeVO.TEACHER, SessionModeVO.KIOSK), true, false);
        var uploadCaller = resolveUploadCallerInLockOrder(session);
        var reference = attempts.reference(evidence.attemptId());
        if (reference.isPresent()) {
            var ref = reference.get();
            requireOwnerMatch(uploadCaller.ownerTeacherId(), ref.ownerTeacherId());
            identity.requireOwnedStudent(ref.ownerTeacherId(), ref.studentId(), true);
            var context = contexts.load(ref.contextId(), true);
            context.requireUploadAccess(uploadCaller);
            var stored = attempts.load(ref.id());
            var replay = attempts.replay(context, uploadCaller, stored, canonical);
            sessions.recordSuccessfulRequest(session);
            return AttemptViews.receipt(replay, true);
        }
        if (existingOnly) throw new StorageFailure(StorageFailure.Kind.UNAVAILABLE, null);
        var ref = contexts.reference(evidence.contextId())
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Context was not found"));
        requireOwnerMatch(uploadCaller.ownerTeacherId(), ref.ownerTeacherId());
        identity.requireOwnedStudent(ref.ownerTeacherId(), ref.studentId(), true);
        var context = contexts.load(ref.id(), true);
        if (attempts.reference(evidence.attemptId()).isPresent()) throw new OriginalAttemptAppeared();
        var accepted = attempts.accept(context, uploadCaller, evidence, canonical);
        sessions.recordSuccessfulRequest(session);
        return AttemptViews.receipt(accepted, false);
    }

    private UploadCallerVO resolveUploadCallerInLockOrder(BrowserSessionAggregate session) {
        if (session.mode() == SessionModeVO.TEACHER) {
            return UploadCallerVO.teacher(session.teacherId());
        }
        // Step 3 in DAG lock order (before student_profile & learning_context): serializes cleanly with UnpairDevice!
        var lockedDevice = classroom.requirePairedKioskDevice(session.kioskDeviceId(), true);
        classroom.touchDeviceLastSeen(lockedDevice);
        return UploadCallerVO.kiosk(lockedDevice.ownerTeacherId(), lockedDevice.deviceId(), lockedDevice.pairedAt());
    }

    private static void requireOwnerMatch(TeacherId callerOwner, TeacherId resourceOwner) {
        if (!callerOwner.equals(resourceOwner)) {
            throw new BusinessException("RESOURCE_NOT_FOUND", "Attempt or context was not found");
        }
    }

    private static final class OriginalAttemptAppeared extends RuntimeException { }
}
