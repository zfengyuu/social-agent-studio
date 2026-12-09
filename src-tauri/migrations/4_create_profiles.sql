CREATE TABLE profiles (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    storage_key TEXT NOT NULL UNIQUE CHECK (
        length(storage_key) = 36
        AND substr(storage_key, 9, 1) = '-'
        AND substr(storage_key, 14, 1) = '-'
        AND substr(storage_key, 19, 1) = '-'
        AND substr(storage_key, 24, 1) = '-'
        AND storage_key = lower(storage_key)
    ),
    status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    archived_at TEXT CHECK (
        archived_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', archived_at) = archived_at
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    CHECK ((status = 'active' AND archived_at IS NULL) OR
           (status = 'archived' AND archived_at IS NOT NULL))
);

CREATE INDEX profiles_workspace_status_created
    ON profiles(workspace_id, status, created_at);
