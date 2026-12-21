package edu.usm.ppdk.api.dto;

import java.util.List;

public record StudentContextListResponseDTO(List<StudentContextItemResponseDTO> items, int page, int pageSize, long total) { }
