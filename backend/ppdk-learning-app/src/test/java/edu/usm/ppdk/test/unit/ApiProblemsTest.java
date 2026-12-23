package edu.usm.ppdk.test.unit;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import edu.usm.ppdk.trigger.http.ApiProblems;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import java.sql.SQLException;
import static org.junit.jupiter.api.Assertions.*;

class ApiProblemsTest {
    @Test void internalErrorsLogStackTraceAtErrorLevelWithoutLeakingDetailsToClient() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(ApiProblems.class);
        var appender = new ListAppender<ILoggingEvent>();
        appender.start();
        logger.addAppender(appender);
        try {
            var problems = new ApiProblems();
            var request = new MockHttpServletRequest("GET", "/api/v1/students");
            var response = new MockHttpServletResponse();
            var boom = new IllegalStateException("internal-db-detail-never-in-http-body");
            problems.write(request, response, boom);
            assertEquals(500, response.getStatus());
            assertEquals("no-store", response.getHeader("Cache-Control"));
            assertFalse(response.getContentAsString().contains("internal-db-detail"));
            assertFalse(response.getContentAsString().contains("IllegalStateException"));
            assertTrue(appender.list.stream().anyMatch(e -> e.getLevel() == Level.ERROR
                    && e.getThrowableProxy() != null
                    && e.getThrowableProxy().getClassName().equals(IllegalStateException.class.getName())));
        } finally {
            logger.detachAppender(appender);
        }
    }

    @Test void unavailableStorageFailureMapsTo503WithRetryAfterAndClientErrorsWarnWithoutStack() throws Exception {
        var problems = new ApiProblems();
        var req503 = new MockHttpServletRequest("GET", "/api/v1/students");
        var res503 = new MockHttpServletResponse();
        problems.write(req503, res503, new StorageFailure(StorageFailure.Kind.UNAVAILABLE, new SQLException("PG down", "57P01")));
        assertEquals(503, res503.getStatus());
        assertEquals("1", res503.getHeader("Retry-After"));
        assertTrue(res503.getContentAsString().contains("\"RETRYABLE_FAILURE\""));

        var req422 = new MockHttpServletRequest("POST", "/api/v1/students");
        var res422 = new MockHttpServletResponse();
        problems.write(req422, res422, BusinessException.invalid("avatarKey", "Invalid avatar key"));
        assertEquals(422, res422.getStatus());
        assertTrue(res422.getContentAsString().contains("\"avatarKey\""));

        var req403 = new MockHttpServletRequest("POST", "/api/v1/auth/register");
        var res403 = new MockHttpServletResponse();
        problems.write(req403, res403, new BusinessException("INVALID_REGISTRATION_SECRET", "Invalid registration secret"));
        assertEquals(403, res403.getStatus());
        assertTrue(res403.getContentAsString().contains("\"INVALID_REGISTRATION_SECRET\""));

        var req409 = new MockHttpServletRequest("POST", "/api/v1/auth/register");
        var res409 = new MockHttpServletResponse();
        problems.write(req409, res409, new BusinessException("USERNAME_TAKEN", "Username is already taken"));
        assertEquals(409, res409.getStatus());
        assertTrue(res409.getContentAsString().contains("\"USERNAME_TAKEN\""));
    }

    @Test void classroomErrorCodesAndExtensionsMapToAdoptedProblemResponses() throws Exception {
        var problems = new ApiProblems();

        var pair401Req = new MockHttpServletRequest("POST", "/api/v1/kiosk/pair");
        var pair401Res = new MockHttpServletResponse();
        problems.write(pair401Req, pair401Res, new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid, expired, or already used"));
        assertEquals(401, pair401Res.getStatus());
        assertTrue(pair401Res.getContentAsString().contains("\"PAIRING_TOKEN_INVALID\""));
        assertFalse(pair401Res.getContentAsString().contains("\"extensions\""));

        for (String code : java.util.List.of("DEVICE_LIMIT_REACHED", "DEVICE_BUSY", "EMPTY_LEARNING_PLAN")) {
            var req = new MockHttpServletRequest("POST", "/api/v1/classroom/devices");
            var res = new MockHttpServletResponse();
            problems.write(req, res, new BusinessException(code, "Classroom domain conflict: " + code));
            assertEquals(409, res.getStatus(), "Expected 409 for " + code);
            assertTrue(res.getContentAsString().contains("\"" + code + "\""));
        }

        var extReq = new MockHttpServletRequest("POST", "/api/v1/classroom/devices/00000000-0000-4000-8000-000000000001/assign");
        var extRes = new MockHttpServletResponse();
        problems.write(extReq, extRes, BusinessException.withExtensions("ACTIVE_CONTEXT_EXISTS",
                "Student already has an active session on Tablet 2",
                java.util.Map.of("activeDeviceLabel", "Tablet 2")));
        assertEquals(409, extRes.getStatus());
        assertTrue(extRes.getContentAsString().contains("\"ACTIVE_CONTEXT_EXISTS\""));
        assertTrue(extRes.getContentAsString().contains("\"extensions\":{\"activeDeviceLabel\":\"Tablet 2\"}"));
    }
}
