package edu.usm.ppdk.config;

import edu.usm.ppdk.cases.classroom.IClassroomCase;
import edu.usm.ppdk.cases.identity.IIdentityCase;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import java.time.Duration;

/**
 * Configurable bounded scheduled cleanup for expired/revoked browser_session rows,
 * expired unconsumed pairing tokens (consumed_at IS NULL), and resolved help requests older than retention.
 */
@Configuration(proxyBeanMethods = false)
@Profile("db")
@EnableScheduling
@ConditionalOnProperty(name = "ppdk.session-cleanup.enabled", havingValue = "true", matchIfMissing = true)
public class SessionCleanupConfiguration {
    private static final Logger LOG = LoggerFactory.getLogger(SessionCleanupConfiguration.class);

    private final IIdentityCase identities;
    private final IClassroomCase classroom;
    private final Duration sessionRetention;
    private final Duration helpRetention;
    private final int batchSize;

    public SessionCleanupConfiguration(
            IIdentityCase identities,
            IClassroomCase classroom,
            @Value("${ppdk.session-cleanup.retention-hours:24}") long retentionHours,
            @Value("${ppdk.session-cleanup.help-retention-days:7}") long helpRetentionDays,
            @Value("${ppdk.session-cleanup.batch-size:1000}") int batchSize) {
        this.identities = identities;
        this.classroom = classroom;
        this.sessionRetention = Duration.ofHours(retentionHours);
        this.helpRetention = Duration.ofDays(helpRetentionDays);
        this.batchSize = Math.min(1000, Math.max(1, batchSize));
    }

    @Scheduled(fixedDelayString = "${ppdk.session-cleanup.fixed-delay-ms:900000}")
    public void cleanupStaleOperationalState() {
        int sessionsDeleted = identities.purgeStaleSessions(sessionRetention, batchSize);
        if (sessionsDeleted > 0) {
            LOG.info("Purged {} stale browser_session rows older than {}h", sessionsDeleted, sessionRetention.toHours());
        }
        int tokensDeleted = classroom.purgeExpiredUnconsumedPairingTokens(sessionRetention, batchSize);
        if (tokensDeleted > 0) {
            LOG.info("Purged {} expired unconsumed device_pairing_token rows older than {}h", tokensDeleted, sessionRetention.toHours());
        }
        int helpsDeleted = classroom.purgeResolvedHelpRequests(helpRetention, batchSize);
        if (helpsDeleted > 0) {
            LOG.info("Purged {} resolved device_help_request rows older than {}d", helpsDeleted, helpRetention.toDays());
        }
    }
}
