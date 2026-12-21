package edu.usm.ppdk.cases.curriculum.impl;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.common.TeacherCaseSupport;
import edu.usm.ppdk.cases.curriculum.ICurriculumCase;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.PlanViewVO;
import edu.usm.ppdk.domain.curriculum.service.ICurriculumService;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.types.common.StudentId;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.util.List;
import java.util.UUID;

@Service
@Profile("db")
public final class CurriculumCaseImpl implements ICurriculumCase {
    private final TeacherCaseSupport access;
    private final IIdentityPolicy identity;
    private final ICurriculumService curriculum;
    public CurriculumCaseImpl(TeacherCaseSupport access,IIdentityPolicy identity,ICurriculumService curriculum) {
        this.access=access;this.identity=identity;this.curriculum=curriculum;
    }
    public List<ActivitySummaryResponseDTO> listActivities(CallerSecurityDTO caller, String locale) {
        return access.execute(caller,false,owner -> curriculum.listActivitySummaries(locale).stream().map(a -> new ActivitySummaryResponseDTO(
                a.key().id(),a.key().version(),a.title(),a.type(),a.schemaVersion(),a.locale(),a.itemCount(),a.digest(),a.availableLocales())).toList());
    }
    public ActivityDefinitionResponseDTO readActivity(CallerSecurityDTO caller,String id,int version,String locale) {
        return access.execute(caller,false,owner -> edu.usm.ppdk.cases.curriculum.ActivityViews.definition(curriculum.readActivity(new ActivityKeyVO(id,version),locale)));
    }
    public PlanResponseDTO readPlan(CallerSecurityDTO caller,UUID student) {
        return access.execute(caller,false,owner -> {
            identity.requireOwnedStudent(owner,new StudentId(student),false);
            return dto(curriculum.readCurrentPlan(new StudentId(student)));
        });
    }
    public PlanResponseDTO replacePlan(CallerSecurityDTO caller,UUID student,long expected,List<PlanEntryDTO> entries) {
        return access.execute(caller,true,owner -> {
            var profile=identity.requireOwnedStudent(owner,new StudentId(student),true);
            return dto(curriculum.replacePlan(profile,expected,entries.stream().map(e -> new ActivityKeyVO(e.activityId(),e.activityVersion())).toList()));
        });
    }
    private PlanResponseDTO dto(PlanViewVO p) {
        return new PlanResponseDTO(p.planId(),p.studentId().value(),p.version(),p.revisionId(),
                p.entries().stream().map(e -> new PlanEntryDTO(e.id(),e.version())).toList());
    }
}
