package edu.usm.ppdk.domain.identity.service.impl;

import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.domain.identity.adapter.repository.ITeacherAccountRepository;
import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.DisplayNameVO;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.domain.identity.service.ITeacherRegistrationService;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

public final class TeacherRegistrationServiceImpl implements ITeacherRegistrationService {
    private final ITeacherAccountRepository teachers;
    private final ISystemSecretRepository systemSecrets;
    private final IPasswordPort passwords;
    private final Clock clock;

    public TeacherRegistrationServiceImpl(ITeacherAccountRepository teachers, ISystemSecretRepository systemSecrets,
                                          IPasswordPort passwords, Clock clock) {
        this.teachers = Objects.requireNonNull(teachers);
        this.systemSecrets = Objects.requireNonNull(systemSecrets);
        this.passwords = Objects.requireNonNull(passwords);
        this.clock = Objects.requireNonNull(clock);
    }

    @Override
    public void validateRegistrationCredentials(String registrationKey, String rawPassword) {
        if (!isValidUtf8WithoutNul(registrationKey)) {
            throw BusinessException.invalid("registrationKey", "Registration key must contain valid text");
        }
        int keyPoints = registrationKey.codePointCount(0, registrationKey.length());
        if (keyPoints < 1 || keyPoints > 256) {
            throw BusinessException.invalid("registrationKey", "Registration key must contain 1 to 256 characters");
        }
        if (!isValidUtf8WithoutNul(rawPassword)) {
            throw BusinessException.invalid("password", "Password must contain valid text");
        }
        int passwordPoints = rawPassword.codePointCount(0, rawPassword.length());
        int passwordBytes = rawPassword.getBytes(StandardCharsets.UTF_8).length;
        if (passwordPoints < 8 || passwordPoints > 72 || passwordBytes < 8 || passwordBytes > 72) {
            throw BusinessException.invalid("password", "Password must contain 8 to 72 characters and UTF-8 bytes");
        }
    }

    @Override
    public String verifySecretAndHashPassword(String registrationKey, UsernameVO username, String rawPassword) {
        String storedHash = systemSecrets.findSecretHash(TEACHER_REGISTRATION_KEY).orElse(null);
        if (!passwords.matchesSecret(registrationKey, storedHash)) {
            throw new BusinessException("INVALID_REGISTRATION_SECRET", "Invalid registration secret");
        }
        if (teachers.findByUsername(username).isPresent()) {
            throw new BusinessException("USERNAME_TAKEN", "Username is already taken");
        }
        return passwords.encodeSeed(rawPassword);
    }

    @Override
    public TeacherAccountEntity createAccount(UsernameVO username, DisplayNameVO displayName, String passwordHash) {
        var account = new TeacherAccountEntity(new TeacherId(UUID.randomUUID()), username, displayName.value(), passwordHash, true);
        teachers.insertRegistered(account, clock.instant().truncatedTo(ChronoUnit.MILLIS));
        return account;
    }

    @Override
    public boolean seedRegistrationSecretIfAbsent(String rawSecret) {
        if (rawSecret == null || rawSecret.isBlank()) {
            return false;
        }
        if (systemSecrets.findSecretHash(TEACHER_REGISTRATION_KEY).isPresent()) {
            return false;
        }
        String hash = passwords.encodeSeed(rawSecret);
        return systemSecrets.insertIfAbsent(TEACHER_REGISTRATION_KEY, hash, clock.instant().truncatedTo(ChronoUnit.MILLIS));
    }

    private static boolean isValidUtf8WithoutNul(String value) {
        if (value == null) return false;
        for (int i = 0; i < value.length(); i++) {
            char ch = value.charAt(i);
            if (Character.isHighSurrogate(ch)) {
                if (++i == value.length() || !Character.isLowSurrogate(value.charAt(i))) return false;
            } else if (ch == 0 || Character.isLowSurrogate(ch)) {
                return false;
            }
        }
        return true;
    }
}
