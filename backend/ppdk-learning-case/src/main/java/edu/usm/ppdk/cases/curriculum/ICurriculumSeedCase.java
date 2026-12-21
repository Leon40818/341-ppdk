package edu.usm.ppdk.cases.curriculum;
import java.util.List;
public interface ICurriculumSeedCase {
    int seedContent(List<String> definitions, boolean dryRun);
    int seedLocalizations(List<String> definitions, boolean dryRun, boolean skipMissingParents);
    default int seedLocalizations(List<String> definitions, boolean dryRun) {
        return seedLocalizations(definitions, dryRun, false);
    }
}
