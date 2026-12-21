package edu.usm.ppdk.domain.identity.service;

import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.DisplayNameVO;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;

public interface ITeacherRegistrationService {
    String TEACHER_REGISTRATION_KEY = "TEACHER_REGISTRATION_KEY";

    void validateRegistrationCredentials(String registrationKey, String rawPassword);

    /** Verifies live system_secret, pre-checks username uniqueness, and computes {bcrypt} cost-12 hash outside write TX. */
    String verifySecretAndHashPassword(String registrationKey, UsernameVO username, String rawPassword);

    /** Persists a newly registered teacher inside the caller's write transaction. */
    TeacherAccountEntity createAccount(UsernameVO username, DisplayNameVO displayName, String passwordHash);

    /** Inserts initial {bcrypt} cost-12 registration secret if absent without overwriting live-rotated secrets. */
    boolean seedRegistrationSecretIfAbsent(String rawSecret);
}
