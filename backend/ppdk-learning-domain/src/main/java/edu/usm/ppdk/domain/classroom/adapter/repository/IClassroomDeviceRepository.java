package edu.usm.ppdk.domain.classroom.adapter.repository;

import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceWithStateVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface IClassroomDeviceRepository {
    Optional<ClassroomDeviceAggregate> findById(ClassroomDeviceId id, boolean lock);
    Optional<ClassroomDeviceAggregate> findPairedByBrowserDeviceId(UUID browserDeviceId, boolean lock);
    Optional<ClassroomDeviceAggregate> findByCurrentContextId(ContextId contextId, boolean lock);
    Optional<ClassroomDeviceAggregate> findByCurrentStudentId(StudentId studentId);
    List<ClassroomDeviceWithStateVO> listPairedWithStateByOwner(TeacherId ownerTeacherId);
    Optional<ClassroomDeviceWithStateVO> findWithStateById(ClassroomDeviceId id);
    int countPairedByOwner(TeacherId ownerTeacherId);
    void insert(ClassroomDeviceAggregate device);
    void update(ClassroomDeviceAggregate before, ClassroomDeviceAggregate after);
    void touchLastSeenIfStale(ClassroomDeviceId id, Instant now, Instant staleBefore);
}
