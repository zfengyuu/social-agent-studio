CREATE TABLE activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    job_id TEXT,
    job_run_id TEXT,
    step_key TEXT CHECK (
        step_key IS NULL OR step_key IN ('navigate', 'read', 'snapshot')
    ),
    event_type TEXT NOT NULL CHECK (
        event_type IN (
            'batch_created',
            'batch_state_changed',
            'job_created',
            'job_state_changed',
            'run_started',
            'run_finished',
            'step_state_changed',
            'migration_snapshot'
        )
    ),
    from_state TEXT CHECK (
        from_state IS NULL OR from_state IN (
            'queued', 'running', 'paused', 'cancelled', 'completed', 'failed',
            'succeeded', 'interrupted', 'unknown_result'
        )
    ),
    to_state TEXT NOT NULL CHECK (
        to_state IN (
            'queued', 'running', 'paused', 'cancelled', 'completed', 'failed',
            'succeeded', 'interrupted', 'unknown_result'
        )
    ),
    error_code TEXT CHECK (
        error_code IS NULL OR (length(error_code) BETWEEN 1 AND 64 AND error_code NOT GLOB '*[^a-z0-9_]*')
    ),
    occurred_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', occurred_at) = occurred_at
    ),
    CHECK (event_type <> 'step_state_changed' OR step_key IS NOT NULL),
    CHECK (step_key IS NULL OR job_run_id IS NOT NULL),
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (batch_id, workspace_id, profile_id)
        REFERENCES job_batches(id, workspace_id, profile_id) ON DELETE CASCADE,
    FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
    FOREIGN KEY (job_run_id) REFERENCES job_runs(id) ON DELETE CASCADE
);

CREATE INDEX activity_logs_workspace_time
    ON activity_logs(workspace_id, occurred_at DESC, id DESC);
CREATE INDEX activity_logs_profile_time
    ON activity_logs(workspace_id, profile_id, occurred_at DESC, id DESC);
CREATE INDEX activity_logs_batch_time
    ON activity_logs(workspace_id, batch_id, occurred_at DESC, id DESC);

CREATE TABLE audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    profile_id TEXT NOT NULL,
    batch_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (
        action IN ('batch_created', 'batch_paused', 'batch_resumed', 'batch_cancelled')
    ),
    actor TEXT NOT NULL CHECK (actor = 'user'),
    occurred_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', occurred_at) = occurred_at
    ),
    FOREIGN KEY (workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE,
    FOREIGN KEY (batch_id, workspace_id, profile_id)
        REFERENCES job_batches(id, workspace_id, profile_id) ON DELETE CASCADE
);

CREATE INDEX audit_logs_workspace_time
    ON audit_logs(workspace_id, occurred_at DESC, id DESC);
CREATE INDEX audit_logs_profile_time
    ON audit_logs(workspace_id, profile_id, occurred_at DESC, id DESC);

CREATE TRIGGER activity_logs_no_update
BEFORE UPDATE ON activity_logs
BEGIN
    SELECT RAISE(ABORT, 'activity logs are append-only');
END;

CREATE TRIGGER audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
    SELECT RAISE(ABORT, 'audit logs are append-only');
END;

-- Existing state cannot reveal old transitions or user actions. Record only original creation,
-- persisted run start/finish facts, and explicitly labeled current-state snapshots.
INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, event_type, to_state, occurred_at)
SELECT workspace_id, profile_id, id, 'batch_created', 'queued', created_at
FROM job_batches;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, event_type, to_state, occurred_at)
SELECT workspace_id, profile_id, id, 'migration_snapshot', state, updated_at
FROM job_batches;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, job_id, event_type, to_state, occurred_at)
SELECT workspace_id, profile_id, batch_id, id, 'job_created', 'queued', created_at
FROM jobs;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, job_id, event_type, to_state, occurred_at)
SELECT workspace_id, profile_id, batch_id, id, 'migration_snapshot', state, updated_at
FROM jobs;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, job_id, job_run_id, event_type, to_state, occurred_at)
SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, job_runs.id,
       'run_started', 'running', job_runs.started_at
FROM job_runs JOIN jobs ON jobs.id = job_runs.job_id;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, job_id, job_run_id, event_type, to_state, error_code, occurred_at)
SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, job_runs.id,
       'run_finished', job_runs.state, job_runs.error_code, job_runs.finished_at
FROM job_runs JOIN jobs ON jobs.id = job_runs.job_id
WHERE job_runs.state <> 'running' AND job_runs.finished_at IS NOT NULL;

INSERT INTO activity_logs
    (workspace_id, profile_id, batch_id, job_id, job_run_id, step_key, event_type, to_state, error_code, occurred_at)
SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, step_runs.job_run_id,
       step_runs.step_key, 'migration_snapshot', step_runs.state, step_runs.error_code,
       COALESCE(step_runs.finished_at, step_runs.started_at, job_runs.started_at)
FROM step_runs
JOIN job_runs ON job_runs.id = step_runs.job_run_id
JOIN jobs ON jobs.id = job_runs.job_id;

CREATE TRIGGER activity_logs_batch_insert
AFTER INSERT ON job_batches
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, event_type, to_state, occurred_at)
    VALUES (NEW.workspace_id, NEW.profile_id, NEW.id, 'batch_created', NEW.state, NEW.created_at);
END;

CREATE TRIGGER activity_logs_batch_state
AFTER UPDATE OF state ON job_batches
WHEN OLD.state <> NEW.state
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, event_type, from_state, to_state, occurred_at)
    VALUES (NEW.workspace_id, NEW.profile_id, NEW.id, 'batch_state_changed', OLD.state, NEW.state, NEW.updated_at);
END;

CREATE TRIGGER activity_logs_job_insert
AFTER INSERT ON jobs
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, job_id, event_type, to_state, occurred_at)
    VALUES (NEW.workspace_id, NEW.profile_id, NEW.batch_id, NEW.id, 'job_created', NEW.state, NEW.created_at);
END;

CREATE TRIGGER activity_logs_job_state
AFTER UPDATE OF state ON jobs
WHEN OLD.state <> NEW.state
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, job_id, event_type, from_state, to_state, occurred_at)
    VALUES (NEW.workspace_id, NEW.profile_id, NEW.batch_id, NEW.id, 'job_state_changed', OLD.state, NEW.state, NEW.updated_at);
END;

CREATE TRIGGER activity_logs_run_insert
AFTER INSERT ON job_runs
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, job_id, job_run_id, event_type, to_state, occurred_at)
    SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, NEW.id,
           'run_started', NEW.state, NEW.started_at
    FROM jobs WHERE jobs.id = NEW.job_id;
END;

CREATE TRIGGER activity_logs_run_state
AFTER UPDATE OF state ON job_runs
WHEN OLD.state <> NEW.state AND NEW.state <> 'running'
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, job_id, job_run_id, event_type, from_state, to_state, error_code, occurred_at)
    SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, NEW.id,
           'run_finished', OLD.state, NEW.state, NEW.error_code,
           COALESCE(NEW.finished_at, NEW.started_at)
    FROM jobs WHERE jobs.id = NEW.job_id;
END;

CREATE TRIGGER activity_logs_step_state
AFTER UPDATE OF state ON step_runs
WHEN OLD.state <> NEW.state
BEGIN
    INSERT INTO activity_logs
        (workspace_id, profile_id, batch_id, job_id, job_run_id, step_key, event_type, from_state, to_state, error_code, occurred_at)
    SELECT jobs.workspace_id, jobs.profile_id, jobs.batch_id, jobs.id, NEW.job_run_id, NEW.step_key,
           'step_state_changed', OLD.state, NEW.state, NEW.error_code,
           COALESCE(NEW.finished_at, NEW.started_at, job_runs.started_at)
    FROM job_runs JOIN jobs ON jobs.id = job_runs.job_id
    WHERE job_runs.id = NEW.job_run_id;
END;
