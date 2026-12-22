package edu.usm.ppdk.cases.classroom;

import edu.usm.ppdk.api.dto.*;
import java.time.Duration;
import java.util.UUID;

public interface IClassroomCase {
    PairingTokenResponseDTO issuePairingToken(CallerSecurityDTO caller, IssuePairingTokenRequestDTO request);
    void revokePairingToken(CallerSecurityDTO caller, UUID tokenId);
    ClassroomDeviceListResponseDTO listDevices(CallerSecurityDTO caller);
    ClassroomDeviceResponseDTO renameDevice(CallerSecurityDTO caller, UUID classroomDeviceId, long expectedVersion, RenameDeviceRequestDTO request);
    void unpairDevice(CallerSecurityDTO caller, UUID classroomDeviceId);
    DeviceAssignmentResponseDTO assignStudent(CallerSecurityDTO caller, UUID classroomDeviceId, AssignDeviceRequestDTO request);
    ClassroomDeviceResponseDTO cancelAssignment(CallerSecurityDTO caller, UUID classroomDeviceId);
    ClassroomDeviceResponseDTO releaseDevice(CallerSecurityDTO caller, UUID classroomDeviceId, ReleaseDeviceRequestDTO request);
    DeviceObservationSnapshotResponseDTO readObservationSnapshot(CallerSecurityDTO caller, UUID classroomDeviceId);
    HelpRequestResponseDTO acknowledgeHelpRequest(CallerSecurityDTO caller, UUID helpRequestId);
    HelpRequestResponseDTO resolveHelpRequest(CallerSecurityDTO caller, UUID helpRequestId);
    int purgeExpiredUnconsumedPairingTokens(Duration retention, int batchSize);
    int purgeResolvedHelpRequests(Duration retention, int batchSize);
}
