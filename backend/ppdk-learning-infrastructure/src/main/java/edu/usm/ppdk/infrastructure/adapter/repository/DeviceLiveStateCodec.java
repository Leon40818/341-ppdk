package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLiveStateVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceScreenVO;
import edu.usm.ppdk.domain.classroom.model.valobj.LiveStageMirrorVO;
import edu.usm.ppdk.domain.classroom.model.valobj.PlanActivityStatusVO;
import edu.usm.ppdk.domain.classroom.model.valobj.ResultMirrorSummaryVO;
import edu.usm.ppdk.domain.classroom.model.valobj.StageBlockReasonVO;
import edu.usm.ppdk.domain.classroom.model.valobj.StageFeedbackKindVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.exception.BusinessException;
import tools.jackson.databind.json.JsonMapper;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class DeviceLiveStateCodec {
    private static final int MAX_STATE_JSON_BYTES = 4096;
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private DeviceLiveStateCodec() { }

    static String encodeStateJson(DeviceLiveStateVO state) {
        var root = new LinkedHashMap<String, Object>();
        if (state.displaySeed() != null) {
            root.put("displaySeed", state.displaySeed());
        }
        if (state.stage() != null) {
            var s = state.stage();
            var stageMap = new LinkedHashMap<String, Object>();
            stageMap.put("selectedChoiceId", s.selectedChoiceId());
            stageMap.put("orderedChoiceIds", s.orderedChoiceIds());
            stageMap.put("helpStep", s.helpStep());
            stageMap.put("hinted", s.hinted());
            stageMap.put("demonstrated", s.demonstrated());
            stageMap.put("terminal", s.terminal());
            stageMap.put("feedbackKind", s.feedbackKind().name());
            stageMap.put("blockReason", s.blockReason().name());
            stageMap.put("soundEnabled", s.soundEnabled());
            stageMap.put("paused", s.paused());
            root.put("stage", stageMap);
        }
        if (state.planActivityStates() != null) {
            var plans = new LinkedHashMap<String, String>();
            state.planActivityStates().forEach((k, v) -> plans.put(k, v.name()));
            root.put("planActivityStates", plans);
        }
        if (state.resultSummary() != null) {
            var r = state.resultSummary();
            var resMap = new LinkedHashMap<String, Object>();
            resMap.put("state", r.state());
            resMap.put("rewardKind", r.rewardKind());
            resMap.put("skippedItems", r.skippedItems());
            resMap.put("resting", r.resting());
            root.put("resultSummary", resMap);
        }
        String encoded = JSON.writeValueAsString(root);
        if (encoded.getBytes(StandardCharsets.UTF_8).length > MAX_STATE_JSON_BYTES) {
            throw BusinessException.invalid("$", "Device live state exceeds 4096-byte JSON cap");
        }
        return encoded;
    }

    @SuppressWarnings("unchecked")
    static DeviceLiveStateVO decode(
            String classroomDeviceId,
            String screen,
            String contextId,
            String activityId,
            Integer activityVersion,
            String attemptId,
            Integer itemIndex,
            Integer itemCount,
            String stateJson,
            Instant lastInteractionAt,
            Instant updatedAt) {
        Map<String, Object> root = stateJson == null || stateJson.isBlank()
                ? Map.of()
                : JSON.readValue(stateJson, Map.class);
        String displaySeed = (String) root.get("displaySeed");
        LiveStageMirrorVO stage = null;
        if (root.get("stage") instanceof Map<?, ?> sm) {
            List<String> ordered = sm.get("orderedChoiceIds") instanceof List<?> list
                    ? list.stream().map(Object::toString).toList()
                    : List.of();
            stage = new LiveStageMirrorVO(
                    (String) sm.get("selectedChoiceId"),
                    ordered,
                    ((Number) sm.get("helpStep")).intValue(),
                    Boolean.TRUE.equals(sm.get("hinted")),
                    Boolean.TRUE.equals(sm.get("demonstrated")),
                    Boolean.TRUE.equals(sm.get("terminal")),
                    StageFeedbackKindVO.valueOf(sm.get("feedbackKind").toString()),
                    StageBlockReasonVO.valueOf(sm.get("blockReason").toString()),
                    Boolean.TRUE.equals(sm.get("soundEnabled")),
                    Boolean.TRUE.equals(sm.get("paused")));
        }
        Map<String, PlanActivityStatusVO> planStates = null;
        if (root.get("planActivityStates") instanceof Map<?, ?> pm) {
            planStates = new LinkedHashMap<>();
            for (var entry : pm.entrySet()) {
                planStates.put(entry.getKey().toString(), PlanActivityStatusVO.valueOf(entry.getValue().toString()));
            }
        }
        ResultMirrorSummaryVO resultSummary = null;
        if (root.get("resultSummary") instanceof Map<?, ?> rm) {
            resultSummary = new ResultMirrorSummaryVO(
                    rm.get("state").toString(),
                    rm.get("rewardKind") == null ? null : rm.get("rewardKind").toString(),
                    ((Number) rm.get("skippedItems")).intValue(),
                    Boolean.TRUE.equals(rm.get("resting")));
        }
        return new DeviceLiveStateVO(
                new ClassroomDeviceId(UUID.fromString(classroomDeviceId)),
                DeviceScreenVO.valueOf(screen),
                contextId == null ? null : new ContextId(UUID.fromString(contextId)),
                activityId,
                activityVersion,
                attemptId == null ? null : UUID.fromString(attemptId),
                itemIndex,
                itemCount,
                displaySeed,
                stage,
                planStates,
                resultSummary,
                lastInteractionAt,
                updatedAt);
    }
}
