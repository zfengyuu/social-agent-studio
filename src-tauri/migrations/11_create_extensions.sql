CREATE TABLE extensions (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    content_hash TEXT NOT NULL CHECK (
        length(content_hash) = 64
        AND content_hash = lower(content_hash)
        AND content_hash NOT GLOB '*[^0-9a-f]*'
    ),
    name TEXT NOT NULL CHECK (
        length(trim(name)) BETWEEN 1 AND 256
        AND name = trim(name)
        AND instr(name, char(10)) = 0
        AND instr(name, char(13)) = 0
    ),
    version TEXT NOT NULL CHECK (
        length(trim(version)) BETWEEN 1 AND 128
        AND version = trim(version)
        AND instr(version, char(10)) = 0
        AND instr(version, char(13)) = 0
    ),
    description TEXT CHECK (
        description IS NULL
        OR (
            length(description) <= 1024
            AND description = trim(description)
            AND instr(description, char(10)) = 0
            AND instr(description, char(13)) = 0
        )
    ),
    permissions_json TEXT NOT NULL CHECK (
        json_valid(permissions_json) AND json_type(permissions_json) = 'array'
    ),
    optional_permissions_json TEXT NOT NULL CHECK (
        json_valid(optional_permissions_json) AND json_type(optional_permissions_json) = 'array'
    ),
    host_permissions_json TEXT NOT NULL CHECK (
        json_valid(host_permissions_json) AND json_type(host_permissions_json) = 'array'
    ),
    optional_host_permissions_json TEXT NOT NULL CHECK (
        json_valid(optional_host_permissions_json) AND json_type(optional_host_permissions_json) = 'array'
    ),
    content_script_matches_json TEXT NOT NULL CHECK (
        json_valid(content_script_matches_json) AND json_type(content_script_matches_json) = 'array'
    ),
    externally_connectable_matches_json TEXT NOT NULL CHECK (
        json_valid(externally_connectable_matches_json)
        AND json_type(externally_connectable_matches_json) = 'array'
    ),
    approved_at TEXT CHECK (
        approved_at IS NULL
        OR strftime('%Y-%m-%dT%H:%M:%fZ', approved_at) = approved_at
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (id, workspace_id),
    UNIQUE (workspace_id, content_hash)
);

CREATE TABLE profile_extensions (
    profile_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    extension_id TEXT NOT NULL,
    assigned_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', assigned_at) = assigned_at
    ),
    PRIMARY KEY (profile_id, extension_id),
    FOREIGN KEY (profile_id, workspace_id)
        REFERENCES profiles(id, workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (extension_id, workspace_id)
        REFERENCES extensions(id, workspace_id) ON DELETE CASCADE
);

CREATE INDEX extensions_workspace_name ON extensions(workspace_id, name COLLATE NOCASE);
CREATE INDEX profile_extensions_workspace_extension
    ON profile_extensions(workspace_id, extension_id);

CREATE TRIGGER extensions_content_immutable
BEFORE UPDATE OF id, workspace_id, content_hash, name, version, description,
                 permissions_json, optional_permissions_json, host_permissions_json,
                 optional_host_permissions_json, content_script_matches_json,
                 externally_connectable_matches_json, created_at
ON extensions
BEGIN
    SELECT RAISE(ABORT, 'extension content metadata is immutable');
END;

CREATE TRIGGER profile_extensions_insert_guard
BEFORE INSERT ON profile_extensions
WHEN NOT EXISTS (
    SELECT 1 FROM profiles
    WHERE profiles.id = NEW.profile_id
      AND profiles.workspace_id = NEW.workspace_id
      AND profiles.status = 'active'
) OR NOT EXISTS (
    SELECT 1 FROM extensions
    WHERE extensions.id = NEW.extension_id
      AND extensions.workspace_id = NEW.workspace_id
      AND extensions.approved_at IS NOT NULL
) OR EXISTS (
    SELECT 1 FROM profile_leases
    WHERE profile_leases.profile_id = NEW.profile_id
      AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
)
BEGIN
    SELECT RAISE(ABORT, 'extension assignment requires an active idle profile and approved extension');
END;

CREATE TRIGGER profile_extensions_delete_guard
BEFORE DELETE ON profile_extensions
WHEN EXISTS (
    SELECT 1 FROM profile_leases
    WHERE profile_leases.profile_id = OLD.profile_id
      AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
)
BEGIN
    SELECT RAISE(ABORT, 'cannot change extension assignment while profile is active');
END;

CREATE TRIGGER extensions_delete_guard
BEFORE DELETE ON extensions
WHEN EXISTS (
    SELECT 1 FROM profile_extensions
    JOIN profile_leases ON profile_leases.profile_id = profile_extensions.profile_id
    WHERE profile_extensions.extension_id = OLD.id
      AND profile_extensions.workspace_id = OLD.workspace_id
      AND profile_leases.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now')
)
BEGIN
    SELECT RAISE(ABORT, 'cannot remove extension assigned to an active profile');
END;
