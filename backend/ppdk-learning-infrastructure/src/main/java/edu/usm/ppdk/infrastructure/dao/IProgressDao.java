package edu.usm.ppdk.infrastructure.dao;
import edu.usm.ppdk.infrastructure.dao.po.*;
import org.apache.ibatis.annotations.*;
import java.time.Instant;
@Mapper
public interface IProgressDao {
    ProgressSummaryPO summary(@Param("owner")String owner,@Param("student")String student,@Param("from")Instant from,@Param("to")Instant to,@Param("activity")String activity);
    ProgressPagePO list(@Param("owner")String owner,@Param("student")String student,@Param("from")Instant from,@Param("to")Instant to,@Param("activity")String activity,@Param("limit")int limit,@Param("offset")long offset);
    ProgressPagePO listContexts(@Param("owner")String owner,@Param("student")String student,@Param("from")Instant from,@Param("to")Instant to,@Param("activity")String activity,@Param("limit")int limit,@Param("offset")long offset);
}
