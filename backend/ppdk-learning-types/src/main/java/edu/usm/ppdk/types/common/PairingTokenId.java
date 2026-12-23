package edu.usm.ppdk.types.common;

import java.util.Objects;
import java.util.UUID;

/** Short-lived single-use classroom tablet pairing token identity. */
public record PairingTokenId(UUID value) {
    public PairingTokenId {
        Objects.requireNonNull(value, "Pairing token ID is required");
    }
}
