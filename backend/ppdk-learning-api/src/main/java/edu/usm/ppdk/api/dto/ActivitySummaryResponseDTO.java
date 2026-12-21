package edu.usm.ppdk.api.dto;
import java.util.List;
public record ActivitySummaryResponseDTO(String id, int version, String title, String type,
                                          int schemaVersion, String locale, int itemCount, String digest,
                                          List<String> availableLocales) { }
