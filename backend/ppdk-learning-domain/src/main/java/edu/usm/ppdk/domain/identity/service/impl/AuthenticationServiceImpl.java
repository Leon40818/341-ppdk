package edu.usm.ppdk.domain.identity.service.impl;

import edu.usm.ppdk.domain.identity.adapter.repository.ITeacherAccountRepository;
import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.domain.identity.service.IAuthenticationService;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.util.Optional;

public final class AuthenticationServiceImpl implements IAuthenticationService {
    private final ITeacherAccountRepository teachers;
    private final IPasswordPort passwords;

    public AuthenticationServiceImpl(ITeacherAccountRepository teachers, IPasswordPort passwords) {
        this.teachers = teachers;
        this.passwords = passwords;
    }

    public TeacherId authenticate(UsernameVO username, String password) {
        var account = teachers.findByUsername(username);
        String hash = account.filter(a -> a.enabled()).map(a -> a.passwordHash()).orElse(null);
        if (!passwords.matches(password, hash)) {
            throw new BusinessException("INVALID_CREDENTIALS", "Invalid credentials");
        }
        return account.orElseThrow().id();
    }

    public Optional<TeacherAccountEntity> findTeacher(TeacherId id) {
        return teachers.findById(id);
    }

    public void lockTeacherForPairing(TeacherId id) {
        teachers.lockForPairing(id);
    }
}
