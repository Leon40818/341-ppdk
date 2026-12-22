package edu.usm.ppdk.cases.classroom;

import edu.usm.ppdk.api.dto.*;
import java.util.UUID;

public interface IKioskCase {
    IdentityResultDTO pair(CallerSecurityDTO caller, PairDeviceRequestDTO request);
    KioskStateResponseDTO readState(CallerSecurityDTO caller);
    ActivationReceiptResponseDTO activateContext(CallerSecurityDTO caller, UUID contextId, String bundleDigest);
    DeviceLiveStateResponseDTO updateLiveState(CallerSecurityDTO caller, LiveStateUpdateRequestDTO request);
    HelpRequestResponseDTO requestHelp(CallerSecurityDTO caller, CreateHelpRequestDTO request);
    void cancelHelp(CallerSecurityDTO caller);
    KioskStateResponseDTO acknowledgeRelease(CallerSecurityDTO caller);
    void unpairSelf(CallerSecurityDTO caller, LoginRequestDTO request, String sourceIp);
}
