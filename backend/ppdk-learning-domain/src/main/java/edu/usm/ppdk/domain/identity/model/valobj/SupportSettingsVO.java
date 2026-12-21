package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.exception.BusinessException;

/** 完整设置值，替换时不与旧对象作字段合并。 */
public record SupportSettingsVO(int optionCount, boolean soundEnabled,
                                boolean celebrationEnabled, RewardKindVO rewardKind, String language) {
    public SupportSettingsVO {
        if (optionCount != 2 && optionCount != 3) {
            throw BusinessException.invalid("settings.optionCount", "Option count must be 2 or 3");
        }
        if (rewardKind == null) {
            throw BusinessException.invalid("settings.rewardKind", "Reward kind is required");
        }
        if (!"en".equals(language) && !"ms".equals(language)) {
            throw BusinessException.invalid("settings.language", "Language must be 'en' or 'ms'");
        }
    }

    public SupportSettingsVO(int optionCount, boolean soundEnabled,
                             boolean celebrationEnabled, RewardKindVO rewardKind) {
        this(optionCount, soundEnabled, celebrationEnabled, rewardKind, "en");
    }
}
