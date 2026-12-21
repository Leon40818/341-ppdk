package edu.usm.ppdk.domain.identity.adapter.port;

import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.identity.model.valobj.StudentListQueryVO;
import edu.usm.ppdk.domain.identity.model.valobj.StudentPageVO;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import java.util.Optional;

public interface IStudentQueryPort {
    Optional<OwnedStudentSnapshotVO> findOwned(TeacherId owner, StudentId id);

    default StudentPageVO page(TeacherId owner, boolean includeArchived, int page, int pageSize) {
        return page(owner, StudentListQueryVO.ofDefault(includeArchived, page, pageSize));
    }

    StudentPageVO page(TeacherId owner, StudentListQueryVO query);
}
