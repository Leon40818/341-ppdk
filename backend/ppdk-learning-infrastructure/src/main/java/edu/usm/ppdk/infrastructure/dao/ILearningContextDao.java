package edu.usm.ppdk.infrastructure.dao;
import edu.usm.ppdk.infrastructure.dao.po.*;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
@Mapper
public interface ILearningContextDao {
    ContextReferencePO reference(String id);
    LearningContextPO find(@Param("id") String id, @Param("lock") boolean lock);
    String findActiveContextIdByStudent(@Param("student") String student);
    boolean hasOtherActive(@Param("student") String student, @Param("context") String context);
    int insert(LearningContextPO context);
    int updateState(@Param("context") LearningContextPO context, @Param("before") String before);
}
