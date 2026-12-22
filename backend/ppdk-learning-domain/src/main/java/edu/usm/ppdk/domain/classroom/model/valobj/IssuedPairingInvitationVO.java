package edu.usm.ppdk.domain.classroom.model.valobj;

import edu.usm.ppdk.domain.classroom.model.aggregate.DevicePairingTokenAggregate;
import java.util.Objects;

/** Ephemeral return value holding the once-only raw token and formatted 6-char short code alongside its hashed aggregate. */
public record IssuedPairingInvitationVO(
        DevicePairingTokenAggregate tokenAggregate,
        String rawToken,
        String formattedShortCode,
        String pairUrlPath) {
    public IssuedPairingInvitationVO {
        Objects.requireNonNull(tokenAggregate);
        Objects.requireNonNull(rawToken);
        Objects.requireNonNull(formattedShortCode);
        Objects.requireNonNull(pairUrlPath);
    }
}
