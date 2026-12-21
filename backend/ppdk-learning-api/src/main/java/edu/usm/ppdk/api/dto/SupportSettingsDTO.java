package edu.usm.ppdk.api.dto;
public record SupportSettingsDTO(int optionCount, boolean soundEnabled, boolean celebrationEnabled, String rewardKind, String language) {
    public SupportSettingsDTO {
        if (language == null) language = "en";
    }
    public SupportSettingsDTO(int optionCount, boolean soundEnabled, boolean celebrationEnabled, String rewardKind) {
        this(optionCount, soundEnabled, celebrationEnabled, rewardKind, "en");
    }
}
