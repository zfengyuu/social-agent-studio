CREATE UNIQUE INDEX profiles_workspace_id_unique
    ON profiles(workspace_id, id);

CREATE TABLE artifact_cleanup_queue (
    relative_path TEXT PRIMARY KEY NOT NULL CHECK (
        length(relative_path) = 40
        AND substr(relative_path, 37, 4) = '.png'
        AND substr(relative_path, 9, 1) = '-'
        AND substr(relative_path, 14, 1) = '-'
        AND substr(relative_path, 19, 1) = '-'
        AND substr(relative_path, 24, 1) = '-'
        AND replace(substr(relative_path, 1, 36), '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
    queued_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', queued_at) = queued_at
    )
);

CREATE TABLE artifacts (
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
    profile_id TEXT NOT NULL,
    relative_path TEXT NOT NULL UNIQUE CHECK (relative_path = id || '.png'),
    mime_type TEXT NOT NULL CHECK (mime_type = 'image/png'),
    byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
    sha256 TEXT NOT NULL CHECK (
        length(sha256) = 64
        AND sha256 NOT GLOB '*[^0-9a-f]*'
    ),
    source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 2048),
    title TEXT NOT NULL CHECK (length(title) <= 512),
    http_status INTEGER CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
    completeness TEXT NOT NULL CHECK (completeness IN ('complete', 'partial', 'empty')),
    captured_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', captured_at) = captured_at
    ),
    expires_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) = expires_at
        AND expires_at > captured_at
    ),
    FOREIGN KEY(workspace_id, profile_id)
        REFERENCES profiles(workspace_id, id) ON DELETE CASCADE
);

CREATE INDEX artifacts_profile_expiry
    ON artifacts(workspace_id, profile_id, expires_at, captured_at);

CREATE TRIGGER artifacts_enqueue_cleanup_after_delete
AFTER DELETE ON artifacts
BEGIN
    INSERT OR IGNORE INTO artifact_cleanup_queue(relative_path, queued_at)
    VALUES (OLD.relative_path, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
