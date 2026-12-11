CREATE TABLE schedules (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    profile_id TEXT NOT NULL,
    name TEXT NOT NULL CHECK (
        length(trim(name)) BETWEEN 1 AND 80
        AND name = trim(name)
        AND instr(name, char(0)) = 0
    ),
    timezone TEXT NOT NULL CHECK (length(trim(timezone)) BETWEEN 1 AND 80),
    local_datetime TEXT NOT NULL CHECK (
        length(local_datetime) = 16
        AND substr(local_datetime, 5, 1) = '-'
        AND substr(local_datetime, 8, 1) = '-'
        AND substr(local_datetime, 11, 1) = 'T'
        AND substr(local_datetime, 14, 1) = ':'
    ),
    scheduled_for_utc TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%SZ', scheduled_for_utc) = scheduled_for_utc
    ),
    offset_seconds INTEGER NOT NULL CHECK (offset_seconds BETWEEN -50_400 AND 50_400),
    source_urls_json TEXT NOT NULL CHECK (
        length(CAST(source_urls_json AS BLOB)) BETWEEN 4 AND 50_000
        AND json_valid(source_urls_json)
        AND json_type(source_urls_json) = 'array'
        AND json_array_length(source_urls_json) BETWEEN 1 AND 20
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (id, workspace_id, profile_id),
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE schedule_occurrences (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    schedule_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (
        state IN ('scheduled', 'running', 'completed', 'failed', 'missed', 'cancelled')
    ),
    job_batch_id TEXT,
    missed_reason TEXT CHECK (
        missed_reason IS NULL OR missed_reason IN (
            'app_closed', 'workspace_not_selected', 'profile_inactive',
            'worker_unavailable', 'profile_busy', 'interrupted_after_enqueue',
            'invalid_schedule_data'
        )
    ),
    failure_reason TEXT CHECK (
        failure_reason IS NULL OR failure_reason IN (
            'unsupported_source', 'profile_not_running', 'profile_busy',
            'profile_not_owned', 'worker_input_blocked', 'read_timed_out',
            'read_failed', 'process_interrupted', 'batch_cancelled',
            'unknown_result', 'dispatch_failed'
        )
    ),
    claimed_at TEXT CHECK (
        claimed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', claimed_at) = claimed_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (schedule_id),
    UNIQUE (job_batch_id),
    CHECK (
        (state = 'scheduled' AND job_batch_id IS NULL AND missed_reason IS NULL AND failure_reason IS NULL AND claimed_at IS NULL)
        OR (state = 'running' AND job_batch_id IS NOT NULL AND missed_reason IS NULL AND failure_reason IS NULL AND claimed_at IS NOT NULL)
        OR (state = 'completed' AND job_batch_id IS NOT NULL AND missed_reason IS NULL AND failure_reason IS NULL AND claimed_at IS NOT NULL)
        OR (state = 'failed' AND job_batch_id IS NOT NULL AND missed_reason IS NULL AND failure_reason IS NOT NULL AND claimed_at IS NOT NULL)
        OR (state = 'missed' AND missed_reason IS NOT NULL AND failure_reason IS NULL)
        OR (state = 'cancelled' AND job_batch_id IS NULL AND missed_reason IS NULL AND failure_reason IS NULL)
    ),
    FOREIGN KEY (schedule_id, workspace_id, profile_id)
        REFERENCES schedules(id, workspace_id, profile_id) ON DELETE CASCADE,
    FOREIGN KEY (job_batch_id, workspace_id, profile_id)
        REFERENCES job_batches(id, workspace_id, profile_id) ON DELETE RESTRICT
);

CREATE INDEX schedules_workspace_due
    ON schedules(workspace_id, scheduled_for_utc);
CREATE INDEX schedule_occurrences_state
    ON schedule_occurrences(state, updated_at);

CREATE TRIGGER schedules_immutable_scope
BEFORE UPDATE OF id, workspace_id, profile_id, name, timezone, local_datetime,
                 scheduled_for_utc, offset_seconds, source_urls_json, created_at
ON schedules
BEGIN
    SELECT RAISE(ABORT, 'schedule scope is immutable');
END;

CREATE TRIGGER schedule_occurrences_immutable_scope
BEFORE UPDATE OF id, schedule_id, workspace_id, profile_id
ON schedule_occurrences
BEGIN
    SELECT RAISE(ABORT, 'schedule occurrence scope is immutable');
END;

CREATE TRIGGER schedule_occurrences_legal_state_transition
BEFORE UPDATE OF state ON schedule_occurrences
WHEN NOT (
    (OLD.state = 'scheduled' AND NEW.state IN ('running', 'missed', 'cancelled'))
    OR (OLD.state = 'running' AND NEW.state IN ('completed', 'failed', 'missed'))
)
BEGIN
    SELECT RAISE(ABORT, 'invalid schedule occurrence state transition');
END;
