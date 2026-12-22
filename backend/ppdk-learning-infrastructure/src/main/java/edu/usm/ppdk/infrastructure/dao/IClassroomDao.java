package edu.usm.ppdk.infrastructure.dao;

import edu.usm.ppdk.infrastructure.dao.po.ClassroomDevicePO;
import edu.usm.ppdk.infrastructure.dao.po.ClassroomDeviceWithStateRowPO;
import edu.usm.ppdk.infrastructure.dao.po.DeviceLiveStatePO;
import edu.usm.ppdk.infrastructure.dao.po.DevicePairingTokenPO;
import edu.usm.ppdk.infrastructure.dao.po.HelpRequestPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.time.Instant;
import java.util.List;

@Mapper
public interface IClassroomDao {
    ClassroomDevicePO findDeviceById(@Param("id") String id, @Param("lock") boolean lock);
    ClassroomDevicePO findPairedByBrowserDeviceId(@Param("deviceId") String deviceId, @Param("lock") boolean lock);
    ClassroomDevicePO findDeviceByCurrentContextId(@Param("contextId") String contextId, @Param("lock") boolean lock);
    ClassroomDevicePO findDeviceByCurrentStudentId(@Param("studentId") String studentId);
    List<ClassroomDeviceWithStateRowPO> listPairedWithStateByOwner(@Param("ownerTeacherId") String ownerTeacherId);
    ClassroomDeviceWithStateRowPO findWithStateById(@Param("id") String id);
    int countPairedByOwner(@Param("ownerTeacherId") String ownerTeacherId);
    int insertDevice(ClassroomDevicePO device);
    int updateDevice(@Param("device") ClassroomDevicePO device, @Param("expectedVersion") long expectedVersion);
    int touchDeviceLastSeenIfStale(@Param("id") String id, @Param("lastSeenAt") Instant lastSeenAt, @Param("staleBefore") Instant staleBefore);

    DevicePairingTokenPO findTokenByIdForUpdate(@Param("id") String id);
    DevicePairingTokenPO findTokenByHashForUpdate(@Param("tokenHash") String tokenHash);
    DevicePairingTokenPO findTokenByShortCodeHashForUpdate(@Param("shortCodeHash") String shortCodeHash);
    int insertToken(DevicePairingTokenPO token);
    int updateToken(DevicePairingTokenPO token);
    int deleteExpiredUnconsumedTokens(@Param("cutoff") Instant cutoff, @Param("limit") int limit);

    int upsertLiveState(DeviceLiveStatePO state);
    DeviceLiveStatePO findLiveStateByDeviceId(@Param("classroomDeviceId") String classroomDeviceId);
    int deleteLiveStateByDeviceId(@Param("classroomDeviceId") String classroomDeviceId);

    HelpRequestPO findHelpRequestById(@Param("id") String id, @Param("lock") boolean lock);
    HelpRequestPO findActiveHelpRequestByDeviceId(@Param("classroomDeviceId") String classroomDeviceId, @Param("lock") boolean lock);
    List<HelpRequestPO> listActiveHelpRequestsByOwner(@Param("ownerTeacherId") String ownerTeacherId);
    int insertHelpRequest(HelpRequestPO helpRequest);
    int updateHelpRequest(HelpRequestPO helpRequest);
    int deleteResolvedHelpRequests(@Param("cutoff") Instant cutoff, @Param("limit") int limit);
}
