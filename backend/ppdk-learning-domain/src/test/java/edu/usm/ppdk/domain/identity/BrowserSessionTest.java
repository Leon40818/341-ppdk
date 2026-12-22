package edu.usm.ppdk.domain.identity;

import edu.usm.ppdk.domain.identity.model.aggregate.BrowserSessionAggregate;
import edu.usm.ppdk.domain.identity.model.entity.TeacherAccountEntity;
import edu.usm.ppdk.domain.identity.model.valobj.DisplayNameVO;
import edu.usm.ppdk.domain.identity.model.valobj.SessionModeVO;
import edu.usm.ppdk.domain.identity.model.valobj.UsernameVO;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class BrowserSessionTest {
    private final Instant start = Instant.parse("2026-10-15T00:00:00Z");
    private final UUID sessionId = UUID.fromString("16ceb324-d98d-5cf5-8730-a4bf50c1db81");
    private final TeacherId teacherId = new TeacherId(UUID.fromString("eceefd47-6cdf-5c63-b615-9380a7ac8207"));
    private final ClassroomDeviceId kioskDeviceId = new ClassroomDeviceId(UUID.fromString("b6982d87-3191-5d32-94b9-6c8733e1955e"));
    private final String hash = "a".repeat(64);
    private final String csrf = "b".repeat(43);

    private BrowserSessionAggregate teacher() {
        return BrowserSessionAggregate.teacher(sessionId, hash, teacherId, csrf, start);
    }

    @Test
    void anonymousExpiresAtExactlyThirtyMinutesWithoutTouchExtension() {
        var anonymous = BrowserSessionAggregate.anonymous(sessionId, hash, csrf, start);
        assertTrue(anonymous.currentAt(start.plusSeconds(1799)));
        assertFalse(anonymous.currentAt(start.plusSeconds(1800)));
        assertEquals(start.plusSeconds(1800), anonymous.touch(start.plusSeconds(100)).expiresAt());
        assertNull(anonymous.teacherId());
        assertNull(anonymous.kioskDeviceId());
    }

    @Test
    void teacherHasIdleAndAbsoluteLimitsThatNeverSlidePastEightHours() {
        var session = teacher();
        assertEquals(start.plusSeconds(1800), session.principal(start).effectiveExpiry());
        assertFalse(session.currentAt(start.plusSeconds(1800)));
        for (int minutes = 20; minutes < 480; minutes += 20) {
            session = session.touch(start.plus(Duration.ofMinutes(minutes)));
        }
        assertTrue(session.currentAt(start.plus(Duration.ofHours(8)).minusMillis(1)));
        assertFalse(session.currentAt(start.plus(Duration.ofHours(8))));
        assertEquals(start.plus(Duration.ofHours(8)), session.effectiveExpiry());
    }

    @Test
    void kioskHasFullTwelveHourSchoolDayLifetimeWithoutThirtyMinuteIdleCutoff() {
        var kiosk = BrowserSessionAggregate.kiosk(sessionId, hash, kioskDeviceId, csrf, start);
        assertEquals(SessionModeVO.KIOSK, kiosk.mode());
        assertNull(kiosk.teacherId());
        assertEquals(kioskDeviceId, kiosk.kioskDeviceId());
        assertEquals(start.plus(Duration.ofHours(12)), kiosk.expiresAt());
        assertEquals(start.plus(Duration.ofHours(12)), kiosk.effectiveExpiry());
        // Still valid after 4 hours of standby without any touch
        assertTrue(kiosk.currentAt(start.plus(Duration.ofHours(4))));
        assertTrue(kiosk.currentAt(start.plus(Duration.ofHours(12)).minusMillis(1)));
        assertFalse(kiosk.currentAt(start.plus(Duration.ofHours(12))));
    }

    @Test
    void expiredAndRevokedSessionsCannotRecoverByTouch() {
        var revoked = teacher().revoke(start.plusSeconds(10));
        assertFalse(revoked.currentAt(start.plusSeconds(11)));
        assertEquals("AUTH_REQUIRED", assertThrows(BusinessException.class,
                () -> revoked.principal(start.plusSeconds(11))).code());
        assertThrows(BusinessException.class, () -> revoked.touch(start.plusSeconds(11)));
        assertSame(revoked, revoked.revoke(start.plusSeconds(20)));
    }

    @Test
    void invalidThreeModeBindingsAreRejectedAndLogsOmitSecretMaterial() {
        assertThrows(IllegalArgumentException.class,
                () -> new BrowserSessionAggregate(sessionId, hash, SessionModeVO.ANONYMOUS, teacherId, null,
                        csrf, start, start, start.plusSeconds(100), null));
        assertThrows(IllegalArgumentException.class,
                () -> new BrowserSessionAggregate(sessionId, hash, SessionModeVO.KIOSK, teacherId, kioskDeviceId,
                        csrf, start, start, start.plusSeconds(100), null));
        assertThrows(IllegalArgumentException.class,
                () -> new BrowserSessionAggregate(sessionId, hash, SessionModeVO.KIOSK, null, null,
                        csrf, start, start, start.plusSeconds(100), null));
        assertThrows(IllegalArgumentException.class,
                () -> new BrowserSessionAggregate(sessionId, hash, SessionModeVO.TEACHER, teacherId, kioskDeviceId,
                        csrf, start, start, start.plusSeconds(100), null));
        assertFalse(teacher().toString().contains(hash));
        assertFalse(teacher().toString().contains(csrf));
        var account = new TeacherAccountEntity(teacherId, new UsernameVO(" Demo-A "), "unit-only-hash", true);
        assertFalse(account.toString().contains(account.passwordHash()));
        assertEquals("demo-a", account.username().value());
        assertEquals("demo-a", account.effectiveDisplayName());
        var named = new TeacherAccountEntity(teacherId, new UsernameVO(" Demo-A "), "Cikgu Aisyah", "unit-only-hash", true);
        assertEquals("Cikgu Aisyah", named.effectiveDisplayName());
    }

    @Test
    void displayNameNormalizesUnicodeAndRejectsInvalidText() {
        assertEquals("Café Teacher", new DisplayNameVO("  Cafe\u0301 Teacher  ").value());
        for (String bad : new String[]{" ", "\u3000", "a\u0000b", "\ud800", "a".repeat(101)}) {
            assertEquals("VALIDATION_FAILED", assertThrows(BusinessException.class,
                    () -> new DisplayNameVO(bad)).code());
        }
    }

    @Test
    void usernameChecksAsciiBeforeCaseConversion() {
        assertEquals("demo-a", new UsernameVO("  DEMO-A  ").value());
        for (String invalid : new String[]{" ", "a".repeat(101), "demo\u00E9", "\u212A"}) {
            assertEquals("VALIDATION_FAILED", assertThrows(BusinessException.class,
                    () -> new UsernameVO(invalid)).code());
        }
    }
}
