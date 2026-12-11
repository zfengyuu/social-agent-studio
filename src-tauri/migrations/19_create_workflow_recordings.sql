CREATE TABLE workflow_recordings (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
        AND replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    state TEXT NOT NULL DEFAULT 'draft' CHECK (state = 'draft'),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE(id, workspace_id)
);

CREATE INDEX workflow_recordings_workspace_created
    ON workflow_recordings(workspace_id, created_at DESC, id);

CREATE TABLE workflow_recording_versions (
    recording_id TEXT NOT NULL REFERENCES workflow_recordings(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    fixture_id TEXT NOT NULL CHECK (fixture_id = 'local_sample_v1'),
    sealed INTEGER NOT NULL DEFAULT 0 CHECK (sealed IN (0, 1)),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    PRIMARY KEY (recording_id, version)
);

CREATE TRIGGER workflow_recording_versions_require_next_version
BEFORE INSERT ON workflow_recording_versions
WHEN NEW.version != COALESCE((
    SELECT MAX(version) + 1 FROM workflow_recording_versions
    WHERE recording_id = NEW.recording_id
), 1)
OR EXISTS (
    SELECT 1 FROM workflow_recording_versions
    WHERE recording_id = NEW.recording_id AND sealed = 0
)
BEGIN
    SELECT RAISE(ABORT, 'workflow recording version must increase monotonically');
END;

CREATE TRIGGER workflow_recording_versions_immutable_update
BEFORE UPDATE ON workflow_recording_versions
WHEN NOT (
    OLD.sealed = 0
    AND NEW.sealed = 1
    AND NEW.recording_id = OLD.recording_id
    AND NEW.version = OLD.version
    AND NEW.fixture_id = OLD.fixture_id
    AND NEW.created_at = OLD.created_at
)
BEGIN
    SELECT RAISE(ABORT, 'workflow recording versions are immutable except finalization');
END;

CREATE TRIGGER workflow_recording_versions_immutable_delete
BEFORE DELETE ON workflow_recording_versions
WHEN EXISTS (SELECT 1 FROM workflow_recordings WHERE id = OLD.recording_id)
BEGIN
    SELECT RAISE(ABORT, 'workflow recording versions are immutable');
END;

CREATE TABLE workflow_steps (
    recording_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 49),
    action TEXT NOT NULL CHECK (action IN ('fill_redacted', 'select_option', 'click')),
    target_key TEXT NOT NULL CHECK (
        target_key IN ('sample-title', 'sample-category', 'save-local-sample')
    ),
    option_key TEXT,
    PRIMARY KEY (recording_id, version, ordinal),
    FOREIGN KEY (recording_id, version)
        REFERENCES workflow_recording_versions(recording_id, version) ON DELETE CASCADE,
    CHECK (
        (action = 'fill_redacted' AND target_key = 'sample-title' AND option_key IS NULL)
        OR (action = 'select_option' AND target_key = 'sample-category'
            AND (option_key IS 'draft' OR option_key IS 'review'))
        OR (action = 'click' AND target_key = 'save-local-sample' AND option_key IS NULL)
    )
);

CREATE TRIGGER workflow_steps_require_unsealed_version
BEFORE INSERT ON workflow_steps
WHEN COALESCE((
    SELECT sealed FROM workflow_recording_versions
    WHERE recording_id = NEW.recording_id AND version = NEW.version
), 1) != 0
BEGIN
    SELECT RAISE(ABORT, 'workflow recording version is already sealed');
END;

CREATE TRIGGER workflow_steps_require_next_ordinal
BEFORE INSERT ON workflow_steps
WHEN NEW.ordinal != (
    SELECT COUNT(*) FROM workflow_steps
    WHERE recording_id = NEW.recording_id AND version = NEW.version
)
BEGIN
    SELECT RAISE(ABORT, 'workflow recording steps must be contiguous');
END;

CREATE TRIGGER workflow_steps_immutable_update
BEFORE UPDATE ON workflow_steps
BEGIN
    SELECT RAISE(ABORT, 'workflow recording steps are immutable');
END;

CREATE TRIGGER workflow_steps_immutable_delete
BEFORE DELETE ON workflow_steps
WHEN EXISTS (
    SELECT 1 FROM workflow_recording_versions
    WHERE recording_id = OLD.recording_id AND version = OLD.version
)
BEGIN
    SELECT RAISE(ABORT, 'workflow recording steps are immutable');
END;
