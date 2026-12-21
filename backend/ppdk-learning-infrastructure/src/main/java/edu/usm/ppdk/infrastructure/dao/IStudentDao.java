package edu.usm.ppdk.infrastructure.dao;

import edu.usm.ppdk.infrastructure.dao.po.StudentProfilePO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import java.util.List;

@Mapper
public interface IStudentDao {
    StudentProfilePO findOwned(@Param("owner") String owner, @Param("id") String id);
    StudentProfilePO lockOwned(@Param("owner") String owner, @Param("id") String id);
    List<StudentProfilePO> pageOwned(@Param("owner") String owner, @Param("includeArchived") boolean includeArchived,
                                      @Param("qPattern") String qPattern, @Param("sortBy") String sortBy,
                                      @Param("sortDir") String sortDir,
                                      @Param("limit") int limit, @Param("offset") long offset);
    int insert(StudentProfilePO profile);
    boolean seedOwnerExists(@Param("owner") String owner);
    int insertSeedIfAbsent(StudentProfilePO profile);
    StudentProfilePO lockSeedById(@Param("id") String id);
    int updateExpected(@Param("profile") StudentProfilePO profile, @Param("expected") long expected);
}
