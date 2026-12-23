package edu.usm.ppdk.domain.classroom.adapter.repository;

import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLiveStateVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;

public interface IDeviceLiveStateRepository {
    void upsert(TeacherId ownerTeacherId, DeviceLiveStateVO state);
    Optional<DeviceLiveStateVO> findByDeviceId(ClassroomDeviceId deviceId);
    void deleteByDeviceId(ClassroomDeviceId deviceId);
}
