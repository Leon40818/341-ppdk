package edu.usm.ppdk.infrastructure.adapter.port;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.domain.learning.adapter.port.ILearningBundlePort;
import edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity;
import edu.usm.ppdk.domain.learning.model.valobj.*;
import edu.usm.ppdk.types.common.*;
import edu.usm.ppdk.types.exception.BusinessException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** bundle使用完整原始活动，optionCount派生留执行端；摘要不包含bundleDigest自身。 */
public final class LearningBundlePort implements ILearningBundlePort {
    private final JsonMapper json = JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private final ActivityDefinitionCodec activities;
    private final ContentResourceVerifier resources;
    public LearningBundlePort(ActivityDefinitionCodec activities, ContentResourceVerifier resources) { this.activities = activities; this.resources = resources; }
    public String canonicalPrepare(PrepareContextCommandEntity c) {
        return json.writeValueAsString(new TreeMap<>(Map.of("contextId", c.contextId().value().toString(), "studentId", c.studentId().value().toString(),
                "planRevisionId", c.planRevisionId().toString(), "expectedProfileVersion", c.expectedProfileVersion(), "deviceId", c.deviceId().toString())));
    }
    public PrepareContextCommandEntity readPrepare(String text) {
        var map = object(json.readValue(text, Object.class));
        fields(map, "contextId", "studentId", "planRevisionId", "expectedProfileVersion", "deviceId");
        return new PrepareContextCommandEntity(new ContextId(uuid(map, "contextId")), new StudentId(uuid(map, "studentId")), uuid(map, "planRevisionId"),
                number(map, "expectedProfileVersion"), uuid(map, "deviceId"));
    }
    public LearningBundleVO freeze(PrepareContextCommandEntity command, OwnedStudentSnapshotVO profile, ExecutablePlanVO plan) {
        var student = new StudentDisplayVO(profile.id(), profile.alias(), profile.avatarKey(), profile.ownerTeacherId());
        var initial = new LearningBundleVO(command.contextId(), student, profile.settings(), plan.revisionId(), plan.activities(), "0".repeat(64));
        return new LearningBundleVO(initial.contextId(), initial.student(), initial.settings(), initial.planRevisionId(), initial.activities(), digest(initial, true));
    }
    public String write(LearningBundleVO value) {
        if (!digest(value, true).equals(value.bundleDigest())) throw new IllegalStateException("Bundle digest does not match snapshot");
        return json.writeValueAsString(body(value, true, true));
    }
    public LearningBundleVO read(String text) {
        var map = object(json.readValue(text, Object.class));
        fields(map, "contextId", "bundleVersion", "bundleDigest", "student", "settings", "planRevisionId", "activities");
        if (number(map, "bundleVersion") != 1) throw invalid();
        var student = object(map.get("student")); fields(student, "id", "alias", "avatarKey", "ownerTeacherId");
        var settings = object(map.get("settings"));
        boolean hasLanguage;
        if (settings.keySet().equals(Set.of("optionCount", "soundEnabled", "celebrationEnabled", "rewardKind", "language"))) {
            hasLanguage = true;
        } else if (settings.keySet().equals(Set.of("optionCount", "soundEnabled", "celebrationEnabled", "rewardKind"))) {
            hasLanguage = false;
        } else {
            throw invalid();
        }
        String language = hasLanguage ? text(settings, "language") : "en";
        var value = new LearningBundleVO(new ContextId(uuid(map, "contextId")),
                new StudentDisplayVO(new StudentId(uuid(student, "id")), text(student, "alias"), AvatarKeyVO.valueOf(text(student, "avatarKey")), new TeacherId(uuid(student, "ownerTeacherId"))),
                new SupportSettingsVO(Math.toIntExact(number(settings, "optionCount")), bool(settings, "soundEnabled"), bool(settings, "celebrationEnabled"), RewardKindVO.valueOf(text(settings, "rewardKind")), language),
                uuid(map, "planRevisionId"), array(map.get("activities")).stream().map(a -> activities.read(json.writeValueAsString(a))).toList(), text(map, "bundleDigest"));
        if (!digest(value, hasLanguage).equals(value.bundleDigest())) throw invalid();
        return value;
    }
    public void verifyActivities(List<ActivityVersionAggregate> values) { values.forEach(resources::verify); }
    public void verifyResources(LearningBundleVO value) { verifyActivities(value.activities()); }
    private String digest(LearningBundleVO value, boolean includeLanguage) {
        return ActivityDefinitionCodec.sha256(json.writeValueAsString(body(value, false, includeLanguage)).getBytes(StandardCharsets.UTF_8));
    }
    private Map<String, Object> body(LearningBundleVO value, boolean includeDigest, boolean includeLanguage) {
        var map = new TreeMap<String, Object>(); var student = value.student(); var settings = value.settings();
        map.put("contextId", value.contextId().value().toString()); map.put("bundleVersion", 1);
        if (includeDigest) map.put("bundleDigest", value.bundleDigest());
        map.put("student", new TreeMap<>(Map.of("id", student.id().value().toString(), "alias", student.alias(), "avatarKey", student.avatarKey().name(), "ownerTeacherId", student.ownerTeacherId().value().toString())));
        var settingsMap = new TreeMap<String, Object>();
        settingsMap.put("optionCount", settings.optionCount());
        settingsMap.put("soundEnabled", settings.soundEnabled());
        settingsMap.put("celebrationEnabled", settings.celebrationEnabled());
        settingsMap.put("rewardKind", settings.rewardKind().name());
        if (includeLanguage) {
            settingsMap.put("language", settings.language());
        }
        map.put("settings", settingsMap);
        map.put("planRevisionId", value.planRevisionId().toString());
        map.put("activities", value.activities().stream().map(a -> json.readValue(activities.write(a), Map.class)).toList());
        return map;
    }
    private static Map<?, ?> object(Object value) { if (!(value instanceof Map<?, ?> map)) throw invalid(); return map; }
    private static List<?> array(Object value) { if (!(value instanceof List<?> list)) throw invalid(); return list; }
    private static void fields(Map<?, ?> map, String... names) { if (!map.keySet().equals(Set.of(names))) throw invalid(); }
    private static String text(Map<?, ?> map, String key) { if (!(map.get(key) instanceof String text)) throw invalid(); return text; }
    private static long number(Map<?, ?> map, String key) {
        Object value = map.get(key); if (!(value instanceof Integer || value instanceof Long)) throw invalid(); return ((Number)value).longValue();
    }
    private static boolean bool(Map<?, ?> map, String key) { if (!(map.get(key) instanceof Boolean b)) throw invalid(); return b; }
    private static UUID uuid(Map<?, ?> map, String key) {
        String text = text(map, key); var id = UUID.fromString(text); if (!id.toString().equals(text)) throw invalid(); return id;
    }
    private static BusinessException invalid() { return BusinessException.invalid("bundle", "Invalid frozen bundle or canonical preparation"); }
}
