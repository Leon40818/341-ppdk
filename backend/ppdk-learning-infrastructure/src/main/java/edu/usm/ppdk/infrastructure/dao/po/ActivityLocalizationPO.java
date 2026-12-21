package edu.usm.ppdk.infrastructure.dao.po;

import java.time.Instant;

public record ActivityLocalizationPO(String activityId, int version, String locale, String title,
                                     String itemsJson, String resourcesJson, String digest, Instant createdAt) { }
