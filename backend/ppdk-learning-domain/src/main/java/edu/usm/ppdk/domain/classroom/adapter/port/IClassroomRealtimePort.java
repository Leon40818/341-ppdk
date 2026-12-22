package edu.usm.ppdk.domain.classroom.adapter.port;

import edu.usm.ppdk.domain.classroom.model.valobj.ClassroomRealtimeMessageVO;
import java.util.function.Consumer;

/** Pure Java transport-agnostic classroom event pub/sub port (ADR-0003 D3/D4). */
public interface IClassroomRealtimePort {
    void publish(ClassroomRealtimeMessageVO message);
    AutoCloseable subscribe(Consumer<ClassroomRealtimeMessageVO> listener);
}
