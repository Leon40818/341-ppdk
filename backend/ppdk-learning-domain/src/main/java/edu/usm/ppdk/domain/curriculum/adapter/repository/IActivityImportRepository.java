package edu.usm.ppdk.domain.curriculum.adapter.repository;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import java.time.Instant;

/** 仅受控种子Case使用；业务内容查询仍走只读仓储。 */
public interface IActivityImportRepository {
    void insertImmutable(ActivityVersionAggregate activity, Instant now);
    void insertLocalizationImmutable(ActivityVersionAggregate localized, Instant now);
}
