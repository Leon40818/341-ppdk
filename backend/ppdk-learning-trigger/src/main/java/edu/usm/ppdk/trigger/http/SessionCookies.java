package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.ResponseCookie;
import java.time.Duration;
import java.util.Collections;

public final class SessionCookies {
    public static final String NAME = "__Host-ppdk-session";
    private SessionCookies() { }

    public static String read(HttpServletRequest request) {
        String value = null;
        if (request.getCookies() != null) {
            for (var cookie : request.getCookies()) if (cookie.getName().equals(NAME)) {
                if (value != null) throw new BusinessException("MALFORMED_REQUEST", "Duplicate session cookie");
                value = cookie.getValue();
            }
        }
        return value;
    }
    public static CallerSecurityDTO caller(HttpServletRequest request) {
        var values = Collections.list(request.getHeaders("X-CSRF-TOKEN"));
        if (values.size() > 1) throw new BusinessException("MALFORMED_REQUEST", "Duplicate CSRF header");
        return new CallerSecurityDTO(read(request), values.isEmpty() ? null : values.getFirst());
    }
    public static void set(HttpServletResponse response, String credential) {
        response.addHeader("Set-Cookie", base(credential).build().toString());
    }
    public static void setKiosk(HttpServletResponse response, String credential, Duration maxAge) {
        response.addHeader("Set-Cookie", base(credential).maxAge(maxAge).build().toString());
    }
    public static void clear(HttpServletResponse response) {
        response.addHeader("Set-Cookie", base("").maxAge(0).build().toString());
    }
    private static ResponseCookie.ResponseCookieBuilder base(String value) {
        return ResponseCookie.from(NAME, value).secure(true).httpOnly(true).path("/").sameSite("Lax");
    }
}
