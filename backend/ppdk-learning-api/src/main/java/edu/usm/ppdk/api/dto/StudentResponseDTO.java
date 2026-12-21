package edu.usm.ppdk.api.dto;
import java.time.Instant;
import java.util.UUID;
public record StudentResponseDTO(UUID id, UUID ownerTeacherId, String alias, String avatarKey,
                                 SupportSettingsDTO settings, boolean archived, long version,
                                 Instant lastActivityAt) {
    public StudentResponseDTO(UUID id, UUID ownerTeacherId, String alias, String avatarKey,
                              SupportSettingsDTO settings, boolean archived, long version) {
        this(id, ownerTeacherId, alias, avatarKey, settings, archived, version, null);
    }
}
