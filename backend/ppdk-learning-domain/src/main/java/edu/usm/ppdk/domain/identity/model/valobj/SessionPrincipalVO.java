package edu.usm.ppdk.domain.identity.model.valobj;

import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;

import java.time.Instant;
import java.util.UUID;

/** Generated strictly from a currently valid BrowserSessionAggregate without leaking credentials or CSRF secrets. */
public record SessionPrincipalVO(UUID sessionId, SessionModeVO mode, TeacherId teacherId,
                                 ClassroomDeviceId kioskDeviceId, Instant effectiveExpiry) {
}
