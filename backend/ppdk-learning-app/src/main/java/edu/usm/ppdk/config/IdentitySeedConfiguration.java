package edu.usm.ppdk.config;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.domain.identity.adapter.repository.ISystemSecretRepository;
import edu.usm.ppdk.infrastructure.adapter.repository.HotReloadSystemSecretRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.json.JsonMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** 显式命令开关才读取演示密码；注册系统密钥按配置在缺失时幂等补种且绝不输出明文/哈希。 */
@Configuration(proxyBeanMethods = false)
@Profile("db")
public class IdentitySeedConfiguration {
    private static final Logger LOG = LoggerFactory.getLogger(IdentitySeedConfiguration.class);

    @Bean
    @org.springframework.core.annotation.Order(5)
    public ApplicationRunner registrationSecretSeed(IIdentitySeedCase seeds, ISystemSecretRepository systemSecrets, Environment environment) {
        return arguments -> {
            if (systemSecrets instanceof HotReloadSystemSecretRepository hotReload
                    && hotReload.syncExternalSecretIfPresent().isPresent()) {
                return;
            }
            String rawSecret = resolveRegistrationSecret(environment);
            if (rawSecret == null) {
                return;
            }
            boolean seeded = seeds.seedRegistrationSecretIfAbsent(rawSecret);
            if (seeded) {
                LOG.info("Seeded missing system_secret entry name=TEACHER_REGISTRATION_KEY");
            }
        };
    }

    private static String resolveRegistrationSecret(Environment environment) throws Exception {
        String direct = environment.getProperty("ppdk.security.registration-key");
        if (direct != null && !direct.isBlank()) {
            return direct.strip();
        }
        String file = environment.getProperty("ppdk.security.registration-key-file");
        if (file != null && !file.isBlank()) {
            Path path = Path.of(file.strip());
            if (Files.isRegularFile(path)) {
                String content = Files.readString(path, StandardCharsets.UTF_8).strip();
                if (!content.isEmpty()) {
                    return content;
                }
            } else {
                LOG.warn("Configured ppdk.security.registration-key-file does not exist");
            }
        }
        return null;
    }

    @Bean
    @ConditionalOnProperty(name = "ppdk.seed.identity", havingValue = "true")
    @org.springframework.core.annotation.Order(10)
    public ApplicationRunner identitySeed(IIdentitySeedCase seeds, Environment environment, javax.sql.DataSource database) {
        return arguments -> {
            DemoSeedGuard.requireOwnedDatabase(environment,database);
            try (var input = new ClassPathResource("seed/identity.json").getInputStream()) {
                Map<?, ?> source = JsonMapper.builder().build().readValue(input, Map.class);
                var requests = new ArrayList<TeacherSeedRequestDTO>();
                for (Object entry : (List<?>) source.get("teachers")) {
                    Map<?, ?> teacher = (Map<?, ?>) entry;
                    requests.add(new TeacherSeedRequestDTO(UUID.fromString((String) teacher.get("id")),
                            (String) teacher.get("username"), environment.getRequiredProperty((String) teacher.get("passwordEnv"))));
                }
                seeds.seedTeachers(requests);
            }
        };
    }
}
