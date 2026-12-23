package edu.usm.ppdk.domain.curriculum.service;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivitySummaryVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.PlanViewVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.types.common.StudentId;
import java.util.List;

public interface ICurriculumService {
    List<ActivityVersionAggregate> listActivities();
    List<ActivitySummaryVO> listActivitySummaries(String locale);
    default List<ActivitySummaryVO> listActivitySummaries() { return listActivitySummaries("en"); }
    ActivityVersionAggregate readActivity(ActivityKeyVO key);
    ActivityVersionAggregate readActivity(ActivityKeyVO key, String locale);
    PlanViewVO readCurrentPlan(StudentId student);
    PlanViewVO replacePlan(OwnedStudentSnapshotVO lockedStudent, long expectedVersion, List<ActivityKeyVO> entries);
    ExecutablePlanVO requireCurrentExecutablePlan(OwnedStudentSnapshotVO lockedStudent, java.util.UUID revisionId, long profileVersion);
    ExecutablePlanVO requireExecutablePlanForDispatch(OwnedStudentSnapshotVO student);
}
