package edu.usm.ppdk.cases.learning;

import edu.usm.ppdk.api.dto.CallerSecurityDTO;
import edu.usm.ppdk.api.dto.ContextInfoResponseDTO;
import edu.usm.ppdk.api.dto.LearningBundleResponseDTO;
import java.util.UUID;

public interface ILearningContextCase {
    ContextInfoResponseDTO read(CallerSecurityDTO caller, UUID contextId);
    LearningBundleResponseDTO bundle(CallerSecurityDTO caller, UUID contextId);
}
