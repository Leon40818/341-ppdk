package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.api.dto.SessionSecurityDTO;
import edu.usm.ppdk.cases.identity.IIdentityCase;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.UUID;

public final class SessionAuthenticationFilter extends OncePerRequestFilter {
    public static final String SESSION = "ppdk.sessionSecurity";
    private final ObjectProvider<IIdentityCase> identity;
    private final ApiProblems problems;
    private final String origin;
    public SessionAuthenticationFilter(ObjectProvider<IIdentityCase> identity, ApiProblems problems, String origin) {
        this.identity = identity; this.problems = problems; this.origin = origin;
    }

    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        if (!request.getRequestURI().startsWith("/api/v1/")) { chain.doFilter(request, response); return; }
        request.setAttribute("ppdk.requestId", UUID.randomUUID().toString());
        response.setHeader("Cache-Control", "no-store");
        try {
            var origins = Collections.list(request.getHeaders("Origin"));
            if (origins.size() > 1 || (!origins.isEmpty() && !origin.equals(origins.getFirst()))) {
                throw new BusinessException("ORIGIN_FORBIDDEN", "Request origin is not allowed");
            }
            var cases = identity.getIfAvailable();
            if (cases == null) throw new StorageFailure(StorageFailure.Kind.UNAVAILABLE, null);
            SessionCookies.caller(request);
            SessionSecurityDTO snapshot = cases.inspect(SessionCookies.read(request));
            request.setAttribute(SESSION, snapshot);
            String mode = snapshot.session().mode();
            boolean authenticated = !mode.equals("ANONYMOUS");
            if (authenticated) {
                SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                        snapshot.session(), null, List.of(new SimpleGrantedAuthority("ROLE_" + mode))));
            }
            boolean publicAuth = request.getRequestURI().equals("/api/v1/auth/csrf")
                    || request.getRequestURI().equals("/api/v1/auth/session")
                    || request.getRequestURI().equals("/api/v1/auth/login")
                    || request.getRequestURI().equals("/api/v1/auth/register")
                    || request.getRequestURI().equals("/api/v1/kiosk/pair");
            if (!publicAuth && !authenticated) throw new BusinessException("AUTH_REQUIRED", "Current authentication is required");
            chain.doFilter(request, response);
        } catch (RuntimeException failure) {
            if (!response.isCommitted()) problems.write(request, response, failure);
            else throw failure;
        } finally {
            SecurityContextHolder.clearContext();
        }
    }
}
