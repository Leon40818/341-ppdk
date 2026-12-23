package edu.usm.ppdk.domain.identity.service;

import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;

public interface IAuthenticationService {
    TeacherId authenticate(UsernameVO username, String password);
    Optional<TeacherAccountEntity> findTeacher(TeacherId id);
    void lockTeacherForPairing(TeacherId id);
}
