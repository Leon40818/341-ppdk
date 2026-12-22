package edu.usm.ppdk.domain.identity.service;

import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionRotationVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Duration;
import java.util.Optional;
import java.util.Set;

public interface ISessionService {
    Optional<BrowserSessionAggregate> current(String hash, boolean lock);
    BrowserSessionAggregate require(String hash, String csrf, Set<SessionModeVO> roles, boolean write, boolean login);
    BrowserSessionAggregate requireUnlocked(String hash, String csrf, Set<SessionModeVO> roles, boolean checkCsrf, boolean login);
    SessionRotationVO createAnonymous();
    void revoke(BrowserSessionAggregate lockedSession);
    SessionRotationVO rotateToTeacher(BrowserSessionAggregate lockedSession, TeacherId teacher);
    SessionRotationVO rotateToKiosk(BrowserSessionAggregate lockedSession, ClassroomDeviceId kioskDeviceId);
    void recordSuccessfulRequest(BrowserSessionAggregate session);
    int revokeActiveKioskSessions(ClassroomDeviceId kioskDeviceId);
    int purgeStaleSessions(Duration retention, int batchSize);
}
