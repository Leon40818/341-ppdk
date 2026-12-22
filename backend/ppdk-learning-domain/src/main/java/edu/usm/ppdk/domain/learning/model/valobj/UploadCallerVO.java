package edu.usm.ppdk.domain.learning.model.valobj;

import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/** Upload-authorization caller projection enforcing owner TEACHER or BR-41 PAIRED KIOSK upload retention. */
public record UploadCallerVO(SessionModeVO mode, TeacherId ownerTeacherId, UUID pairedDeviceId, Instant devicePairedAt) {
    public UploadCallerVO {
        Objects.requireNonNull(mode);
        Objects.requireNonNull(ownerTeacherId);
        if (mode == SessionModeVO.KIOSK && (pairedDeviceId == null || devicePairedAt == null)) {
            throw new IllegalArgumentException("Kiosk upload caller requires pairedDeviceId and devicePairedAt");
        }
    }

    public static UploadCallerVO teacher(TeacherId teacherId) {
        return new UploadCallerVO(SessionModeVO.TEACHER, teacherId, null, null);
    }

    public static UploadCallerVO kiosk(TeacherId deviceOwnerTeacherId, UUID pairedDeviceId, Instant devicePairedAt) {
        return new UploadCallerVO(SessionModeVO.KIOSK, deviceOwnerTeacherId, pairedDeviceId, devicePairedAt);
    }
}
