package edu.usm.ppdk.domain.learning.service;

import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.ContextCallerVO;
import edu.usm.ppdk.domain.learning.model.valobj.ContextReferenceVO;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;

public interface ILearningContextService {
    Optional<ContextReferenceVO> reference(ContextId id);
    Optional<ContextId> findActiveContextIdByStudent(StudentId studentId);
    LearningContextAggregate load(ContextId id, boolean lock);
    LearningContextAggregate create(PrepareContextCommandEntity command, TeacherId owner, OwnedStudentSnapshotVO profile, ExecutablePlanVO plan);
    LearningContextAggregate replay(LearningContextAggregate context, TeacherId owner, PrepareContextCommandEntity command);
    LearningContextAggregate activateForKiosk(LearningContextAggregate context, ContextCallerVO caller, OwnedStudentSnapshotVO profile,
                                              ExecutablePlanVO currentPlan, String digest);
    LearningContextAggregate close(LearningContextAggregate context, TeacherId owner);
}
