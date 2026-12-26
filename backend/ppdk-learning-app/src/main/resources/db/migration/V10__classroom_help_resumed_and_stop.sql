-- Classroom v2.1 (UX2-03 & UX2-04):
-- 1. Add orthogonal student_resumed_at timestamp on device_help_request so student
--    "Continue learning" preserves teacher visibility until explicit Dismiss/Resolve or release.
-- 2. Extend device_help_request.reason CHECK constraint to permit first-class 'session_stopped'.

ALTER TABLE device_help_request
    ADD COLUMN student_resumed_at timestamptz(3);

ALTER TABLE device_help_request
    DROP CONSTRAINT IF EXISTS device_help_request_reason_check;

ALTER TABLE device_help_request
    ADD CONSTRAINT device_help_request_reason_check
        CHECK (reason IN ('learner_button','attempt_pause','plan','result','all_ended','recovery','session_stopped'));
