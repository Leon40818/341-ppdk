package edu.usm.ppdk.domain.identity.service.impl;

import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.adapter.repository.ITeacherAccountRepository;
import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.domain.identity.service.ITeacherSeedService;
import edu.usm.ppdk.types.common.TeacherId;
import java.time.Clock;
import java.time.temporal.ChronoUnit;

public final class TeacherSeedServiceImpl implements ITeacherSeedService {
    private final ITeacherAccountRepository teachers;
    private final IPasswordPort passwords;
    private final Clock clock;

    public TeacherSeedServiceImpl(ITeacherAccountRepository teachers, IPasswordPort passwords, Clock clock) {
        this.teachers = teachers;
        this.passwords = passwords;
        this.clock = clock;
    }

    public void seedTeacher(TeacherId id, UsernameVO username, String rawPassword) {
        var existing = teachers.findByUsername(username);
        if (existing.isPresent()) {
            var account = existing.get();
            if (!account.id().equals(id) || !account.enabled() || !passwords.matches(rawPassword, account.passwordHash())) {
                throw new IllegalStateException("Existing seed account does not match configured seed inputs");
            }
            return;
        }
        String displayName = switch (username.value()) {
            case "demo-a" -> "Teacher Demo A";
            case "demo-b" -> "Teacher Demo B";
            default -> "";
        };
        teachers.insertSeed(new TeacherAccountEntity(id, username, displayName, passwords.encodeSeed(rawPassword), true),
                clock.instant().truncatedTo(ChronoUnit.MILLIS));
    }
}
