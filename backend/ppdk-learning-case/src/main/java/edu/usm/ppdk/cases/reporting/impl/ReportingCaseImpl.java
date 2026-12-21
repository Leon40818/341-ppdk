package edu.usm.ppdk.cases.reporting.impl;
import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.common.TeacherCaseSupport;
import edu.usm.ppdk.cases.learning.*;
import edu.usm.ppdk.cases.reporting.IReportingCase;
import edu.usm.ppdk.domain.learning.adapter.port.IAttemptDocumentPort;
import edu.usm.ppdk.domain.reporting.adapter.port.IProgressQueryPort;
import edu.usm.ppdk.domain.reporting.model.valobj.ReportFilterVO;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.util.UUID;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
@Service
@Profile("db")
public final class ReportingCaseImpl implements IReportingCase {
    private final TeacherCaseSupport access;private final IProgressQueryPort queries;private final IAttemptDocumentPort documents;private final IIdentityPolicy identity;private final Clock clock;
    public ReportingCaseImpl(TeacherCaseSupport access,IProgressQueryPort queries,IAttemptDocumentPort documents,IIdentityPolicy identity,Clock clock) {this.access=access;this.queries=queries;this.documents=documents;this.identity=identity;this.clock=clock;}
    public SummaryResponseDTO summary(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO input) {
        return access.execute(caller,false,owner->{
            var student=new StudentId(studentId);identity.requireOwnedStudent(owner,student,false);var filter=new ReportFilterVO(input.from(),input.to(),input.activityId());
            var p=queries.summary(owner,student,filter);
            return new SummaryResponseDTO(studentId,clock.instant().truncatedTo(ChronoUnit.MILLIS),p.latestReceivedAt(),filter.from(),filter.to(),AttemptViews.counts(p.counts()),
                p.completedCount(),p.finishedWithSkipsCount(),p.endedEarlyCount(),p.rewardCount(),p.completionRate(),p.firstCorrectRate(),p.responseCoverage(),p.resolutionRate(),"UNKNOWN","UNKNOWN",
                p.plannedActivityCount(),p.completedActivityCount(),p.unstartedActivityCount(),p.sessionCompletionRate());
        });
    }
    public AttemptPageResponseDTO list(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO input,int page,int pageSize) {
        return access.execute(caller,false,owner->{
            var student=new StudentId(studentId);identity.requireOwnedStudent(owner,student,false);
            if(page<0 || pageSize<1 || pageSize>50)throw BusinessException.invalid("page","Invalid pagination");
            var p=queries.list(owner,student,new ReportFilterVO(input.from(),input.to(),input.activityId()),page,pageSize);
            return new AttemptPageResponseDTO(p.items().stream().map(i->new AttemptListItemResponseDTO(i.attemptId(),i.contextId(),i.activity().id(),i.activity().version(),i.state().wireValue(),i.occurredAt(),i.receivedAt(),i.activeMs(),AttemptViews.counts(i.counts()))).toList(),p.page(),p.pageSize(),p.total());
        });
    }
    public StudentContextListResponseDTO listContexts(CallerSecurityDTO caller,UUID studentId,ReportFilterRequestDTO input,int page,int pageSize) {
        return access.execute(caller,false,owner->{
            var student=new StudentId(studentId);identity.requireOwnedStudent(owner,student,false);
            if(page<0 || pageSize<1 || pageSize>50)throw BusinessException.invalid("page","Invalid pagination");
            var p=queries.listContexts(owner,student,new ReportFilterVO(input.from(),input.to(),input.activityId()),page,pageSize);
            return new StudentContextListResponseDTO(p.items().stream().map(c->new StudentContextItemResponseDTO(
                c.contextId(),c.status(),c.planRevisionId(),c.language(),c.activatedAt(),c.closedAt(),
                c.plannedActivityCount(),c.completedActivityCount(),c.unstartedActivityCount(),
                c.activities().stream().map(a->new ContextPlannedActivityResponseDTO(a.position(),a.activity().id(),a.activity().version(),a.title(),a.status(),a.attemptId(),a.occurredAt())).toList()
            )).toList(),p.page(),p.pageSize(),p.total());
        });
    }
    public AttemptDetailResponseDTO detail(CallerSecurityDTO caller,UUID id) {
        return access.execute(caller,false,owner->{
            var projection=queries.detail(owner,id).orElseThrow(()->new BusinessException("RESOURCE_NOT_FOUND","Attempt was not found"));
            var a=projection.attempt();var e=a.result().evidence();var bundle=LearningViews.bundle(projection.context().bundle());
            return new AttemptDetailResponseDTO(AttemptViews.receipt(a,false),e.activity().id(),e.activity().version(),bundle.settings(),e.deviceId(),e.endedAt(),e.activeMs(),
                    a.result().items().stream().map(AttemptViews::item).toList(),"UNKNOWN",LearningViews.context(projection.context()),bundle,documents.document(e));
        });
    }
}
