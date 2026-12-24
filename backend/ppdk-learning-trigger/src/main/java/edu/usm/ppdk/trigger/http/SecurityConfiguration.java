package edu.usm.ppdk.trigger.http;

import edu.usm.ppdk.cases.identity.IIdentityCase;
import edu.usm.ppdk.types.exception.BusinessException;
import jakarta.servlet.DispatcherType;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.header.HeaderWriter;
import org.springframework.security.web.header.writers.CacheControlHeadersWriter;
import java.time.Clock;
import java.time.Duration;

@Configuration(proxyBeanMethods = false)
public class SecurityConfiguration {
    private static final String IMMUTABLE_CONTENT_CACHE = "public, max-age=31536000, immutable";
    private static final HeaderWriter DEFAULT_CACHE_CONTROL = new CacheControlHeadersWriter();

    @Bean public UserDetailsService unusedFrameworkUsers() {
        return username -> { throw new UsernameNotFoundException("Framework login is disabled"); };
    }

    @Bean("attemptUploadRateLimiter")
    public SlidingWindowRateLimiter attemptUploadRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.attempt-upload.max-requests:120}") int maxRequests,
            @Value("${ppdk.rate-limit.attempt-upload.window-seconds:60}") long windowSeconds,
            @Value("${ppdk.rate-limit.attempt-upload.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean("anonymousCsrfRateLimiter")
    public SlidingWindowRateLimiter anonymousCsrfRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.anonymous-csrf.max-requests:60}") int maxRequests,
            @Value("${ppdk.rate-limit.anonymous-csrf.window-seconds:60}") long windowSeconds,
            @Value("${ppdk.rate-limit.anonymous-csrf.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean("registerRateLimiter")
    public SlidingWindowRateLimiter registerRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.register.max-requests:10}") int maxRequests,
            @Value("${ppdk.rate-limit.register.window-seconds:300}") long windowSeconds,
            @Value("${ppdk.rate-limit.register.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean("kioskPairFailureRateLimiter")
    public SlidingWindowRateLimiter kioskPairFailureRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.kiosk-pair-failure.max-requests:10}") int maxRequests,
            @Value("${ppdk.rate-limit.kiosk-pair-failure.window-seconds:300}") long windowSeconds,
            @Value("${ppdk.rate-limit.kiosk-pair-failure.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean("kioskPairBurstRateLimiter")
    public SlidingWindowRateLimiter kioskPairBurstRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.kiosk-pair-burst.max-requests:60}") int maxRequests,
            @Value("${ppdk.rate-limit.kiosk-pair-burst.window-seconds:300}") long windowSeconds,
            @Value("${ppdk.rate-limit.kiosk-pair-burst.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean("kioskLiveStateRateLimiter")
    public SlidingWindowRateLimiter kioskLiveStateRateLimiter(
            ObjectProvider<Clock> clockProvider,
            @Value("${ppdk.rate-limit.kiosk-live-state.max-requests:60}") int maxRequests,
            @Value("${ppdk.rate-limit.kiosk-live-state.window-seconds:60}") long windowSeconds,
            @Value("${ppdk.rate-limit.kiosk-live-state.max-keys:10000}") int maxKeys) {
        return new SlidingWindowRateLimiter(maxRequests, Duration.ofSeconds(windowSeconds), maxKeys,
                clockProvider.getIfAvailable(Clock::systemUTC));
    }

    @Bean public SecurityFilterChain applicationSecurity(HttpSecurity http, ObjectProvider<IIdentityCase> identity,
                                                         ApiProblems problems, @Value("${ppdk.http.origin:https://localhost:8443}") String origin) throws Exception {
        http.sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(c -> c.disable()).formLogin(c -> c.disable()).httpBasic(c -> c.disable()).logout(c -> c.disable())
                .headers(h -> h.cacheControl(c -> c.disable()).addHeaderWriter((request, response) -> {
                    if (request.getRequestURI().startsWith("/content/") && response.getStatus() >= 200 && response.getStatus() < 400) {
                        response.setHeader("Cache-Control", IMMUTABLE_CONTENT_CACHE);
                    } else if (!response.containsHeader("Cache-Control")) {
                        DEFAULT_CACHE_CONTROL.writeHeaders(request, response);
                    }
                }))
                .authorizeHttpRequests(a -> a
                        .dispatcherTypeMatchers(DispatcherType.ASYNC).permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/content/**", "/error").permitAll()
                        .requestMatchers("/api/v1/auth/csrf", "/api/v1/auth/session", "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/kiosk/pair").permitAll()
                        .requestMatchers("/api/v1/classroom/**", "/api/v1/students/**", "/api/v1/activities/**", "/api/v1/reports/**").hasRole("TEACHER")
                        .requestMatchers("/api/v1/kiosk/**").hasRole("KIOSK")
                        .requestMatchers("/api/v1/**").authenticated()
                        .anyRequest().denyAll())
                .exceptionHandling(e -> e.authenticationEntryPoint((request, response, denied) -> problems.write(request, response,
                                new BusinessException("AUTH_REQUIRED", "Current authentication is required")))
                        .accessDeniedHandler((request, response, denied) -> problems.write(request, response,
                                denied instanceof CsrfException ? new BusinessException("CSRF_INVALID", "Current CSRF token is required")
                                        : new BusinessException("ROLE_FORBIDDEN", "Current role is not allowed"))))
                .csrf(c -> c.csrfTokenRepository(new DatabaseCsrfTokenRepository())
                        .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler())
                        .requireCsrfProtectionMatcher(r -> r.getRequestURI().startsWith("/api/v1/")
                                && !java.util.Set.of("GET", "HEAD", "OPTIONS", "TRACE").contains(r.getMethod())))
                .addFilterAfter(new SessionAuthenticationFilter(identity, problems, origin), SecurityContextHolderFilter.class)
                .addFilterAfter(new ApiInputFilter(), CsrfFilter.class);
        return http.build();
    }
}
