-- ADR-0003: Classroom v2 Multi-Device Kiosk Clean Single-Track Rewrite.
-- Adds the 4 classroom bounded-context tables (classroom_device, device_pairing_token,
-- device_live_state, device_help_request) and rewrites browser_session from the legacy
-- single-device LEARNER mode to the 3-mode KIOSK model (ANONYMOUS | TEACHER | KIOSK).

-- 1. Paired student tablets owned by a teacher
CREATE TABLE classroom_device (
    id uuid PRIMARY KEY,
    owner_teacher_id uuid NOT NULL REFERENCES teacher(id),
    device_id uuid NOT NULL,
    label varchar(40) NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 40),
    status varchar(16) NOT NULL CHECK (status IN ('PAIRED', 'UNPAIRED')),
    current_context_id uuid,
    current_student_id uuid,
    release_requested_at timestamptz(3),
    paired_at timestamptz(3) NOT NULL,
    last_seen_at timestamptz(3) NOT NULL,
    unpaired_at timestamptz(3),
    version bigint NOT NULL CHECK (version >= 1),
    UNIQUE (id, owner_teacher_id),
    FOREIGN KEY (current_student_id, owner_teacher_id) REFERENCES student_profile(id, owner_teacher_id),
    FOREIGN KEY (current_context_id, current_student_id) REFERENCES learning_context(id, student_id),
    CONSTRAINT classroom_device_state_consistency CHECK (
        (status = 'PAIRED' AND unpaired_at IS NULL)
        OR (status = 'UNPAIRED' AND unpaired_at IS NOT NULL AND current_context_id IS NULL AND current_student_id IS NULL AND release_requested_at IS NULL)
    ),
    CONSTRAINT classroom_device_assignment_pair CHECK (
        (current_context_id IS NULL AND current_student_id IS NULL AND release_requested_at IS NULL)
        OR (current_context_id IS NOT NULL AND current_student_id IS NOT NULL)
    )
);
CREATE INDEX classroom_device_owner_status_idx ON classroom_device(owner_teacher_id, status, paired_at ASC);
CREATE UNIQUE INDEX classroom_device_active_device_id_uniq ON classroom_device(device_id) WHERE status = 'PAIRED';
CREATE UNIQUE INDEX classroom_device_active_context_uniq ON classroom_device(current_context_id) WHERE current_context_id IS NOT NULL;
CREATE UNIQUE INDEX classroom_device_active_student_uniq ON classroom_device(current_student_id) WHERE current_student_id IS NOT NULL;

-- 2. Short-lived single-use QR / 6-character pairing invitations (SHA-256 digests only)
CREATE TABLE device_pairing_token (
    id uuid PRIMARY KEY,
    owner_teacher_id uuid NOT NULL REFERENCES teacher(id),
    token_hash char(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    short_code_hash char(64) NOT NULL UNIQUE CHECK (short_code_hash ~ '^[0-9a-f]{64}$'),
    suggested_label varchar(40) CHECK (suggested_label IS NULL OR char_length(btrim(suggested_label)) BETWEEN 1 AND 40),
    created_at timestamptz(3) NOT NULL,
    expires_at timestamptz(3) NOT NULL CHECK (expires_at > created_at),
    consumed_at timestamptz(3),
    consumed_device_id uuid REFERENCES classroom_device(id),
    revoked_at timestamptz(3),
    CONSTRAINT pairing_token_consume_consistency CHECK (
        (consumed_at IS NULL AND consumed_device_id IS NULL)
        OR (consumed_at IS NOT NULL AND consumed_device_id IS NOT NULL AND revoked_at IS NULL)
    )
);
CREATE INDEX device_pairing_token_expiry_idx ON device_pairing_token(expires_at) WHERE consumed_at IS NULL;
CREATE INDEX device_pairing_token_owner_idx ON device_pairing_token(owner_teacher_id, created_at DESC);

-- 3. Single-row-per-device latest live observation snapshot (UPSERT only, zero log bloat)
CREATE TABLE device_live_state (
    classroom_device_id uuid PRIMARY KEY,
    owner_teacher_id uuid NOT NULL,
    screen varchar(24) NOT NULL CHECK (screen IN ('STANDBY','PREPARING','PLAN','ATTEMPT','RESULT','BREAK','ASKING_TEACHER')),
    context_id uuid REFERENCES learning_context(id),
    activity_id varchar(64),
    activity_version integer,
    attempt_id uuid,
    item_index integer CHECK (item_index IS NULL OR item_index >= 0),
    item_count integer CHECK (item_count IS NULL OR item_count BETWEEN 1 AND 20),
    state_json jsonb NOT NULL CHECK (jsonb_typeof(state_json) = 'object' AND octet_length(state_json::text) <= 4096),
    last_interaction_at timestamptz(3) NOT NULL,
    updated_at timestamptz(3) NOT NULL,
    FOREIGN KEY (classroom_device_id, owner_teacher_id) REFERENCES classroom_device(id, owner_teacher_id)
);
CREATE INDEX device_live_state_owner_idx ON device_live_state(owner_teacher_id);

-- 4. Distraction-free learner Ask-Teacher help requests
CREATE TABLE device_help_request (
    id uuid PRIMARY KEY,
    classroom_device_id uuid NOT NULL,
    owner_teacher_id uuid NOT NULL,
    context_id uuid REFERENCES learning_context(id),
    student_id uuid,
    status varchar(16) NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
    reason varchar(32) NOT NULL CHECK (reason IN ('learner_button','attempt_pause','plan','result','all_ended','recovery')),
    requested_at timestamptz(3) NOT NULL,
    acknowledged_at timestamptz(3),
    resolved_at timestamptz(3),
    FOREIGN KEY (classroom_device_id, owner_teacher_id) REFERENCES classroom_device(id, owner_teacher_id),
    FOREIGN KEY (student_id, owner_teacher_id) REFERENCES student_profile(id, owner_teacher_id),
    CONSTRAINT help_request_state_times CHECK (
        (status = 'OPEN' AND acknowledged_at IS NULL AND resolved_at IS NULL)
        OR (status = 'ACKNOWLEDGED' AND acknowledged_at IS NOT NULL AND resolved_at IS NULL)
        OR (status = 'RESOLVED' AND resolved_at IS NOT NULL)
    )
);
CREATE UNIQUE INDEX device_help_request_one_active_per_device
    ON device_help_request(classroom_device_id) WHERE status IN ('OPEN', 'ACKNOWLEDGED');
CREATE INDEX device_help_request_owner_status_idx
    ON device_help_request(owner_teacher_id, status, requested_at DESC);

-- 5. Cleanly replace legacy LEARNER mode with KIOSK on browser_session (3-mode model: ANONYMOUS | TEACHER | KIOSK)
DELETE FROM browser_session WHERE mode = 'LEARNER';

ALTER TABLE browser_session
    DROP CONSTRAINT IF EXISTS browser_session_mode_check,
    DROP CONSTRAINT IF EXISTS browser_session_identity_mode,
    DROP CONSTRAINT IF EXISTS browser_session_context_fk;

ALTER TABLE browser_session
    DROP COLUMN context_id,
    ADD COLUMN kiosk_device_id uuid REFERENCES classroom_device(id);

ALTER TABLE browser_session
    ADD CONSTRAINT browser_session_mode_check
        CHECK (mode IN ('ANONYMOUS', 'TEACHER', 'KIOSK')),
    ADD CONSTRAINT browser_session_identity_mode CHECK (
        (mode = 'ANONYMOUS' AND teacher_id IS NULL AND kiosk_device_id IS NULL)
        OR (mode = 'TEACHER' AND teacher_id IS NOT NULL AND kiosk_device_id IS NULL)
        OR (mode = 'KIOSK' AND teacher_id IS NULL AND kiosk_device_id IS NOT NULL)
    );

CREATE INDEX browser_session_kiosk_device_idx
    ON browser_session(kiosk_device_id) WHERE kiosk_device_id IS NOT NULL AND revoked_at IS NULL;
