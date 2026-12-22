package edu.usm.ppdk.domain.learning.service;

import edu.usm.ppdk.domain.learning.model.aggregate.AttemptAggregate;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.AttemptEnvelopeEntity;
import edu.usm.ppdk.domain.learning.model.valobj.AttemptReferenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.CanonicalEvidenceVO;
import edu.usm.ppdk.domain.learning.model.valobj.UploadCallerVO;
import java.util.Optional;
import java.util.UUID;

public interface IAttemptService {
    Optional<AttemptReferenceVO> reference(UUID id);
    AttemptAggregate load(UUID id);
    AttemptAggregate accept(LearningContextAggregate context, UploadCallerVO caller, AttemptEnvelopeEntity evidence, CanonicalEvidenceVO canonical);
    AttemptAggregate replay(LearningContextAggregate context, UploadCallerVO caller, AttemptAggregate stored, CanonicalEvidenceVO canonical);
}
