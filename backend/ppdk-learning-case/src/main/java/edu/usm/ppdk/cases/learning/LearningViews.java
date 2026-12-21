package edu.usm.ppdk.cases.learning;
import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.curriculum.ActivityViews;
import edu.usm.ppdk.domain.learning.model.aggregate.LearningContextAggregate;
import edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO;
public final class LearningViews {
    private LearningViews() { }
    public static ContextInfoResponseDTO context(LearningContextAggregate c) {
        var p=c.preparation();return new ContextInfoResponseDTO(c.id().value(),c.ownerTeacherId().value(),p.studentId().value(),p.planRevisionId(),p.expectedProfileVersion(),c.status().name(),c.bundle().bundleDigest(),c.createdAt(),c.activatedAt(),c.closedAt());
    }
    public static LearningBundleResponseDTO bundle(LearningBundleVO b) {
        var s=b.student();var settings=b.settings();
        return new LearningBundleResponseDTO(b.contextId().value(),b.bundleVersion(),b.bundleDigest(),new BundleStudentDTO(s.id().value(),s.alias(),s.avatarKey().name(),s.ownerTeacherId().value()),
                new SupportSettingsDTO(settings.optionCount(),settings.soundEnabled(),settings.celebrationEnabled(),settings.rewardKind().name(),settings.language()),b.planRevisionId(),b.activities().stream().map(ActivityViews::definition).toList());
    }
}
