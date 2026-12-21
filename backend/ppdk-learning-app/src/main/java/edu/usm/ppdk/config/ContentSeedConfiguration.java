package edu.usm.ppdk.config;

import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import tools.jackson.databind.json.JsonMapper;
import javax.sql.DataSource;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Configuration(proxyBeanMethods=false)
@Profile("db")
public class ContentSeedConfiguration {
    private static final Logger LOG=LoggerFactory.getLogger(ContentSeedConfiguration.class);
    @Bean
    @ConditionalOnProperty(name="ppdk.seed.content",havingValue="true")
    @org.springframework.core.annotation.Order(30)
    ApplicationRunner seedContent(ICurriculumSeedCase seed,DataSource dataSource,Environment environment){
        return args -> {
            DemoSeedGuard.requireOwnedDatabase(environment,dataSource);
            var mapper=JsonMapper.builder().build();
            try(var input=getClass().getClassLoader().getResourceAsStream("seed/activities.json")){
                if(input==null)throw new IllegalStateException("Content seed resource is missing");
                var source=mapper.readValue(input,Map.class);
                var definitions=((List<?>)source.get("activities")).stream().map(mapper::writeValueAsString).toList();
                boolean dryRun=environment.getProperty("ppdk.seed.content.dry-run",Boolean.class,false);
                int count=seed.seedContent(definitions,dryRun);
                int localized=seed.seedLocalizations(loadResource(mapper,"seed/activities_ms.json"),dryRun,false);
                LOG.info("Content seed checkedDefinitions={} checkedLocalizations={} dryRun={}",count,localized,dryRun);
            }
        };
    }

    @Bean
    @org.springframework.core.annotation.Order(35)
    ApplicationRunner seedBilingualLocalizations(ICurriculumSeedCase seed){
        return args -> {
            var mapper=JsonMapper.builder().build();
            int seeded=seed.seedLocalizations(loadResource(mapper,"seed/activities_ms.json"),false,true);
            LOG.info("Bilingual localization seed verifiedAndSynced={}",seeded);
        };
    }

    private List<String> loadResource(JsonMapper mapper,String resource) throws Exception {
        try(var input=getClass().getClassLoader().getResourceAsStream(resource)){
            if(input==null)throw new IllegalStateException("Content seed resource is missing: "+resource);
            var source=mapper.readValue(input,Map.class);
            return ((List<?>)source.get("activities")).stream().map(mapper::writeValueAsString).toList();
        }
    }
}
