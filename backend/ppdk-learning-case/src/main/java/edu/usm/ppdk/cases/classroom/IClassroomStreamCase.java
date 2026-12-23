package edu.usm.ppdk.cases.classroom;

import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.api.dto.ClassroomEventDTO;
import edu.usm.ppdk.api.dto.StreamSubscriptionDTO;
import java.util.UUID;

public interface IClassroomStreamCase {
    interface Listener {
        void onTeacherEvent(UUID teacherId, ClassroomEventDTO event);
        void onKioskEvent(UUID classroomDeviceId, ClassroomEventDTO event);
        void onEvictSession(UUID sessionId);
        void onEvictDevice(UUID classroomDeviceId);
    }

    StreamSubscriptionDTO authorizeTeacherStream(CallerSecurityDTO caller);
    StreamSubscriptionDTO authorizeKioskStream(CallerSecurityDTO caller);
    AutoCloseable subscribe(Listener listener);
}
