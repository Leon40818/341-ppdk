package edu.usm.ppdk.domain.identity.adapter.repository;

import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Instant;
import java.util.Optional;

public interface ITeacherAccountRepository {
    Optional<TeacherAccountEntity> findByUsername(UsernameVO username);
    Optional<TeacherAccountEntity> findById(TeacherId id);
    void lockForPairing(TeacherId id);
    void insertSeed(TeacherAccountEntity account, Instant createdAt);
    void insertRegistered(TeacherAccountEntity account, Instant createdAt);
}
