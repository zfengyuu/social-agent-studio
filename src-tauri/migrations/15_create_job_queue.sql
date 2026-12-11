CREATE TABLE job_batches (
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
    idempotency_key TEXT NOT NULL CHECK (
        length(idempotency_key) BETWEEN 36 AND 128
        AND instr(idempotency_key, char(0)) = 0
    ),
    payload_hash TEXT NOT NULL CHECK (
        length(payload_hash) = 64
        AND payload_hash = lower(payload_hash)
    ),
    state TEXT NOT NULL CHECK (
        state IN ('queued', 'running', 'paused', 'cancelled', 'completed', 'failed', 'unknown_result')
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (id, workspace_id, profile_id),
    UNIQUE (workspace_id, idempotency_key),
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE
);

CREATE TABLE jobs (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    batch_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 19),
    kind TEXT NOT NULL CHECK (kind = 'profile_read'),
    source_url TEXT NOT NULL CHECK (
        length(source_url) BETWEEN 8 AND 2_048
        AND substr(source_url, 1, 8) = 'https://'
        AND instr(source_url, '#') = 0
        AND instr(source_url, char(0)) = 0
    ),
    state TEXT NOT NULL CHECK (
        state IN ('queued', 'running', 'paused', 'cancelled', 'succeeded', 'failed', 'unknown_result')
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (batch_id, ordinal),
    FOREIGN KEY (batch_id, workspace_id, profile_id)
        REFERENCES job_batches(id, workspace_id, profile_id) ON DELETE CASCADE,
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX job_batches_one_running_per_profile
    ON job_batches(profile_id) WHERE state = 'running';

CREATE UNIQUE INDEX jobs_one_running_per_profile
    ON jobs(profile_id) WHERE state = 'running';

CREATE INDEX job_batches_workspace_state_created
    ON job_batches(workspace_id, state, created_at DESC);

CREATE INDEX jobs_batch_ordinal
    ON jobs(batch_id, ordinal);

CREATE TABLE job_runs (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL CHECK (attempt BETWEEN 1 AND 1_000_000),
    lease_owner_id TEXT NOT NULL CHECK (
        length(lease_owner_id) = 36
        AND substr(lease_owner_id, 9, 1) = '-'
        AND substr(lease_owner_id, 14, 1) = '-'
        AND substr(lease_owner_id, 19, 1) = '-'
        AND substr(lease_owner_id, 24, 1) = '-'
        AND lease_owner_id = lower(lease_owner_id)
    ),
    state TEXT NOT NULL CHECK (
        state IN ('running', 'succeeded', 'failed', 'interrupted', 'unknown_result')
    ),
    error_code TEXT CHECK (
        error_code IS NULL OR (length(error_code) BETWEEN 1 AND 64 AND error_code NOT GLOB '*[^a-z0-9_]*')
    ),
    started_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', started_at) = started_at
    ),
    finished_at TEXT CHECK (
        finished_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) = finished_at
    ),
    UNIQUE (job_id, attempt)
);

CREATE TABLE step_runs (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    job_run_id TEXT NOT NULL REFERENCES job_runs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 2),
    step_key TEXT NOT NULL CHECK (step_key IN ('navigate', 'read', 'snapshot')),
    state TEXT NOT NULL CHECK (
        state IN ('queued', 'running', 'succeeded', 'failed', 'interrupted')
    ),
    completeness TEXT CHECK (
        completeness IS NULL OR completeness IN ('complete', 'partial', 'empty')
    ),
    result_byte_count INTEGER CHECK (
        result_byte_count IS NULL OR result_byte_count BETWEEN 0 AND 5_242_880
    ),
    result_character_count INTEGER CHECK (
        result_character_count IS NULL OR result_character_count BETWEEN 0 AND 80_000
    ),
    error_code TEXT CHECK (
        error_code IS NULL OR (length(error_code) BETWEEN 1 AND 64 AND error_code NOT GLOB '*[^a-z0-9_]*')
    ),
    started_at TEXT CHECK (
        started_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', started_at) = started_at
    ),
    finished_at TEXT CHECK (
        finished_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', finished_at) = finished_at
    ),
    UNIQUE (job_run_id, ordinal),
    UNIQUE (job_run_id, step_key)
);
