-- ADR-0002: Teacher display_name & rotatable system_secret, bilingual 5-pack activity_localization & retirement,
-- learner instructional language, and reporting index coverage for context_id and closed-session slots.
-- Strictly preserves all historical rows (including asas-komunikasi-ms@1 and CLOSED 4-key bundle_json rows).

ALTER TABLE teacher
    ADD COLUMN display_name varchar(100) NOT NULL DEFAULT '';

ALTER TABLE teacher
    ADD CONSTRAINT teacher_display_name_length
    CHECK (char_length(display_name) <= 100 AND (display_name = '' OR char_length(btrim(display_name)) BETWEEN 1 AND 100));

UPDATE teacher SET display_name = 'Teacher Demo A' WHERE username = 'demo-a' AND display_name = '';
UPDATE teacher SET display_name = 'Teacher Demo B' WHERE username = 'demo-b' AND display_name = '';

CREATE TABLE system_secret (
    name varchar(64) PRIMARY KEY CHECK (char_length(btrim(name)) BETWEEN 1 AND 64),
    secret_hash varchar(255) NOT NULL CHECK (char_length(secret_hash) > 0),
    updated_at timestamptz(3) NOT NULL
);

ALTER TABLE student_profile
    ADD COLUMN language varchar(8) NOT NULL DEFAULT 'en'
    CHECK (language IN ('en', 'ms'));

ALTER TABLE activity_version
    ADD COLUMN catalog_status varchar(16) NOT NULL DEFAULT 'ACTIVE'
    CHECK (catalog_status IN ('ACTIVE', 'RETIRED'));

UPDATE activity_version
    SET catalog_status = 'RETIRED'
    WHERE activity_id = 'asas-komunikasi-ms' AND version = 1;

CREATE TABLE activity_localization (
    activity_id varchar(64) NOT NULL,
    version integer NOT NULL,
    locale varchar(8) NOT NULL CHECK (locale IN ('en', 'ms')),
    title varchar(100) NOT NULL,
    items_json jsonb NOT NULL CHECK (jsonb_typeof(items_json) = 'array'),
    resources_json jsonb NOT NULL CHECK (jsonb_typeof(resources_json) = 'array'),
    digest char(64) NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    created_at timestamptz(3) NOT NULL,
    PRIMARY KEY (activity_id, version, locale),
    FOREIGN KEY (activity_id, version) REFERENCES activity_version(activity_id, version)
);

DROP INDEX attempt_student_ended_idx;
CREATE INDEX attempt_student_ended_idx ON attempt(student_id, ended_at DESC, id DESC)
    INCLUDE(activity_id, activity_version, state, received_at, active_ms, counts_json, context_id);

DROP INDEX attempt_student_activity_ended_idx;
CREATE INDEX attempt_student_activity_ended_idx ON attempt(student_id, activity_id, ended_at DESC, id DESC)
    INCLUDE(activity_version, state, received_at, active_ms, counts_json, context_id);

CREATE INDEX attempt_context_activity_idx ON attempt(context_id, activity_id, activity_version)
    INCLUDE(state, ended_at, id);
