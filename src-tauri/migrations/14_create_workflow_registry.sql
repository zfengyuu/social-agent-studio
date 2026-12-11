CREATE TABLE workflow_templates (
    template_key TEXT PRIMARY KEY NOT NULL CHECK (
        length(template_key) = 4
        AND template_key GLOB 'W[0-9][0-9][0-9]'
    ),
    platform TEXT NOT NULL CHECK (
        platform IN ('facebook', 'tiktok', 'youtube', 'threads', 'instagram', 'x', 'reddit', 'whatsapp', 'google_flow')
    ),
    category TEXT NOT NULL CHECK (
        category IN ('publish', 'engage', 'browse', 'inbox', 'account', 'media')
    ),
    title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 240),
    reference_status TEXT NOT NULL CHECK (
        reference_status IN ('TODO', 'IN_PROGRESS', 'REVIEW', 'DONE', 'BLOCKED', 'DEFERRED')
    ),
    capability_status TEXT NOT NULL DEFAULT 'catalog_only' CHECK (
        capability_status = 'catalog_only'
    ),
    template_version INTEGER NOT NULL DEFAULT 1 CHECK (template_version > 0),
    dependencies_json TEXT NOT NULL CHECK (
        json_valid(dependencies_json) AND json_type(dependencies_json, '$') = 'array'
    ),
    objective TEXT NOT NULL CHECK (length(objective) BETWEEN 1 AND 2000),
    safeguards TEXT NOT NULL CHECK (length(safeguards) BETWEEN 1 AND 2000),
    source_path TEXT NOT NULL CHECK (source_path GLOB 'docs/phases/P05/W[0-9][0-9][0-9].md'),
    input_schema_json TEXT NOT NULL CHECK (
        json_valid(input_schema_json)
        AND json_type(input_schema_json, '$') = 'object'
        AND json_extract(input_schema_json, '$.type') = 'object'
        AND json_type(input_schema_json, '$.properties') = 'object'
        AND json_type(input_schema_json, '$.additionalProperties') IS 'false'
        AND json_extract(input_schema_json, '$.additionalProperties') = 0
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    )
);

CREATE INDEX workflow_templates_filter_order
    ON workflow_templates(platform, category, reference_status, title COLLATE NOCASE);

CREATE TABLE workflows (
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
    template_key TEXT NOT NULL REFERENCES workflow_templates(template_key) ON DELETE RESTRICT,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    state TEXT NOT NULL DEFAULT 'draft' CHECK (state = 'draft'),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    )
);

CREATE INDEX workflows_workspace_created
    ON workflows(workspace_id, created_at DESC, id);

CREATE TABLE workflow_versions (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK (version > 0),
    inputs_json TEXT NOT NULL CHECK (
        json_valid(inputs_json) AND json_type(inputs_json, '$') = 'object'
    ),
    input_schema_json TEXT NOT NULL CHECK (
        json_valid(input_schema_json)
        AND json_type(input_schema_json, '$') = 'object'
        AND json_extract(input_schema_json, '$.type') = 'object'
        AND json_type(input_schema_json, '$.properties') = 'object'
        AND json_type(input_schema_json, '$.additionalProperties') IS 'false'
        AND json_extract(input_schema_json, '$.additionalProperties') = 0
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    PRIMARY KEY (workflow_id, version)
);

CREATE TRIGGER workflow_versions_require_next_version
BEFORE INSERT ON workflow_versions
WHEN NEW.version != COALESCE((
    SELECT MAX(version) + 1 FROM workflow_versions WHERE workflow_id = NEW.workflow_id
), 1)
BEGIN
    SELECT RAISE(ABORT, 'workflow version must increase monotonically');
END;

CREATE TRIGGER workflow_versions_immutable_update
BEFORE UPDATE ON workflow_versions
BEGIN
    SELECT RAISE(ABORT, 'workflow versions are immutable');
END;

CREATE TRIGGER workflow_versions_immutable_delete
BEFORE DELETE ON workflow_versions
WHEN EXISTS (SELECT 1 FROM workflows WHERE id = OLD.workflow_id)
BEGIN
    SELECT RAISE(ABORT, 'workflow versions are immutable');
END;
