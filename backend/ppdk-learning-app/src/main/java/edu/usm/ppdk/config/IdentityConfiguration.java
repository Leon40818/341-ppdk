package edu.usm.ppdk.config;

import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.domain.identity.adapter.port.IPasswordPort;
import edu.usm.ppdk.domain.identity.adapter.repository.IBrowserSessionRepository;
import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.domain.identity.adapter.repository.ITeacherAccountRepository;
import edu.usm.ppdk.domain.identity.service.impl.AuthenticationServiceImpl;
import edu.usm.ppdk.domain.identity.service.impl.SessionServiceImpl;
import edu.usm.ppdk.domain.identity.service.impl.LoginAttemptLimiter;
import edu.usm.ppdk.domain.identity.service.impl.TeacherRegistrationServiceImpl;
import edu.usm.ppdk.domain.identity.service.impl.TeacherSeedServiceImpl;
import edu.usm.ppdk.infrastructure.adapter.port.CredentialPort;
import edu.usm.ppdk.infrastructure.adapter.port.PasswordPort;
import edu.usm.ppdk.infrastructure.adapter.repository.BrowserSessionRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.HotReloadSystemSecretRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.SystemSecretRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.TeacherAccountRepository;
import edu.usm.ppdk.infrastructure.dao.IIdentityDao;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;

@Configuration(proxyBeanMethods = false)
@Profile("db")
public class IdentityConfiguration {
    @Bean public Clock serverClock() { return Clock.systemUTC(); }
    @Bean public ICredentialPort credentialPort() { return new CredentialPort(); }
    @Bean public IPasswordPort passwordPort() { return new PasswordPort(); }
    @Bean public IBrowserSessionRepository browserSessions(IIdentityDao dao) { return new BrowserSessionRepository(dao); }
    @Bean public ITeacherAccountRepository teacherAccounts(IIdentityDao dao) { return new TeacherAccountRepository(dao); }
    @Bean public ISystemSecretRepository systemSecrets(IIdentityDao dao, Clock clock, Environment environment) {
        ISystemSecretRepository dbRepo = new SystemSecretRepository(dao);
        List<Path> sources = new ArrayList<>(2);
        addIfConfigured(sources, environment.getProperty("ppdk.security.registration-key-file"));
        addIfConfigured(sources, environment.getProperty("ppdk.security.env-file"));
        if (sources.isEmpty()) {
            return dbRepo;
        }
        return new HotReloadSystemSecretRepository(dbRepo, clock, sources);
    }

    private static void addIfConfigured(List<Path> target, String configured) {
        if (configured != null && !configured.isBlank()) {
            target.add(Path.of(configured.strip()));
        }
    }
    @Bean public SessionServiceImpl sessionPolicy(IBrowserSessionRepository sessions, ICredentialPort credentials, Clock clock) {
        return new SessionServiceImpl(sessions, credentials, clock);
    }
    @Bean public AuthenticationServiceImpl authenticationService(ITeacherAccountRepository teachers, IPasswordPort passwords) {
        return new AuthenticationServiceImpl(teachers, passwords);
    }
    @Bean public TeacherRegistrationServiceImpl teacherRegistrationService(ITeacherAccountRepository teachers,
                                                                           ISystemSecretRepository systemSecrets,
                                                                           IPasswordPort passwords, Clock clock) {
        return new TeacherRegistrationServiceImpl(teachers, systemSecrets, passwords, clock);
    }
    @Bean public TeacherSeedServiceImpl teacherSeedService(ITeacherAccountRepository teachers, IPasswordPort passwords, Clock clock) {
        return new TeacherSeedServiceImpl(teachers, passwords, clock);
    }
    @Bean public LoginAttemptLimiter loginAttemptLimiter() { return new LoginAttemptLimiter(); }
}
