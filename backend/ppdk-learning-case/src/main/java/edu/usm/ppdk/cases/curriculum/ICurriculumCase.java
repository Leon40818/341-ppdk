package edu.usm.ppdk.cases.curriculum;
import edu.usm.ppdk.api.dto.*;
import java.util.List;
import java.util.UUID;
public interface ICurriculumCase {
    List<ActivitySummaryResponseDTO> listActivities(CallerSecurityDTO caller, String locale);
    default List<ActivitySummaryResponseDTO> listActivities(CallerSecurityDTO caller) { return listActivities(caller, "en"); }
    ActivityDefinitionResponseDTO readActivity(CallerSecurityDTO caller, String activityId, int version, String locale);
    default ActivityDefinitionResponseDTO readActivity(CallerSecurityDTO caller, String activityId, int version) { return readActivity(caller, activityId, version, null); }
    PlanResponseDTO readPlan(CallerSecurityDTO caller, UUID studentId);
    PlanResponseDTO replacePlan(CallerSecurityDTO caller, UUID studentId, long expectedVersion, List<PlanEntryDTO> entries);
}
