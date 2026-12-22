package edu.usm.ppdk.domain.classroom.adapter.repository;

import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

public interface IHelpRequestRepository {
    Optional<HelpRequestAggregate> findById(HelpRequestId id, boolean lock);
    Optional<HelpRequestAggregate> findActiveByDeviceId(ClassroomDeviceId deviceId, boolean lock);
    List<HelpRequestAggregate> listActiveByOwner(TeacherId ownerTeacherId);
    void insert(HelpRequestAggregate helpRequest);
    void update(HelpRequestAggregate helpRequest);
    int deleteResolvedBefore(Instant cutoff, int limit);
}
