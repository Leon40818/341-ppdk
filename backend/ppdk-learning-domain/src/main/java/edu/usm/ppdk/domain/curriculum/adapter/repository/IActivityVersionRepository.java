package edu.usm.ppdk.domain.curriculum.adapter.repository;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivitySummaryVO;
import java.util.List;
import java.util.Optional;

/** 业务只读版本入口；受控种子插入与冲突检测由基础设施导入流程负责。 */
public interface IActivityVersionRepository {
    Optional<ActivityVersionAggregate> findByKey(ActivityKeyVO key);
    default Optional<ActivityVersionAggregate> findByKeyAndLocale(ActivityKeyVO key, String locale) {
        return findByKey(key).filter(a -> a.locale().equals(locale));
    }
    default boolean isRetired(ActivityKeyVO key) {
        return false;
    }
    List<ActivityVersionAggregate> findAll();
    List<ActivitySummaryVO> findAllSummaries(String locale);
    default List<ActivitySummaryVO> findAllSummaries() {
        return findAllSummaries("en");
    }
}
