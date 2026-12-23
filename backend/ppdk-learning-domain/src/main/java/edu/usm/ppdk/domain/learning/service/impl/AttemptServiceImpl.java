package edu.usm.ppdk.domain.learning.service.impl;

import edu.usm.ppdk.domain.learning.adapter.repository.IAttemptRepository;
import edu.usm.ppdk.domain.learning.model.aggregate.AttemptAggregate;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.AttemptEnvelopeEntity;
import edu.usm.ppdk.domain.learning.model.valobj.AttemptReferenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.CanonicalEvidenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.UploadCallerVO;
import edu.usm.ppdk.domain.learning.service.IAttemptService;
import edu.usm.ppdk.domain.learning.service.IEvidenceValidationService;
import edu.usm.ppdk.types.exception.BusinessException;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;

public final class AttemptServiceImpl implements IAttemptService {
    private final IAttemptRepository attempts;
    private final IEvidenceValidationService validation;
    private final Clock clock;

    public AttemptServiceImpl(IAttemptRepository attempts, IEvidenceValidationService validation, Clock clock) {
        this.attempts = attempts;
        this.validation = validation;
        this.clock = clock;
    }

    public Optional<AttemptReferenceVO> reference(UUID id) { return attempts.reference(id); }

    public AttemptAggregate load(UUID id) {
        return attempts.find(id).orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Attempt was not found"));
    }

    public AttemptAggregate accept(LearningContextAggregate context, UploadCallerVO caller, AttemptEnvelopeEntity evidence, CanonicalEvidenceVO canonical) {
        context.requireUploadAccess(caller);
        var activity = context.requireUploadActivity(evidence);
        var result = validation.validate(activity, context.bundle().settings(), evidence);
        var attempt = new AttemptAggregate(context.ownerTeacherId(), context.preparation().studentId(), result, canonical,
                clock.instant().truncatedTo(ChronoUnit.MILLIS));
        attempts.insert(attempt);
        return attempt;
    }

    public AttemptAggregate replay(LearningContextAggregate context, UploadCallerVO caller, AttemptAggregate stored, CanonicalEvidenceVO canonical) {
        context.requireUploadAccess(caller);
        if (!context.id().equals(stored.contextId()) || !context.ownerTeacherId().equals(stored.ownerTeacherId())
                || !context.preparation().studentId().equals(stored.studentId())) {
            throw new IllegalStateException("Stored attempt context identity mismatch");
        }
        stored.requireSameContent(canonical);
        return stored;
    }
}
