package edu.usm.ppdk.types;

import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.PairingTokenId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class SharedValuesTest {
    @Test
    void identifiersCannotContainMissingIdentity() {
        assertThrows(NullPointerException.class, () -> new StudentId(null));
        assertThrows(NullPointerException.class, () -> new TeacherId(null));
        assertThrows(NullPointerException.class, () -> new ClassroomDeviceId(null));
        assertThrows(NullPointerException.class, () -> new PairingTokenId(null));
        assertThrows(NullPointerException.class, () -> new HelpRequestId(null));
    }

    @Test
    void fieldErrorsAndExtensionsAreImmutableSnapshotsWithoutHttpCoupling() {
        var errors = new HashMap<String, String>();
        errors.put("alias", "Alias is required");
        var failure = new BusinessException("VALIDATION_FAILED", "Invalid profile", errors);
        errors.clear();
        assertEquals("Alias is required", failure.fieldErrors().get("alias"));
        assertThrows(UnsupportedOperationException.class, () -> failure.fieldErrors().clear());
        assertThrows(IllegalArgumentException.class, () -> new BusinessException(" ", "Invalid code"));

        var ext = new HashMap<String, Object>();
        ext.put("activeDeviceLabel", "Tablet 1");
        var conflict = BusinessException.withExtensions("ACTIVE_CONTEXT_EXISTS", "Already active", ext);
        ext.clear();
        assertEquals("Tablet 1", conflict.extensions().get("activeDeviceLabel"));
        assertThrows(UnsupportedOperationException.class, () -> conflict.extensions().clear());
        assertThrows(IllegalArgumentException.class,
                () -> BusinessException.withExtensions("ACTIVE_CONTEXT_EXISTS", "Bad ext", Map.of("nested", Map.of())));
    }
}
