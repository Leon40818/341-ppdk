package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

/** total仅用于单statement分页；空页的LEFT JOIN哨兵允许其他列为空。 */
public record StudentProfilePO(String id, String ownerTeacherId, String alias, String avatarKey,
                                Integer optionCount, Boolean soundEnabled, Boolean celebrationEnabled,
                                String rewardKind, String language, Instant archivedAt, Long version, Instant createdAt,
                                Instant updatedAt, Instant lastActivityAt, Long total) { }
