package edu.usm.ppdk.test.unit;

import edu.usm.ppdk.cases.common.CaseTransactions;
import edu.usm.ppdk.cases.common.TeacherCaseSupport;
import edu.usm.ppdk.cases.identity.impl.StudentCaseImpl;
import edu.usm.ppdk.domain.identity.adapter.repository.IBrowserSessionRepository;
import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.service.impl.IdentityPolicyImpl;
import edu.usm.ppdk.domain.identity.service.impl.SessionServiceImpl;
import edu.usm.ppdk.domain.identity.service.impl.StudentServiceImpl;
import edu.usm.ppdk.infrastructure.adapter.port.CredentialPort;
import edu.usm.ppdk.infrastructure.adapter.repository.StudentProfileRepository;
import edu.usm.ppdk.infrastructure.dao.IStudentDao;
import edu.usm.ppdk.infrastructure.dao.po.StudentProfilePO;
import edu.usm.ppdk.trigger.http.ApiProblems;
import edu.usm.ppdk.trigger.http.SessionCookies;
import edu.usm.ppdk.trigger.http.StudentController;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.io.InputStream;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

class StudentSearchSortQueryTest {
    private static final Instant NOW = Instant.parse("2026-12-07T10:00:00Z");
    private static final UUID TEACHER_UUID = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final CredentialPort CREDENTIALS = new CredentialPort();
    private static final String CREDENTIAL = CREDENTIALS.generate();
    private static final String CSRF = CREDENTIALS.generate();

    @Test
    void escapeLikePatternEscapesBackslashPercentAndUnderscoreDeterministically() {
        assertNull(StudentProfileRepository.escapeLikePattern(null));
        assertNull(StudentProfileRepository.escapeLikePattern(""));
        assertEquals("demo\\%100\\_a\\\\b", StudentProfileRepository.escapeLikePattern("demo%100_a\\b"));
    }

    @Test
    void mybatisStudentMapperGeneratesParameterizedOrderAndFilterWithoutRawInterpolation() throws Exception {
        Configuration configuration = new Configuration();
        configuration.setMapUnderscoreToCamelCase(true);
        try (InputStream stream = getClass().getClassLoader().getResourceAsStream("mybatis/mapper/student_mapper.xml")) {
            assertNotNull(stream, "student_mapper.xml must exist on classpath");
            new XMLMapperBuilder(stream, configuration, "student_mapper.xml", configuration.getSqlFragments()).parse();
        }
        MappedStatement statement = configuration.getMappedStatement("edu.usm.ppdk.infrastructure.dao.IStudentDao.pageOwned");

        Map<String, Object> aliasAscParams = new HashMap<>();
        aliasAscParams.put("owner", TEACHER_UUID.toString());
        aliasAscParams.put("includeArchived", false);
        aliasAscParams.put("qPattern", "demo\\%_\\\\' OR 1=1--");
        aliasAscParams.put("sortBy", "alias");
        aliasAscParams.put("sortDir", "asc");
        aliasAscParams.put("limit", 20);
        aliasAscParams.put("offset", 0L);

        BoundSql aliasAscSql = statement.getBoundSql(aliasAscParams);
        String sql = aliasAscSql.getSql().replaceAll("\\s+", " ").trim();
        assertTrue(sql.contains("LEFT JOIN ( SELECT student_id, MAX(ended_at) AS last_activity_at FROM attempt GROUP BY student_id ) la ON la.student_id = s.id"));
        assertTrue(sql.contains("AND LOWER(s.alias) LIKE '%' || LOWER(?) || '%' ESCAPE '\\'"));
        assertFalse(sql.contains("OR 1=1"), "Search query must never be interpolated into SQL");
        assertTrue(sql.contains("ORDER BY LOWER(s.alias) ASC, s.alias ASC, s.id DESC"));

        List<String[]> sortCases = List.of(
                new String[]{"alias", "desc", "ORDER BY LOWER(s.alias) DESC, s.alias DESC, s.id DESC"},
                new String[]{"createdAt", "asc", "ORDER BY s.created_at ASC, s.id DESC"},
                new String[]{"createdAt", "desc", "ORDER BY s.created_at DESC, s.id DESC"},
                new String[]{"lastActivityAt", "asc", "ORDER BY la.last_activity_at ASC NULLS LAST, s.id DESC"},
                new String[]{"lastActivityAt", "desc", "ORDER BY la.last_activity_at DESC NULLS LAST, s.id DESC"}
        );
        for (String[] c : sortCases) {
            Map<String, Object> params = new HashMap<>(aliasAscParams);
            params.put("qPattern", null);
            params.put("sortBy", c[0]);
            params.put("sortDir", c[1]);
            String branchSql = statement.getBoundSql(params).getSql().replaceAll("\\s+", " ").trim();
            assertTrue(branchSql.contains(c[2]), "Expected SQL branch: " + c[2] + " in " + branchSql);
            assertFalse(branchSql.contains("LIKE"), "Null qPattern must omit LIKE predicate");
        }
    }

    @Test
    void controllerAndRepositorySupportSearchWildcardEscapingAllSixSortsNullsLastAndWireOmission() {
        InMemoryStudentDao dao = new InMemoryStudentDao();
        UUID idA = UUID.fromString("00000000-0000-4000-8000-000000000001");
        UUID idB = UUID.fromString("00000000-0000-4000-8000-000000000002");
        UUID idC = UUID.fromString("00000000-0000-4000-8000-000000000003");
        UUID idD = UUID.fromString("00000000-0000-4000-8000-000000000004");

        dao.rows.add(row(idA, "Charlie 100%_a\\b", Instant.parse("2026-12-01T10:00:00Z"), null));
        dao.rows.add(row(idB, "alpha 1000XaXb", Instant.parse("2026-12-03T10:00:00Z"), Instant.parse("2026-12-06T08:00:00Z")));
        dao.rows.add(row(idC, "Bravo", Instant.parse("2026-12-02T10:00:00Z"), Instant.parse("2026-12-07T09:30:00Z")));
        dao.rows.add(row(idD, "Delta", Instant.parse("2026-12-02T10:00:00Z"), null));

        StudentController controller = buildController(dao);

        // 1. Default sort: createdAt DESC, id DESC
        Map<String, Object> defaultPage = controller.list(authenticatedGet(Map.of()));
        assertEquals(4L, defaultPage.get("total"));
        assertEquals(List.of(idB, idD, idC, idA), extractIds(defaultPage));
        Map<?, ?> firstItem = (Map<?, ?>) ((List<?>) defaultPage.get("items")).get(0);
        Map<?, ?> secondItem = (Map<?, ?>) ((List<?>) defaultPage.get("items")).get(1);
        assertEquals(Instant.parse("2026-12-06T08:00:00Z"), firstItem.get("lastActivityAt"));
        assertFalse(secondItem.containsKey("lastActivityAt"), "Null lastActivityAt must be omitted on wire");

        // 2. createdAt ASC, id DESC tie-breaker (idD > idC on identical createdAt)
        Map<String, Object> createdAsc = controller.list(authenticatedGet(Map.of("sortBy", "createdAt", "sortDir", "asc")));
        assertEquals(List.of(idA, idD, idC, idB), extractIds(createdAsc));

        // 3. alias ASC & DESC (case-insensitive)
        Map<String, Object> aliasAsc = controller.list(authenticatedGet(Map.of("sortBy", "alias", "sortDir", "asc")));
        assertEquals(List.of(idB, idC, idA, idD), extractIds(aliasAsc));
        Map<String, Object> aliasDesc = controller.list(authenticatedGet(Map.of("sortBy", "alias", "sortDir", "desc")));
        assertEquals(List.of(idD, idA, idC, idB), extractIds(aliasDesc));

        // 4. lastActivityAt DESC & ASC with NULLS LAST + id DESC tie-breaker on null rows (idD > idA)
        Map<String, Object> activityDesc = controller.list(authenticatedGet(Map.of("sortBy", "lastActivityAt", "sortDir", "desc")));
        assertEquals(List.of(idC, idB, idD, idA), extractIds(activityDesc));
        Map<String, Object> activityAsc = controller.list(authenticatedGet(Map.of("sortBy", "lastActivityAt", "sortDir", "asc")));
        assertEquals(List.of(idB, idC, idD, idA), extractIds(activityAsc));

        // 5. Wildcard escaping on q (% _ \) + total consistency on empty out-of-range page
        Map<String, Object> escapedMatch = controller.list(authenticatedGet(Map.of("q", "  100%_A\\B  ")));
        assertEquals(1L, escapedMatch.get("total"));
        assertEquals(List.of(idA), extractIds(escapedMatch));

        Map<String, Object> escapedEmptyPage = controller.list(authenticatedGet(Map.of("q", "100%_a\\b", "page", "3", "pageSize", "10")));
        assertEquals(1L, escapedEmptyPage.get("total"));
        assertEquals(List.of(), extractIds(escapedEmptyPage));
    }

    @Test
    void invalidQueryParametersRejectWith400WhileOutOfRangePaginationKeeps422() throws Exception {
        StudentController controller = buildController(new InMemoryStudentDao());
        ApiProblems problems = new ApiProblems();

        List<MockHttpServletRequest> bad400Requests = List.of(
                authenticatedGet(Map.of("sortBy", "updatedAt")),
                authenticatedGet(Map.of("sortBy", "created_at")),
                authenticatedGet(Map.of("sortDir", "ASC")),
                authenticatedGet(Map.of("sortDir", "up")),
                authenticatedGet(Map.of("q", "a".repeat(41))),
                authenticatedGet(Map.of("q", "😀".repeat(41))),
                authenticatedGet(Map.of("q", "bad\u0000char")),
                authenticatedGet(Map.of("unknownParam", "1"))
        );
        for (MockHttpServletRequest req : bad400Requests) {
            BusinessException ex = assertThrows(BusinessException.class, () -> controller.list(req));
            assertEquals("MALFORMED_REQUEST", ex.code());
            MockHttpServletResponse res = new MockHttpServletResponse();
            problems.write(req, res, ex);
            assertEquals(400, res.getStatus());
        }

        MockHttpServletRequest dupReq = authenticatedGet(Map.of());
        dupReq.setParameter("sortBy", "alias", "createdAt");
        BusinessException dupEx = assertThrows(BusinessException.class, () -> controller.list(dupReq));
        assertEquals("MALFORMED_REQUEST", dupEx.code());

        MockHttpServletRequest badPageSize = authenticatedGet(Map.of("pageSize", "51"));
        BusinessException pageEx = assertThrows(BusinessException.class, () -> controller.list(badPageSize));
        assertEquals("VALIDATION_FAILED", pageEx.code());
        MockHttpServletResponse res422 = new MockHttpServletResponse();
        problems.write(badPageSize, res422, pageEx);
        assertEquals(422, res422.getStatus());
    }

    @SuppressWarnings("unchecked")
    private static List<UUID> extractIds(Map<String, Object> page) {
        return ((List<Map<String, Object>>) page.get("items")).stream()
                .map(item -> (UUID) item.get("id"))
                .toList();
    }

    private static StudentProfilePO row(UUID id, String alias, Instant createdAt, Instant lastActivityAt) {
        return new StudentProfilePO(
                id.toString(),
                TEACHER_UUID.toString(),
                alias,
                "AVATAR_1",
                3,
                true,
                true,
                "STAR",
                "en",
                null,
                1L,
                createdAt,
                createdAt,
                lastActivityAt,
                0L
        );
    }

    private static MockHttpServletRequest authenticatedGet(Map<String, String> params) {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/students");
        req.setCookies(new jakarta.servlet.http.Cookie(SessionCookies.NAME, CREDENTIAL));
        params.forEach(req::setParameter);
        return req;
    }

    private static StudentController buildController(InMemoryStudentDao dao) {
        Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
        StudentProfileRepository repository = new StudentProfileRepository(dao);
        IdentityPolicyImpl policy = new IdentityPolicyImpl(repository, repository);
        StudentServiceImpl studentService = new StudentServiceImpl(repository, clock);

        CredentialPort credentials = new CredentialPort();
        String credentialHash = credentials.hash(CREDENTIAL);
        BrowserSessionAggregate activeSession = BrowserSessionAggregate.teacher(
                UUID.fromString("22222222-2222-4222-8222-222222222222"),
                credentialHash,
                new TeacherId(TEACHER_UUID),
                CSRF,
                NOW.minusSeconds(10)
        );
        IBrowserSessionRepository sessionRepo = new IBrowserSessionRepository() {
            @Override public Optional<BrowserSessionAggregate> findByCredentialHash(String hash) {
                return credentialHash.equals(hash) ? Optional.of(activeSession) : Optional.empty();
            }
            @Override public Optional<BrowserSessionAggregate> findByCredentialHashForUpdate(String hash) {
                return findByCredentialHash(hash);
            }
            @Override public void insert(BrowserSessionAggregate session) { }
            @Override public void update(BrowserSessionAggregate session) { }
            @Override public void touchIfStale(UUID id, Instant lastSeenAt, Instant staleBefore) { }
            @Override public int revokeActiveKioskSessions(ClassroomDeviceId kioskDeviceId, Instant revokedAt) { return 0; }
            @Override public int deleteExpiredOrRevokedBefore(Instant now, Instant cutoff, int limit) { return 0; }
        };
        SessionServiceImpl sessionService = new SessionServiceImpl(sessionRepo, credentials, clock);
        PlatformTransactionManager txManager = new PlatformTransactionManager() {
            @Override public TransactionStatus getTransaction(TransactionDefinition definition) {
                return new SimpleTransactionStatus();
            }
            @Override public void commit(TransactionStatus status) { }
            @Override public void rollback(TransactionStatus status) { }
        };
        TeacherCaseSupport access = new TeacherCaseSupport(new CaseTransactions(txManager), sessionService, credentials);
        StudentCaseImpl studentCase = new StudentCaseImpl(access, studentService, policy);
        return new StudentController(studentCase);
    }

    private static final class InMemoryStudentDao implements IStudentDao {
        final List<StudentProfilePO> rows = new ArrayList<>();

        @Override
        public StudentProfilePO findOwned(String owner, String id) {
            return rows.stream()
                    .filter(r -> r.ownerTeacherId().equals(owner) && r.id().equals(id))
                    .findFirst()
                    .orElse(null);
        }

        @Override
        public StudentProfilePO lockOwned(String owner, String id) {
            return findOwned(owner, id);
        }

        @Override
        public List<StudentProfilePO> pageOwned(String owner, boolean includeArchived, String qPattern,
                                                String sortBy, String sortDir, int limit, long offset) {
            Pattern regex = qPattern == null ? null : likeToRegex(qPattern);
            List<StudentProfilePO> filtered = rows.stream()
                    .filter(r -> r.ownerTeacherId().equals(owner))
                    .filter(r -> includeArchived || r.archivedAt() == null)
                    .filter(r -> regex == null || regex.matcher(r.alias().toLowerCase(Locale.ROOT)).find())
                    .sorted(comparator(sortBy, sortDir))
                    .toList();
            long total = filtered.size();
            List<StudentProfilePO> slice = filtered.stream()
                    .skip(offset)
                    .limit(limit)
                    .map(r -> new StudentProfilePO(
                            r.id(), r.ownerTeacherId(), r.alias(), r.avatarKey(),
                            r.optionCount(), r.soundEnabled(), r.celebrationEnabled(),
                            r.rewardKind(), r.language(), r.archivedAt(), r.version(),
                            r.createdAt(), r.updatedAt(), r.lastActivityAt(), total))
                    .toList();
            if (slice.isEmpty()) {
                return List.of(new StudentProfilePO(
                        null, null, null, null, null, null, null, null, null,
                        null, null, null, null, null, total));
            }
            return slice;
        }

        private static Pattern likeToRegex(String escapedLikeSubstring) {
            String lower = escapedLikeSubstring.toLowerCase(Locale.ROOT);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < lower.length(); i++) {
                char c = lower.charAt(i);
                if (c == '\\' && i + 1 < lower.length()) {
                    sb.append(Pattern.quote(String.valueOf(lower.charAt(++i))));
                } else if (c == '%') {
                    sb.append(".*");
                } else if (c == '_') {
                    sb.append('.');
                } else {
                    sb.append(Pattern.quote(String.valueOf(c)));
                }
            }
            return Pattern.compile(sb.toString());
        }

        private static Comparator<StudentProfilePO> comparator(String sortBy, String sortDir) {
            boolean asc = "asc".equals(sortDir);
            Comparator<StudentProfilePO> primary = switch (sortBy == null ? "createdAt" : sortBy) {
                case "alias" -> {
                    Comparator<StudentProfilePO> c = Comparator
                            .comparing((StudentProfilePO r) -> r.alias().toLowerCase(Locale.ROOT))
                            .thenComparing(StudentProfilePO::alias);
                    yield asc ? c : c.reversed();
                }
                case "lastActivityAt" -> {
                    Comparator<Instant> instantOrder = asc ? Comparator.naturalOrder() : Comparator.reverseOrder();
                    yield Comparator.comparing(StudentProfilePO::lastActivityAt, Comparator.nullsLast(instantOrder));
                }
                default -> {
                    Comparator<StudentProfilePO> c = Comparator.comparing(StudentProfilePO::createdAt);
                    yield asc ? c : c.reversed();
                }
            };
            return primary.thenComparing(
                    (StudentProfilePO r) -> UUID.fromString(r.id()),
                    Comparator.reverseOrder()
            );
        }

        @Override public int insert(StudentProfilePO profile) { rows.add(profile); return 1; }
        @Override public boolean seedOwnerExists(String owner) { return true; }
        @Override public int insertSeedIfAbsent(StudentProfilePO profile) { return 0; }
        @Override public StudentProfilePO lockSeedById(String id) { return null; }
        @Override public int updateExpected(StudentProfilePO profile, long expected) { return 1; }
    }
}
