package edu.usm.ppdk.infrastructure.adapter.repository;

import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import edu.usm.ppdk.infrastructure.dao.ICurriculumDao;
import edu.usm.ppdk.infrastructure.dao.po.ActivitySummaryPO;
import edu.usm.ppdk.infrastructure.dao.po.ActivityVersionPO;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class ActivityVersionRepositoryTest {
    @Test void corruptStoredDefinitionIsAnInternalIntegrityFailureRatherThanClientValidationError() {
        var row=new ActivityVersionPO("demo",1,"SELECT_ONE",1,"en","Demo",1,"{}","0".repeat(64),Instant.EPOCH);
        var dao=(ICurriculumDao)Proxy.newProxyInstance(ICurriculumDao.class.getClassLoader(),new Class<?>[]{ICurriculumDao.class},
                (proxy,method,args)->{if(method.getName().equals("findActivity"))return row;throw new UnsupportedOperationException();});
        var failure=assertThrows(IllegalStateException.class,()->new ActivityVersionRepository(dao,new ActivityDefinitionCodec()).findByKey(new ActivityKeyVO("demo",1)));
        assertInstanceOf(BusinessException.class,failure.getCause());
        assertEquals("Stored content definition is invalid",failure.getMessage());
    }

    @Test void findAllSummariesReadsOnlyScalarColumnsWithoutDeserializingDefinitionJson() {
        var rows = List.of(
                new ActivitySummaryPO("asas-komunikasi-ms", 1, "SELECT_ONE", 1, "ms", "Asas komunikasi", 4, "a".repeat(64)),
                new ActivitySummaryPO("object-recognition", 1, "SELECT_ONE", 1, "en", "Object recognition", 5, "b".repeat(64)));
        var dao = (ICurriculumDao) Proxy.newProxyInstance(ICurriculumDao.class.getClassLoader(), new Class<?>[]{ICurriculumDao.class},
                (proxy, method, args) -> {
                    if (method.getName().equals("listActivitySummaries")) return rows;
                    throw new UnsupportedOperationException("Unexpected DAO method: " + method.getName());
                });
        var summaries = new ActivityVersionRepository(dao, null).findAllSummaries();
        assertEquals(2, summaries.size());
        assertEquals(new ActivityKeyVO("asas-komunikasi-ms", 1), summaries.get(0).key());
        assertEquals("ms", summaries.get(0).locale());
        assertEquals(4, summaries.get(0).itemCount());
        assertEquals("a".repeat(64), summaries.get(0).digest());
        assertEquals(List.of("ms"), summaries.get(0).availableLocales());
    }

    @Test void findAllSummariesParsesMultiLocaleCsv() {
        var rows = List.of(new ActivitySummaryPO("object-recognition", 1, "SELECT_ONE", 1, "ms", "Objek harian", 5, "b".repeat(64), "en,ms"));
        var dao = (ICurriculumDao) Proxy.newProxyInstance(ICurriculumDao.class.getClassLoader(), new Class<?>[]{ICurriculumDao.class},
                (proxy, method, args) -> {
                    if (method.getName().equals("listActivitySummaries")) return rows;
                    throw new UnsupportedOperationException("Unexpected DAO method: " + method.getName());
                });
        var summaries = new ActivityVersionRepository(dao, null).findAllSummaries("ms");
        assertEquals(1, summaries.size());
        assertEquals("Objek harian", summaries.get(0).title());
        assertEquals(List.of("en", "ms"), summaries.get(0).availableLocales());
    }
}
