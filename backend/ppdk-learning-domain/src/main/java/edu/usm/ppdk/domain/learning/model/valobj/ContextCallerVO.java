package edu.usm.ppdk.domain.learning.model.valobj;

import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Objects;

/** Read-authorization caller projection for learning contexts (owner TEACHER vs bound PAIRED KIOSK). */
public record ContextCallerVO(SessionModeVO mode, TeacherId ownerTeacherId, ContextId boundContextId) {
    public ContextCallerVO {
        Objects.requireNonNull(mode);
        Objects.requireNonNull(ownerTeacherId);
    }

    public static ContextCallerVO teacher(TeacherId teacherId) {
        return new ContextCallerVO(SessionModeVO.TEACHER, teacherId, null);
    }

    public static ContextCallerVO kiosk(TeacherId deviceOwnerTeacherId, ContextId assignedContextId) {
        return new ContextCallerVO(SessionModeVO.KIOSK, deviceOwnerTeacherId, assignedContextId);
    }
}
