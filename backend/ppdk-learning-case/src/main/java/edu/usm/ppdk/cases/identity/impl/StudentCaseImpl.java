package edu.usm.ppdk.cases.identity.impl;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.common.TeacherCaseSupport;
import edu.usm.ppdk.cases.identity.IStudentCase;
import edu.usm.ppdk.domain.identity.model.valobj.*;
import edu.usm.ppdk.domain.identity.service.IIdentityPolicy;
import edu.usm.ppdk.domain.identity.service.IStudentService;
import edu.usm.ppdk.types.common.StudentId;
import edu.usm.ppdk.types.exception.BusinessException;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import java.util.UUID;

@Service
@Profile("db")
public final class StudentCaseImpl implements IStudentCase {
    private final TeacherCaseSupport access;
    private final IStudentService students;
    private final IIdentityPolicy policy;
    public StudentCaseImpl(TeacherCaseSupport access, IStudentService students, IIdentityPolicy policy) {
        this.access=access; this.students=students; this.policy=policy;
    }
    public StudentResponseDTO create(CallerSecurityDTO caller, StudentCreateRequestDTO request) {
        return access.execute(caller,true,owner -> {
            AvatarKeyVO avatar = parseAvatar(request.avatarKey());
            SupportSettingsVO settings = parseSettings(request.settings());
            return dto(OwnedStudentSnapshotVO.from(students.create(new StudentId(UUID.randomUUID()),owner,request.alias(),avatar,settings)));
        });
    }
    public StudentResponseDTO read(CallerSecurityDTO caller, UUID id) {
        return access.execute(caller,false,owner -> dto(policy.requireOwnedStudent(owner,new StudentId(id),false)));
    }
    public StudentResponseDTO update(CallerSecurityDTO caller, UUID id, long expectedVersion, StudentPatchRequestDTO request) {
        return access.execute(caller,true,owner -> {
            AvatarKeyVO avatar = request.avatarKey() == null ? null : parseAvatar(request.avatarKey());
            SupportSettingsVO settings = request.settings() == null ? null : parseSettings(request.settings());
            var patch=new StudentPatchVO(request.alias(),avatar,settings,request.archived());
            var edited=students.edit(owner,new StudentId(id),expectedVersion,patch);
            var current=policy.requireOwnedStudent(owner,edited.id(),false);
            return dto(OwnedStudentSnapshotVO.from(edited,current.lastActivityAt()));
        });
    }
    private static AvatarKeyVO parseAvatar(String value) {
        try { return AvatarKeyVO.valueOf(value); }
        catch (IllegalArgumentException | NullPointerException bad) {
            throw BusinessException.invalid("avatarKey", "Invalid avatar key");
        }
    }
    private static SupportSettingsVO parseSettings(SupportSettingsDTO s) {
        if (s == null) throw BusinessException.invalid("settings", "Complete support settings are required");
        RewardKindVO reward;
        try { reward = RewardKindVO.valueOf(s.rewardKind()); }
        catch (IllegalArgumentException | NullPointerException bad) {
            throw BusinessException.invalid("settings.rewardKind", "Invalid reward kind");
        }
        return new SupportSettingsVO(s.optionCount(), s.soundEnabled(), s.celebrationEnabled(), reward, s.language());
    }
    public StudentPageResponseDTO list(CallerSecurityDTO caller, StudentListRequestDTO query) {
        return access.execute(caller,false,owner -> {
            var listQuery=new StudentListQueryVO(
                    query.includeArchived(),
                    query.q(),
                    StudentSortFieldVO.parseOrDefault(query.sortBy()),
                    SortDirectionVO.parseOrDefault(query.sortDir()),
                    query.page(),
                    query.pageSize());
            var result=policy.listOwned(owner,listQuery);
            return new StudentPageResponseDTO(result.items().stream().map(this::dto).toList(),result.page(),result.pageSize(),result.total());
        });
    }
    private StudentResponseDTO dto(OwnedStudentSnapshotVO p) {
        var s=p.settings();
        return new StudentResponseDTO(p.id().value(),p.ownerTeacherId().value(),p.alias(),p.avatarKey().name(),
                new SupportSettingsDTO(s.optionCount(),s.soundEnabled(),s.celebrationEnabled(),s.rewardKind().name(),s.language()),
                p.archived(),p.version(),p.lastActivityAt());
    }
}
