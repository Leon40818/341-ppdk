package edu.usm.ppdk.domain.curriculum;

import edu.usm.ppdk.domain.curriculum.adapter.repository.*;
import edu.usm.ppdk.domain.curriculum.model.aggregate.*;
import edu.usm.ppdk.domain.curriculum.model.entity.*;
import edu.usm.ppdk.domain.curriculum.model.valobj.*;
import edu.usm.ppdk.domain.curriculum.service.impl.CurriculumServiceImpl;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class LearningPlanTest {
    private final Instant now=Instant.parse("2026-10-16T00:00:00Z");
    private final StudentId student=new StudentId(UUID.randomUUID());
    private final OwnedStudentSnapshotVO profile=new OwnedStudentSnapshotVO(student,new TeacherId(UUID.randomUUID()),"Demo",AvatarKeyVO.AVATAR_1,
            new SupportSettingsVO(3,false,false,RewardKindVO.STAR),false,1);
    private final ActivityKeyVO key=new ActivityKeyVO("demo",1);
    private final PlanDouble plans=new PlanDouble();
    private final IActivityVersionRepository content=new IActivityVersionRepository(){
        public Optional<ActivityVersionAggregate> findByKey(ActivityKeyVO query){return query.equals(key)?Optional.of(activity()):Optional.empty();}
        public List<ActivityVersionAggregate> findAll(){return List.of(activity());}
        public List<ActivitySummaryVO> findAllSummaries(String locale){var a=activity();return List.of(new ActivitySummaryVO(a.key(),a.title(),a.type(),a.schemaVersion(),a.locale(),a.itemCount(),a.digest(),List.of("en","ms")));}
    };
    private final CurriculumServiceImpl service=new CurriculumServiceImpl(plans,content,Clock.fixed(now,ZoneOffset.UTC));
    @Test void absentReadIsVirtualAndNeverWrites(){
        var read=service.readCurrentPlan(student);assertEquals(0,read.version());assertNull(read.planId());assertNull(read.revisionId());
        assertEquals(List.of(),read.entries());assertEquals(0,plans.writes);
    }
    @Test void firstAndSameValueEditsAppendImmutableRevisions(){
        var first=service.replacePlan(profile,0,List.of(key));var old=plans.current;
        var next=service.replacePlan(profile,1,List.of(key));
        assertEquals(1,first.version());assertEquals(2,next.version());assertEquals(first.planId(),next.planId());
        assertNotEquals(first.revisionId(),next.revisionId());assertEquals(1,old.current().revisionNumber());assertEquals(2,plans.writes);
    }
    @Test void staleUnknownDuplicateAndOversizedInputsDoNotWrite(){
        assertEquals("VERSION_MISMATCH",assertThrows(BusinessException.class,()->service.replacePlan(profile,1,List.of(key))).code());
        assertEquals("ACTIVITY_NOT_FOUND",assertThrows(BusinessException.class,()->service.replacePlan(profile,0,List.of(new ActivityKeyVO("missing",1)))).code());
        assertThrows(BusinessException.class,()->service.replacePlan(profile,0,List.of(key,new ActivityKeyVO("demo",2))));
        assertThrows(BusinessException.class,()->service.replacePlan(profile,0,List.of(
                new ActivityKeyVO("a",1),new ActivityKeyVO("b",1),new ActivityKeyVO("c",1),new ActivityKeyVO("d",1))));
        assertEquals(0,plans.writes);
    }
    @Test void clearingSavedPlanAppendsEmptyRevisionAndBlocksExecution(){
        var first=service.replacePlan(profile,0,List.of(key));
        var cleared=service.replacePlan(profile,1,List.of());
        assertEquals(2,cleared.version());assertEquals(first.planId(),cleared.planId());
        assertNotEquals(first.revisionId(),cleared.revisionId());assertEquals(List.of(),cleared.entries());
        assertEquals("CONTEXT_STALE",assertThrows(BusinessException.class,
                ()->service.requireCurrentExecutablePlan(profile,cleared.revisionId(),profile.version())).code());
    }
    @Test void archivedStudentCannotReplaceEvenEmptyPlan(){
        var archived=new OwnedStudentSnapshotVO(profile.id(),profile.ownerTeacherId(),profile.alias(),profile.avatarKey(),profile.settings(),true,2);
        assertEquals("STUDENT_ARCHIVED",assertThrows(BusinessException.class,()->service.replacePlan(archived,0,List.of(key))).code());assertEquals(0,plans.writes);
    }
    @Test void revisionsDefensivelyCopyAndRejectInvalidPointers(){
        UUID id=UUID.randomUUID();var entries=new ArrayList<>(List.of(key));var revision=new PlanRevisionEntity(UUID.randomUUID(),id,1,now,entries);entries.clear();
        assertEquals(List.of(key),revision.entries());assertThrows(UnsupportedOperationException.class,()->revision.entries().clear());
        assertThrows(IllegalArgumentException.class,()->new LearningPlanAggregate(UUID.randomUUID(),student,1,revision,now,now));
        assertThrows(IllegalArgumentException.class,()->new LearningPlanAggregate(id,student,2,revision,now,now));
    }
    @Test void studentAliasesRejectUnrepresentableDatabaseText(){
        for(String bad:List.of("a\u0000b","\ud800","\udc00"))assertThrows(BusinessException.class,()->
                edu.usm.ppdk.domain.identity.model.aggregate.StudentProfileAggregate.create(student,profile.ownerTeacherId(),bad,profile.avatarKey(),profile.settings(),now));
    }
    @Test void retiredActivityVersionIsRejectedByReplacePlan(){
        var retiredKey=new ActivityKeyVO("asas-komunikasi-ms",1);
        IActivityVersionRepository retiredRepo=new IActivityVersionRepository(){
            public Optional<ActivityVersionAggregate> findByKey(ActivityKeyVO query){return query.equals(retiredKey)?Optional.of(activity()):Optional.empty();}
            public boolean isRetired(ActivityKeyVO query){return query.equals(retiredKey);}
            public List<ActivityVersionAggregate> findAll(){return List.of();}
            public List<ActivitySummaryVO> findAllSummaries(String locale){return List.of();}
        };
        var svc=new CurriculumServiceImpl(new PlanDouble(),retiredRepo,Clock.fixed(now,ZoneOffset.UTC));
        assertEquals("VALIDATION_FAILED",assertThrows(BusinessException.class,()->svc.replacePlan(profile,0,List.of(retiredKey))).code());
    }
    private ActivityVersionAggregate activity(){
        String image="/content/demo/v1/a.svg",audio="/content/demo/v1/a.wav",hash="0".repeat(64);
        var choices=List.of(new ActivityChoiceVO("a","A",image,null),new ActivityChoiceVO("b","B",image,null),new ActivityChoiceVO("c","C",image,null));
        return new ActivityVersionAggregate(key,"Demo","SELECT_ONE",1,"en",List.of(new SelectItemEntity("one","Find.",audio,choices,"a")),
                List.of(new ContentResourceVO(image,hash,10,"image/svg+xml"),new ContentResourceVO(audio,hash,10,"audio/wav")),hash);
    }
    private static class PlanDouble implements IPlanRepository{
        LearningPlanAggregate current;int writes;
        public Optional<LearningPlanAggregate> findByStudent(StudentId student,boolean lock){return Optional.ofNullable(current);}
        public void appendRevision(LearningPlanAggregate next,long expected){assertEquals(current==null?0:current.version(),expected);current=next;writes++;}
    }
}
