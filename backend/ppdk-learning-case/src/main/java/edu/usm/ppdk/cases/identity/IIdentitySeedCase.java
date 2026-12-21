package edu.usm.ppdk.cases.identity;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import java.util.List;

public interface IIdentitySeedCase {
    void seedTeachers(List<TeacherSeedRequestDTO> teachers);
    boolean seedRegistrationSecretIfAbsent(String rawSecret);
}
