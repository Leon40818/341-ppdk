package edu.usm.ppdk.api.dto;

public record StudentListRequestDTO(boolean includeArchived, String q, String sortBy, String sortDir,
                                    int page, int pageSize) {
}
