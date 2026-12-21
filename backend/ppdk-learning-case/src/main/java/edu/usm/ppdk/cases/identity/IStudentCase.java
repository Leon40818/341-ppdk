package edu.usm.ppdk.cases.identity;
import edu.usm.ppdk.api.dto.*;
import java.util.UUID;
public interface IStudentCase {
    StudentResponseDTO create(CallerSecurityDTO caller, StudentCreateRequestDTO request);
    StudentResponseDTO read(CallerSecurityDTO caller, UUID studentId);
    StudentResponseDTO update(CallerSecurityDTO caller, UUID studentId, long expectedVersion, StudentPatchRequestDTO request);

    default StudentPageResponseDTO list(CallerSecurityDTO caller, boolean includeArchived, int page, int pageSize) {
        return list(caller, new StudentListRequestDTO(includeArchived, null, null, null, page, pageSize));
    }

    StudentPageResponseDTO list(CallerSecurityDTO caller, StudentListRequestDTO query);
}
