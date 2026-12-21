package edu.usm.ppdk.infrastructure.adapter.port;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.learning.model.valobj.AttemptStateVO;
import edu.usm.ppdk.domain.reporting.adapter.port.IProgressQueryPort;
import edu.usm.ppdk.domain.reporting.model.valobj.*;
import edu.usm.ppdk.infrastructure.adapter.repository.AttemptRepository;
import edu.usm.ppdk.infrastructure.dao.*;
import edu.usm.ppdk.types.common.*;
import tools.jackson.databind.json.JsonMapper;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.*;

/** 单SQL报告投影；原明细沿用已验证的冻结证据读取，不调用当前验证器。 */
public final class ProgressQueryPort implements IProgressQueryPort {
    private final IProgressDao dao;private final AttemptRepository attempts;private final AttemptDocumentPort documents;
    private final JsonMapper json=JsonMapper.builder().build();
    public ProgressQueryPort(IProgressDao dao,AttemptRepository attempts,AttemptDocumentPort documents){this.dao=dao;this.attempts=attempts;this.documents=documents;}
    public Optional<AttemptDetailVO> detail(TeacherId owner,UUID id){return attempts.detail(owner,id);}
    public ProgressSummaryVO summary(TeacherId owner,StudentId student,ReportFilterVO filter) {
        var p=RepositoryCalls.run(()->dao.summary(owner.value().toString(),student.value().toString(),filter.queryFrom(),filter.queryTo(),filter.activityId()));
        try{return new ProgressSummaryVO(documents.readCounts(p.countsJson()),p.completedCount(),p.finishedWithSkipsCount(),p.endedEarlyCount(),p.rewardCount(),p.latestReceivedAt(),p.plannedActivityCount(),p.completedActivityCount(),p.unstartedActivityCount());}
        catch(RuntimeException invalid){throw new IllegalStateException("Stored report summary is invalid",invalid);}
    }
    public AttemptPageVO list(TeacherId owner,StudentId student,ReportFilterVO filter,int page,int pageSize) {
        var p=RepositoryCalls.run(()->dao.list(owner.value().toString(),student.value().toString(),filter.queryFrom(),filter.queryTo(),filter.activityId(),pageSize,(long)page*pageSize));
        try {
            var items=new ArrayList<AttemptListItemVO>();
            for(Object value:json.readValue(p.itemsJson(),List.class)) {
                var row=(Map<?,?>)value;
                items.add(new AttemptListItemVO(UUID.fromString((String)row.get("attemptId")),UUID.fromString((String)row.get("contextId")),
                    new ActivityKeyVO((String)row.get("activityId"),Math.toIntExact(number(row.get("activityVersion")))),
                    AttemptStateVO.valueOf(((String)row.get("state")).toUpperCase(Locale.ROOT)),parseInstant(row.get("occurredAt")),parseInstant(row.get("receivedAt")),
                    number(row.get("activeMs")),documents.readCounts(json.writeValueAsString(row.get("counts")))));
            }
            return new AttemptPageVO(items,page,pageSize,p.total());
        }catch(RuntimeException invalid){throw new IllegalStateException("Stored report page is invalid",invalid);}
    }
    public StudentContextPageVO listContexts(TeacherId owner,StudentId student,ReportFilterVO filter,int page,int pageSize) {
        var p=RepositoryCalls.run(()->dao.listContexts(owner.value().toString(),student.value().toString(),filter.queryFrom(),filter.queryTo(),filter.activityId(),pageSize,(long)page*pageSize));
        try {
            var items=new ArrayList<StudentContextItemVO>();
            for(Object value:json.readValue(p.itemsJson(),List.class)) {
                var row=(Map<?,?>)value;
                var activities=new ArrayList<ContextPlannedActivityVO>();
                for(Object entry:(List<?>)row.get("activities")) {
                    var act=(Map<?,?>)entry;
                    activities.add(new ContextPlannedActivityVO(
                            Math.toIntExact(number(act.get("position"))),
                            new ActivityKeyVO((String)act.get("activityId"),Math.toIntExact(number(act.get("activityVersion")))),
                            (String)act.get("title"),
                            (String)act.get("status"),
                            act.get("attemptId")==null?null:UUID.fromString((String)act.get("attemptId")),
                            parseInstant(act.get("occurredAt"))));
                }
                items.add(new StudentContextItemVO(
                        UUID.fromString((String)row.get("contextId")),
                        (String)row.get("status"),
                        UUID.fromString((String)row.get("planRevisionId")),
                        (String)row.get("language"),
                        parseInstant(row.get("activatedAt")),
                        parseInstant(row.get("closedAt")),
                        Math.toIntExact(number(row.get("plannedActivityCount"))),
                        Math.toIntExact(number(row.get("completedActivityCount"))),
                        Math.toIntExact(number(row.get("unstartedActivityCount"))),
                        activities));
            }
            return new StudentContextPageVO(items,page,pageSize,p.total());
        }catch(RuntimeException invalid){throw new IllegalStateException("Stored student contexts page is invalid",invalid);}
    }
    private static Instant parseInstant(Object value){return value==null?null:OffsetDateTime.parse((String)value).toInstant();}
    private static long number(Object value){if(!(value instanceof Integer || value instanceof Long))throw new IllegalArgumentException("Invalid stored integer");return ((Number)value).longValue();}
}
