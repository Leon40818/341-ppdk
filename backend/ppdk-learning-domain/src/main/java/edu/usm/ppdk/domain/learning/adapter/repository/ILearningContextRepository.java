package edu.usm.ppdk.domain.learning.adapter.repository;

import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.valobj.ContextReferenceVO;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import java.util.Optional;

public interface ILearningContextRepository {
    Optional<ContextReferenceVO> reference(ContextId id);
    Optional<LearningContextAggregate> find(ContextId id, boolean lock);
    Optional<ContextId> findActiveContextIdByStudent(StudentId student);
    boolean hasOtherActive(StudentId student, ContextId context);
    void insertPrepared(LearningContextAggregate context);
    void updateState(LearningContextAggregate before, LearningContextAggregate after);
}
