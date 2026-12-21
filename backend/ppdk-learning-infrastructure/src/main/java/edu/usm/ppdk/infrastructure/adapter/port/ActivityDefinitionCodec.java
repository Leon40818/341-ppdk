package edu.usm.ppdk.infrastructure.adapter.port;

import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.entity.ActivityItemEntity;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ContentResourceVO;
import edu.usm.ppdk.types.exception.BusinessException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/** JSON 属于适配层；数字不作字符串/小数转换，未知字段和重复键均拒绝。 */
public final class ActivityDefinitionCodec {
    private final JsonMapper json = JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();
    private final ActivityItemCodecRegistry itemCodecs;

    public ActivityDefinitionCodec() {
        this(ActivityItemCodecRegistry.defaults());
    }

    public ActivityDefinitionCodec(ActivityItemCodecRegistry itemCodecs) {
        this.itemCodecs = Objects.requireNonNull(itemCodecs, "itemCodecs is required");
    }

    public ActivityVersionAggregate read(String source) {
        Map<?, ?> data = json.readValue(source, Map.class);
        ActivityItemCodecRegistry.fields(data,
                Set.of("id", "version", "title", "type", "schemaVersion", "locale", "itemCount", "digest", "items", "resources"),
                Set.of());
        List<ActivityItemEntity> items = new ArrayList<>();
        for (Object entry : ActivityItemCodecRegistry.array(data, "items")) {
            items.add(itemCodecs.read(ActivityItemCodecRegistry.object(entry)));
        }
        List<ContentResourceVO> resources = new ArrayList<>();
        for (Object entry : ActivityItemCodecRegistry.array(data, "resources")) {
            var resource = ActivityItemCodecRegistry.object(entry);
            ActivityItemCodecRegistry.fields(resource, Set.of("url", "sha256", "bytes", "mediaType"), Set.of());
            resources.add(new ContentResourceVO(
                    ActivityItemCodecRegistry.text(resource, "url"),
                    ActivityItemCodecRegistry.text(resource, "sha256"),
                    integer(resource, "bytes"),
                    ActivityItemCodecRegistry.text(resource, "mediaType")));
        }
        var activity = new ActivityVersionAggregate(
                new ActivityKeyVO(ActivityItemCodecRegistry.text(data, "id"), integer(data, "version")),
                ActivityItemCodecRegistry.text(data, "title"),
                ActivityItemCodecRegistry.text(data, "type"),
                integer(data, "schemaVersion"),
                ActivityItemCodecRegistry.text(data, "locale"),
                items, resources,
                ActivityItemCodecRegistry.text(data, "digest"));
        if (integer(data, "itemCount") != activity.itemCount() || !digest(activity).equals(activity.digest())) {
            throw BusinessException.invalid("digest", "Activity item count or digest does not match canonical content");
        }
        return activity;
    }

    public String write(ActivityVersionAggregate activity) {
        return json.writeValueAsString(definition(activity, true));
    }

    public String writeItemsJson(ActivityVersionAggregate activity) {
        return json.writeValueAsString(activity.items().stream().map(itemCodecs::write).toList());
    }

    public String writeResourcesJson(ActivityVersionAggregate activity) {
        return json.writeValueAsString(activity.resources().stream().sorted(Comparator.comparing(ContentResourceVO::url))
                .map(resource -> new TreeMap<String, Object>(Map.of("url", resource.url(), "sha256", resource.sha256(),
                        "bytes", resource.bytes(), "mediaType", resource.mediaType()))).toList());
    }

    public String digest(ActivityVersionAggregate activity) {
        return sha256(json.writeValueAsString(definition(activity, false)).getBytes(StandardCharsets.UTF_8));
    }

    public static String sha256(byte[] value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is unavailable", impossible);
        }
    }

    private Map<String, Object> definition(ActivityVersionAggregate activity, boolean includeDigest) {
        var data = new TreeMap<String, Object>();
        data.put("id", activity.key().id());
        data.put("version", activity.key().version());
        data.put("title", activity.title());
        data.put("type", activity.type());
        data.put("schemaVersion", activity.schemaVersion());
        data.put("locale", activity.locale());
        data.put("itemCount", activity.itemCount());
        if (includeDigest) data.put("digest", activity.digest());
        data.put("items", activity.items().stream().map(itemCodecs::write).toList());
        data.put("resources", activity.resources().stream().sorted(Comparator.comparing(ContentResourceVO::url))
                .map(resource -> new TreeMap<String, Object>(Map.of("url", resource.url(), "sha256", resource.sha256(),
                        "bytes", resource.bytes(), "mediaType", resource.mediaType()))).toList());
        return data;
    }

    private static int integer(Map<?, ?> data, String key) {
        if (!(data.get(key) instanceof Integer value)) throw ActivityItemCodecRegistry.invalid();
        return value;
    }
}
