package edu.usm.ppdk.domain.classroom.service.impl;

import edu.usm.ppdk.domain.classroom.adapter.repository.IClassroomDeviceRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IDeviceLiveStateRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IHelpRequestRepository;
import edu.usm.ppdk.domain.classroom.adapter.repository.IPairingTokenRepository;
import edu.usm.ppdk.domain.classroom.model.aggregate.ClassroomDeviceAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.DevicePairingTokenAggregate;
import edu.usm.ppdk.domain.classroom.model.aggregate.HelpRequestAggregate;
import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomDeviceWithStateVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLabelVO;
import edu.usm.ppdk.domain.classroom.model.valobj.DeviceLiveStateVO;
import edu.usm.ppdk.domain.classroom.model.valobj.HelpReasonVO;
import edu.usm.ppdk.domain.classroom.model.valobj.IssuedPairingInvitationVO;
import edu.usm.ppdk.domain.classroom.service.IClassroomService;
import edu.usm.ppdk.types.common.ClassroomDeviceId;
import edu.usm.ppdk.types.common.ContextId;
import edu.usm.ppdk.types.common.HelpRequestId;
import edu.usm.ppdk.types.common.PairingTokenId;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import edu.usm.ppdk.types.exception.StorageFailure;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

public final class ClassroomServiceImpl implements IClassroomService {
    private static final String SHORT_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
    private static final Duration DEVICE_TOUCH_THRESHOLD = Duration.ofSeconds(15);

    private final IClassroomDeviceRepository devices;
    private final IPairingTokenRepository tokens;
    private final IDeviceLiveStateRepository liveStates;
    private final IHelpRequestRepository helpRequests;
    private final Clock clock;
    private final int maxPairedDevices;
    private final SecureRandom random = new SecureRandom();

    public ClassroomServiceImpl(IClassroomDeviceRepository devices,
                                IPairingTokenRepository tokens,
                                IDeviceLiveStateRepository liveStates,
                                IHelpRequestRepository helpRequests,
                                Clock clock,
                                int maxPairedDevices) {
        if (maxPairedDevices < 1 || maxPairedDevices > 50) {
            throw new IllegalArgumentException("maxPairedDevices must be within 1..50");
        }
        this.devices = Objects.requireNonNull(devices);
        this.tokens = Objects.requireNonNull(tokens);
        this.liveStates = Objects.requireNonNull(liveStates);
        this.helpRequests = Objects.requireNonNull(helpRequests);
        this.clock = Objects.requireNonNull(clock);
        this.maxPairedDevices = maxPairedDevices;
    }

    public int maxPairedDevices() {
        return maxPairedDevices;
    }

    public IssuedPairingInvitationVO issuePairingToken(TeacherId ownerTeacherId, String suggestedLabel) {
        if (devices.countPairedByOwner(ownerTeacherId) >= maxPairedDevices) {
            throw new BusinessException("DEVICE_LIMIT_REACHED",
                    "Maximum paired classroom tablets (" + maxPairedDevices + ") reached for this teacher");
        }
        DeviceLabelVO label = suggestedLabel == null || suggestedLabel.isBlank()
                ? autoSuggestedLabel(ownerTeacherId)
                : new DeviceLabelVO(suggestedLabel);
        Instant now = now();
        for (int attempt = 0; attempt < 3; attempt++) {
            String rawToken = generateRawToken();
            String rawShort = generateShortCode();
            String formattedShort = rawShort.substring(0, 3) + "-" + rawShort.substring(3, 6);
            var aggregate = DevicePairingTokenAggregate.issue(
                    new PairingTokenId(UUID.randomUUID()),
                    ownerTeacherId,
                    sha256Hex(rawToken),
                    sha256Hex(rawShort),
                    label,
                    now);
            try {
                tokens.insert(aggregate);
                return new IssuedPairingInvitationVO(aggregate, rawToken, formattedShort, "/pair?code=" + rawToken);
            } catch (StorageFailure failure) {
                if (failure.kind() != StorageFailure.Kind.CONFLICT || attempt == 2) {
                    throw failure;
                }
            }
        }
        throw new StorageFailure(StorageFailure.Kind.RETRYABLE, null);
    }

    public void revokePairingToken(TeacherId ownerTeacherId, PairingTokenId tokenId) {
        var locked = tokens.findByIdForUpdate(tokenId)
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Pairing token was not found"));
        var next = locked.revoke(ownerTeacherId, now());
        if (next != locked) {
            tokens.update(next);
        }
    }

    public DevicePairingTokenAggregate lockAndValidatePairingCode(String rawCode) {
        if (rawCode == null) {
            throw new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid or expired");
        }
        String trimmed = rawCode.trim();
        Optional<DevicePairingTokenAggregate> found;
        if (trimmed.matches("^[A-Za-z0-9_-]{32,64}$")) {
            found = tokens.findByTokenHashForUpdate(sha256Hex(trimmed));
        } else {
            String normalizedShort = trimmed.toUpperCase(Locale.ROOT).replace("-", "").replace(" ", "");
            if (!isShortCodeAlphabet(normalizedShort)) {
                throw new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid or expired");
            }
            found = tokens.findByShortCodeHashForUpdate(sha256Hex(normalizedShort));
        }
        var token = found.orElseThrow(() -> new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid or expired"));
        if (token.consumedAt() != null || token.revokedAt() != null || !token.expiresAt().isAfter(now())) {
            throw new BusinessException("PAIRING_TOKEN_INVALID", "Pairing code is invalid or expired");
        }
        return token;
    }

    public void redeemPairingToken(DevicePairingTokenAggregate lockedToken, ClassroomDeviceId deviceId) {
        var redeemed = lockedToken.redeem(deviceId, now());
        tokens.update(redeemed);
    }

    public DeviceLabelVO resolvePairLabel(TeacherId ownerTeacherId, String requestedLabel, DeviceLabelVO suggestedLabel) {
        if (requestedLabel != null && !requestedLabel.isBlank()) {
            return new DeviceLabelVO(requestedLabel);
        }
        if (suggestedLabel != null) {
            return suggestedLabel;
        }
        return autoSuggestedLabel(ownerTeacherId);
    }

    public ClassroomDeviceAggregate pairNewDevice(TeacherId ownerTeacherId, UUID browserDeviceId, DeviceLabelVO label) {
        if (devices.countPairedByOwner(ownerTeacherId) >= maxPairedDevices) {
            throw new BusinessException("DEVICE_LIMIT_REACHED",
                    "Maximum paired classroom tablets (" + maxPairedDevices + ") reached for this teacher");
        }
        var created = ClassroomDeviceAggregate.pairNew(
                new ClassroomDeviceId(UUID.randomUUID()),
                ownerTeacherId,
                browserDeviceId,
                label,
                now());
        devices.insert(created);
        return created;
    }

    public Optional<ClassroomDeviceAggregate> findDevice(ClassroomDeviceId id, boolean lock) {
        return devices.findById(id, lock);
    }

    public ClassroomDeviceAggregate requireOwnedPairedDevice(TeacherId ownerTeacherId, ClassroomDeviceId id, boolean lock) {
        var device = devices.findById(id, lock)
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Classroom device was not found"));
        device.requireOwnedPaired(ownerTeacherId);
        return device;
    }

    public ClassroomDeviceAggregate requirePairedKioskDevice(ClassroomDeviceId id, boolean lock) {
        var device = devices.findById(id, lock)
                .orElseThrow(() -> new BusinessException("AUTH_REQUIRED", "Current authentication is required"));
        device.requirePairedKiosk();
        return device;
    }

    public Optional<ClassroomDeviceAggregate> findPairedByBrowserDeviceId(UUID browserDeviceId, boolean lock) {
        return devices.findPairedByBrowserDeviceId(browserDeviceId, lock);
    }

    public Optional<ClassroomDeviceAggregate> findByCurrentContextId(ContextId contextId, boolean lock) {
        return devices.findByCurrentContextId(contextId, lock);
    }

    public Optional<ClassroomDeviceAggregate> findByCurrentStudentId(StudentId studentId) {
        return devices.findByCurrentStudentId(studentId);
    }

    public List<ClassroomDeviceWithStateVO> listPairedDevices(TeacherId ownerTeacherId) {
        return devices.listPairedWithStateByOwner(ownerTeacherId);
    }

    public ClassroomDeviceWithStateVO requireDeviceWithState(ClassroomDeviceId id) {
        return devices.findWithStateById(id)
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Classroom device was not found"));
    }

    public ClassroomDeviceAggregate assignDevice(ClassroomDeviceAggregate lockedDevice, ContextId contextId, StudentId studentId) {
        var next = lockedDevice.assign(contextId, studentId, now());
        devices.update(lockedDevice, next);
        return next;
    }

    public ClassroomDeviceAggregate requestDeviceRelease(ClassroomDeviceAggregate lockedDevice) {
        var next = lockedDevice.requestRelease(now());
        if (next != lockedDevice) {
            devices.update(lockedDevice, next);
        }
        return next;
    }

    public ClassroomDeviceAggregate completeDeviceRelease(ClassroomDeviceAggregate lockedDevice) {
        var next = lockedDevice.completeRelease(now());
        if (next != lockedDevice) {
            devices.update(lockedDevice, next);
        }
        liveStates.deleteByDeviceId(lockedDevice.id());
        return next;
    }

    public ClassroomDeviceAggregate renameDevice(ClassroomDeviceAggregate lockedDevice, String rawLabel, long expectedVersion) {
        var next = lockedDevice.rename(new DeviceLabelVO(rawLabel), expectedVersion, now());
        devices.update(lockedDevice, next);
        return next;
    }

    public ClassroomDeviceAggregate unpairDevice(ClassroomDeviceAggregate lockedDevice) {
        var next = lockedDevice.unpair(now());
        if (next != lockedDevice) {
            devices.update(lockedDevice, next);
        }
        liveStates.deleteByDeviceId(lockedDevice.id());
        return next;
    }

    public void touchDeviceLastSeen(ClassroomDeviceAggregate device) {
        Instant now = now();
        Instant staleBefore = now.minus(DEVICE_TOUCH_THRESHOLD);
        if (!device.lastSeenAt().isAfter(staleBefore)) {
            devices.touchLastSeenIfStale(device.id(), now, staleBefore);
        }
    }

    public DeviceLiveStateVO upsertLiveState(ClassroomDeviceAggregate device, DeviceLiveStateVO state) {
        device.requirePairedKiosk();
        if (!device.id().equals(state.classroomDeviceId())) {
            throw new IllegalArgumentException("Device live state ID mismatch");
        }
        liveStates.upsert(device.ownerTeacherId(), state);
        return state;
    }

    public Optional<DeviceLiveStateVO> findLiveState(ClassroomDeviceId deviceId) {
        return liveStates.findByDeviceId(deviceId);
    }

    public void clearLiveState(ClassroomDeviceId deviceId) {
        liveStates.deleteByDeviceId(deviceId);
    }

    public HelpRequestAggregate openOrGetHelpRequest(ClassroomDeviceAggregate device, HelpReasonVO reason) {
        device.requirePairedKiosk();
        var existing = helpRequests.findActiveByDeviceId(device.id(), true);
        if (existing.isPresent()) {
            var current = existing.get();
            if (reason == HelpReasonVO.SESSION_STOPPED) {
                var escalated = current.escalateToStopped(now());
                if (escalated != current) {
                    helpRequests.update(escalated);
                }
                return escalated;
            }
            if (reason == HelpReasonVO.ALL_ENDED) {
                var completed = current.escalateToAllEnded(now());
                if (completed != current) {
                    helpRequests.update(completed);
                }
                return completed;
            }
            if (current.studentResumedAt() != null) {
                var reopened = current.reopenByStudent(reason, now());
                helpRequests.update(reopened);
                return reopened;
            }
            return current;
        }
        var created = HelpRequestAggregate.open(
                new HelpRequestId(UUID.randomUUID()),
                device.id(),
                device.ownerTeacherId(),
                device.currentContextId(),
                device.currentStudentId(),
                reason,
                now());
        try {
            helpRequests.insert(created);
            return created;
        } catch (StorageFailure failure) {
            if (failure.kind() == StorageFailure.Kind.CONFLICT
                    && failure.conflictTarget() == StorageFailure.ConflictTarget.ACTIVE_HELP_REQUEST) {
                return helpRequests.findActiveByDeviceId(device.id(), false)
                        .orElseThrow(() -> failure);
            }
            throw failure;
        }
    }

    public Optional<HelpRequestAggregate> findActiveHelpRequest(ClassroomDeviceId deviceId, boolean lock) {
        return helpRequests.findActiveByDeviceId(deviceId, lock);
    }

    public List<HelpRequestAggregate> listActiveHelpRequests(TeacherId ownerTeacherId) {
        return helpRequests.listActiveByOwner(ownerTeacherId);
    }

    public HelpRequestAggregate acknowledgeHelpRequest(TeacherId ownerTeacherId, HelpRequestId helpRequestId) {
        var locked = helpRequests.findById(helpRequestId, true)
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Help request was not found"));
        var next = locked.acknowledge(ownerTeacherId, now());
        if (next != locked) {
            helpRequests.update(next);
        }
        return next;
    }

    public HelpRequestAggregate resolveHelpRequestByTeacher(TeacherId ownerTeacherId, HelpRequestId helpRequestId) {
        var locked = helpRequests.findById(helpRequestId, true)
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Help request was not found"));
        locked.requireOwner(ownerTeacherId);
        var next = locked.resolve(now());
        if (next != locked) {
            helpRequests.update(next);
        }
        return next;
    }

    public Optional<HelpRequestAggregate> markActiveHelpRequestStudentResumed(ClassroomDeviceId deviceId) {
        var active = helpRequests.findActiveByDeviceId(deviceId, true);
        if (active.isEmpty()) return Optional.empty();
        var current = active.get();
        var next = current.markStudentResumed(now());
        if (next != current) {
            helpRequests.update(next);
            return Optional.of(next);
        }
        return Optional.empty();
    }

    public Optional<HelpRequestAggregate> resolveActiveHelpRequestOnDevice(ClassroomDeviceId deviceId) {
        var active = helpRequests.findActiveByDeviceId(deviceId, true);
        if (active.isEmpty()) return Optional.empty();
        var next = active.get().resolve(now());
        if (next != active.get()) {
            helpRequests.update(next);
        }
        return Optional.of(next);
    }

    public int purgeExpiredUnconsumedTokens(Duration retention, int batchSize) {
        validateBatch(retention, batchSize);
        return tokens.deleteExpiredUnconsumedBefore(now().minus(retention), batchSize);
    }

    public int purgeResolvedHelpRequests(Duration retention, int batchSize) {
        validateBatch(retention, batchSize);
        return helpRequests.deleteResolvedBefore(now().minus(retention), batchSize);
    }

    private DeviceLabelVO autoSuggestedLabel(TeacherId ownerTeacherId) {
        var existing = devices.listPairedWithStateByOwner(ownerTeacherId);
        var labels = new HashSet<String>();
        for (var row : existing) {
            labels.add(row.device().label().value().toLowerCase(Locale.ROOT));
        }
        for (int n = 1; n <= maxPairedDevices + 10; n++) {
            String candidate = "Tablet " + n;
            if (!labels.contains(candidate.toLowerCase(Locale.ROOT))) {
                return new DeviceLabelVO(candidate);
            }
        }
        return new DeviceLabelVO("Tablet " + (existing.size() + 1));
    }

    private String generateRawToken() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String generateShortCode() {
        char[] chars = new char[6];
        for (int i = 0; i < 6; i++) {
            chars[i] = SHORT_CODE_ALPHABET.charAt(random.nextInt(SHORT_CODE_ALPHABET.length()));
        }
        return new String(chars);
    }

    private static boolean isShortCodeAlphabet(String text) {
        if (text.length() != 6) return false;
        for (int i = 0; i < 6; i++) {
            if (SHORT_CODE_ALPHABET.indexOf(text.charAt(i)) < 0) return false;
        }
        return true;
    }

    public static String sha256Hex(String input) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private static void validateBatch(Duration retention, int batchSize) {
        if (retention == null || retention.isNegative()) {
            throw new IllegalArgumentException("Non-negative retention is required");
        }
        if (batchSize < 1 || batchSize > 1000) {
            throw new IllegalArgumentException("Batch size must be within 1..1000");
        }
    }

    private Instant now() {
        return clock.instant().truncatedTo(ChronoUnit.MILLIS);
    }
}
