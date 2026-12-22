package edu.usm.ppdk.domain.learning.service.impl;

import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.adapter.repository.ILearningContextRepository;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.ContextCallerVO;
import edu.usm.ppdk.domain.learning.model.valobj.ContextReferenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.ContextStatusVO;
import edu.usm.ppdk.domain.learning.service.ILearningContextService;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Optional;

public final class LearningContextServiceImpl implements ILearningContextService {
    private final ILearningContextRepository contexts;
    private final ILearningBundlePort bundles;
    private final Clock clock;

    public LearningContextServiceImpl(ILearningContextRepository contexts, ILearningBundlePort bundles, Clock clock) {
        this.contexts = contexts;
        this.bundles = bundles;
        this.clock = clock;
    }

    public Optional<ContextReferenceVO> reference(ContextId id) { return contexts.reference(id); }

    public Optional<ContextId> findActiveContextIdByStudent(StudentId studentId) {
        return contexts.findActiveContextIdByStudent(studentId);
    }

    public LearningContextAggregate load(ContextId id, boolean lock) {
        return contexts.find(id, lock).orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Context was not found"));
    }

    public LearningContextAggregate create(PrepareContextCommandEntity command, TeacherId owner, OwnedStudentSnapshotVO profile, ExecutablePlanVO plan) {
        if (profile.archived()) throw new BusinessException("STUDENT_ARCHIVED", "Archived students cannot prepare learning");
        if (!profile.id().equals(command.studentId()) || !profile.ownerTeacherId().equals(owner)) throw new IllegalArgumentException("Wrong owned student");
        if (profile.version() != command.expectedProfileVersion() || !plan.revisionId().equals(command.planRevisionId())) {
            throw new BusinessException("CONTEXT_STALE", "Current profile or plan changed before preparation");
        }
        var bundle = bundles.freeze(command, profile, plan);
        var value = new LearningContextAggregate(command, owner, plan.planId(), bundles.canonicalPrepare(command), bundle,
                ContextStatusVO.PREPARED, clock.instant().truncatedTo(ChronoUnit.MILLIS), null, null);
        contexts.insertPrepared(value);
        return value;
    }

    public LearningContextAggregate replay(LearningContextAggregate context, TeacherId owner, PrepareContextCommandEntity command) {
        context.requireSamePreparation(owner, bundles.canonicalPrepare(command));
        return context;
    }

    public LearningContextAggregate activateForKiosk(LearningContextAggregate context, ContextCallerVO caller, OwnedStudentSnapshotVO profile,
                                                     ExecutablePlanVO currentPlan, String digest) {
        var next = context.activateForKiosk(caller, profile, currentPlan, digest,
                contexts.hasOtherActive(context.preparation().studentId(), context.id()), clock.instant().truncatedTo(ChronoUnit.MILLIS));
        if (next != context) contexts.updateState(context, next);
        return next;
    }

    public LearningContextAggregate close(LearningContextAggregate context, TeacherId owner) {
        var next = context.close(owner, clock.instant().truncatedTo(ChronoUnit.MILLIS));
        if (next != context) contexts.updateState(context, next);
        return next;
    }
}
