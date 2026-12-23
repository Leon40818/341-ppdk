package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.classroom.adapter.repository.IDeviceLiveStateRepository;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLiveStateVO;
import edu.usm.ppdk.infrastructure.dao.IClassroomDao;
import edu.usm.ppdk.infrastructure.dao.RepositoryCalls;
import edu.usm.ppdk.infrastructure.dao.po.DeviceLiveStatePO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;

public final class DeviceLiveStateRepository implements IDeviceLiveStateRepository {
    private final IClassroomDao dao;

    public DeviceLiveStateRepository(IClassroomDao dao) {
        this.dao = dao;
    }

    public void upsert(TeacherId ownerTeacherId, DeviceLiveStateVO state) {
        String stateJson = DeviceLiveStateCodec.encodeStateJson(state);
        var po = new DeviceLiveStatePO(
                state.classroomDeviceId().value().toString(),
                ownerTeacherId.value().toString(),
                state.screen().name(),
                state.contextId() == null ? null : state.contextId().value().toString(),
                state.activityId(),
                state.activityVersion(),
                state.attemptId() == null ? null : state.attemptId().toString(),
                state.itemIndex(),
                state.itemCount(),
                stateJson,
                state.lastInteractionAt(),
                state.updatedAt());
        RepositoryCalls.run(() -> dao.upsertLiveState(po));
    }

    public Optional<DeviceLiveStateVO> findByDeviceId(ClassroomDeviceId deviceId) {
        return Optional.ofNullable(RepositoryCalls.run(() -> dao.findLiveStateByDeviceId(deviceId.value().toString())))
                .map(p -> DeviceLiveStateCodec.decode(
                        p.classroomDeviceId(), p.screen(), p.contextId(), p.activityId(), p.activityVersion(),
                        p.attemptId(), p.itemIndex(), p.itemCount(), p.stateJson(),
                        p.lastInteractionAt(), p.updatedAt()));
    }

    public void deleteByDeviceId(ClassroomDeviceId deviceId) {
        RepositoryCalls.run(() -> dao.deleteLiveStateByDeviceId(deviceId.value().toString()));
    }
}
