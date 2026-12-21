package edu.usm.ppdk.domain.identity.service.impl;

import edu.usm.ppdk.domain.identity.adapter.port.IStudentQueryPort;
import edu.usm.ppdk.domain.identity.adapter.repository.IStudentProfileRepository;
import edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO;
import edu.usm.ppdk.domain.identity.model.valobj.StudentListQueryVO;
import edu.usm.ppdk.domain.identity.model.valobj.StudentPageVO;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.common.TeacherId;
import edu.usm.ppdk.types.exception.BusinessException;
import java.util.Objects;

public final class IdentityPolicyImpl implements IIdentityPolicy {
    private final IStudentProfileRepository profiles;
    private final IStudentQueryPort queries;
    public IdentityPolicyImpl(IStudentProfileRepository profiles, IStudentQueryPort queries) {
        this.profiles = profiles; this.queries = queries;
    }
    public OwnedStudentSnapshotVO requireOwnedStudent(TeacherId owner, StudentId id, boolean forUpdate) {
        var result = forUpdate ? profiles.findOwnedForUpdate(owner, id).map(OwnedStudentSnapshotVO::from) : queries.findOwned(owner, id);
        return result.filter(s -> s.id().equals(id) && s.ownerTeacherId().equals(owner))
                .orElseThrow(() -> new BusinessException("RESOURCE_NOT_FOUND", "Student was not found"));
    }
    public StudentPageVO listOwned(TeacherId owner, StudentListQueryVO query) {
        Objects.requireNonNull(query, "Student list query is required");
        var result = queries.page(owner, query);
        if (result.items().stream().anyMatch(s -> !s.ownerTeacherId().equals(owner))) {
            throw new IllegalStateException("Student query violated owner scope");
        }
        return result;
    }
}
