package edu.usm.ppdk.cases.classroom;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.*;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

public final class ClassroomViews {
    private ClassroomViews() { }

    public static DeviceLiveStateResponseDTO liveState(DeviceLiveStateVO s) {
        if (s == null) return null;
        LiveStageMirrorDTO stage = null;
        if (s.stage() != null) {
            var st = s.stage();
            stage = new LiveStageMirrorDTO(
                    st.selectedChoiceId(),
                    st.orderedChoiceIds(),
                    st.helpStep(),
                    st.hinted(),
                    st.demonstrated(),
                    st.terminal(),
                    st.feedbackKind().name(),
                    st.blockReason().name(),
                    st.soundEnabled(),
                    st.paused());
        }
        Map<String, String> planStates = null;
        if (s.planActivityStates() != null) {
            var mapped = new LinkedHashMap<String, String>();
            s.planActivityStates().forEach((k, v) -> mapped.put(k, v.name()));
            planStates = mapped;
        }
        ResultMirrorSummaryDTO result = null;
        if (s.resultSummary() != null) {
            var r = s.resultSummary();
            result = new ResultMirrorSummaryDTO(r.state(), r.rewardKind(), r.skippedItems(), r.resting());
        }
        return new DeviceLiveStateResponseDTO(
                s.classroomDeviceId().value(),
                s.screen().name(),
                s.contextId() == null ? null : s.contextId().value(),
                s.activityId(),
                s.activityVersion(),
                s.attemptId(),
                s.itemIndex(),
                s.itemCount(),
                s.displaySeed(),
                stage,
                planStates,
                result,
                s.lastInteractionAt(),
                s.updatedAt());
    }

    public static HelpRequestResponseDTO helpRequest(HelpRequestAggregate h, String deviceLabel, String studentAlias) {
        if (h == null) return null;
        return new HelpRequestResponseDTO(
                h.id().value(),
                h.classroomDeviceId().value(),
                deviceLabel,
                h.contextId() == null ? null : h.contextId().value(),
                h.studentId() == null ? null : h.studentId().value(),
                studentAlias,
                h.status().name(),
                h.reason().wire(),
                h.requestedAt(),
                h.acknowledgedAt(),
                h.resolvedAt(),
                h.studentResumedAt());
    }

    public static ClassroomDeviceResponseDTO device(
            ClassroomDeviceWithStateVO row,
            OwnedStudentSnapshotVO student,
            LearningContextAggregate context,
            HelpRequestAggregate openHelp,
            Instant now) {
        ClassroomDeviceAggregate d = row.device();
        AssignedStudentSummaryDTO studentDto = student == null
                ? null
                : new AssignedStudentSummaryDTO(
                student.id().value(),
                student.alias(),
                student.avatarKey().name(),
                student.settings().language());
        AssignedContextSummaryDTO contextDto = context == null
                ? null
                : new AssignedContextSummaryDTO(
                context.id().value(),
                context.status().name(),
                context.bundle().bundleDigest(),
                context.bundle().activities().size(),
                context.createdAt(),
                context.activatedAt());
        String studentAlias = student != null
                ? student.alias()
                : (context != null ? context.bundle().student().alias() : null);
        return new ClassroomDeviceResponseDTO(
                d.id().value(),
                d.ownerTeacherId().value(),
                d.deviceId(),
                d.label().value(),
                d.status().name(),
                d.isOnlineAt(row.effectiveLastSeenAt(), now),
                d.pairedAt(),
                row.effectiveLastSeenAt(),
                d.releaseRequestedAt(),
                d.version(),
                studentDto,
                contextDto,
                liveState(row.liveState()),
                helpRequest(openHelp, d.label().value(), studentAlias));
    }

    public static KioskStateResponseDTO kioskState(
            ClassroomDeviceAggregate d,
            LearningContextAggregate context,
            HelpRequestAggregate activeHelp,
            Instant now) {
        String alias = context == null ? null : context.bundle().student().alias();
        return new KioskStateResponseDTO(
                d.id().value(),
                d.ownerTeacherId().value(),
                d.deviceId(),
                d.label().value(),
                context == null ? null : context.id().value(),
                context == null ? null : context.status().name(),
                context == null ? null : context.bundle().bundleDigest(),
                alias,
                d.releaseRequestedAt() != null,
                d.releaseRequestedAt(),
                helpRequest(activeHelp, d.label().value(), alias),
                now);
    }
}
