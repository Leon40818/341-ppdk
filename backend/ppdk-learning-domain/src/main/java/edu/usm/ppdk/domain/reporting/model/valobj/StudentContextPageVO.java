package edu.usm.ppdk.domain.reporting.model.valobj;

import java.util.List;
import java.util.Objects;

public record StudentContextPageVO(List<StudentContextItemVO> items, int page, int pageSize, long total) {
    public StudentContextPageVO {
        Objects.requireNonNull(items);
        items = List.copyOf(items);
        if (page < 0 || pageSize < 1 || pageSize > 50 || total < 0 || items.size() > pageSize) {
            throw new IllegalArgumentException("Invalid context page");
        }
    }
}
