package edu.usm.ppdk.infrastructure.dao;

import edu.usm.ppdk.infrastructure.dao.po.ActivityLocalizationPO;
import edu.usm.ppdk.infrastructure.dao.po.ActivitySummaryPO;
import edu.usm.ppdk.infrastructure.dao.po.ActivityVersionPO;
import edu.usm.ppdk.infrastructure.dao.po.PlanRowPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.time.Instant;
import java.util.List;

@Mapper
public interface ICurriculumDao {
    ActivityVersionPO findActivity(@Param("id") String id, @Param("version") int version);
    ActivityVersionPO findLocalizedActivity(@Param("id") String id, @Param("version") int version, @Param("locale") String locale);
    String findCatalogStatus(@Param("id") String id, @Param("version") int version);
    List<ActivityVersionPO> listActivities();
    List<ActivitySummaryPO> listActivitySummaries(@Param("locale") String locale);
    int insertActivity(ActivityVersionPO activity);
    int insertLocalization(ActivityLocalizationPO localization);
    List<PlanRowPO> readPlan(@Param("student") String student, @Param("lock") boolean lock);
    int insertPlan(@Param("id") String id, @Param("student") String student, @Param("now") Instant now);
    int insertRevision(@Param("id") String id, @Param("plan") String plan, @Param("number") long number, @Param("now") Instant now);
    int insertEntry(@Param("revision") String revision, @Param("position") int position, @Param("activity") String activity, @Param("version") int version);
    int pointRevision(@Param("plan") String plan, @Param("revision") String revision,
                      @Param("expected") long expected, @Param("next") long next, @Param("now") Instant now);
}
