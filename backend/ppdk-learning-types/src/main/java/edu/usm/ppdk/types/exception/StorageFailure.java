package edu.usm.ppdk.types.exception;

/** 端口失败分类，SQLSTATE/框架异常只保留在不向外输出的技术 cause 链。 */
public final class StorageFailure extends RuntimeException {
    public enum Kind { RETRYABLE, UNAVAILABLE, CONFLICT, OTHER }
    public enum ConflictTarget {
        UNSPECIFIED,
        CONTEXT_ID,
        ACTIVE_CONTEXT,
        ATTEMPT_ID,
        TEACHER_USERNAME,
        PAIRED_DEVICE_ID,
        ACTIVE_DEVICE_CONTEXT,
        ACTIVE_DEVICE_STUDENT,
        PAIRING_TOKEN_HASH,
        ACTIVE_HELP_REQUEST
    }
    private final Kind kind;
    private final ConflictTarget conflictTarget;

    public StorageFailure(Kind kind, Throwable cause) {
        this(kind, ConflictTarget.UNSPECIFIED, cause);
    }

    public StorageFailure(Kind kind, ConflictTarget conflictTarget, Throwable cause) {
        super("Storage operation failed", cause);
        this.kind = kind;
        this.conflictTarget = conflictTarget;
    }

    public Kind kind() { return kind; }
    public ConflictTarget conflictTarget() { return conflictTarget; }
}
