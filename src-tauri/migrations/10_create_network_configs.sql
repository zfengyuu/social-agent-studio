CREATE UNIQUE INDEX profiles_id_workspace
    ON profiles(id, workspace_id);

CREATE TABLE network_configs (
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
    protocol TEXT NOT NULL CHECK (protocol IN ('http', 'https', 'socks5')),
    host TEXT NOT NULL CHECK (length(trim(host)) BETWEEN 1 AND 255),
    port INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
    location TEXT CHECK (location IS NULL OR length(location) <= 120),
    secret_ref TEXT UNIQUE CHECK (
        secret_ref IS NULL
        OR (
            length(secret_ref) = 36
            AND substr(secret_ref, 9, 1) = '-'
            AND substr(secret_ref, 14, 1) = '-'
            AND substr(secret_ref, 19, 1) = '-'
            AND substr(secret_ref, 24, 1) = '-'
            AND secret_ref = lower(secret_ref)
        )
    ),
    last_test_at TEXT CHECK (
        last_test_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', last_test_at) = last_test_at
    ),
    last_test_state TEXT CHECK (last_test_state IS NULL OR last_test_state IN ('connected', 'failed')),
    last_test_latency_ms INTEGER CHECK (
        last_test_latency_ms IS NULL OR last_test_latency_ms >= 0
    ),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    CHECK (
        (last_test_state IS NULL AND last_test_at IS NULL)
        OR (last_test_state IS NOT NULL AND last_test_at IS NOT NULL)
    ),
    UNIQUE (id, workspace_id),
    UNIQUE (workspace_id, name COLLATE NOCASE)
);

CREATE TABLE profile_network_assignments (
    profile_id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    network_config_id TEXT NOT NULL,
    assigned_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', assigned_at) = assigned_at
    ),
    FOREIGN KEY (profile_id, workspace_id)
        REFERENCES profiles(id, workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (network_config_id, workspace_id)
        REFERENCES network_configs(id, workspace_id) ON DELETE CASCADE
);

CREATE INDEX profile_network_assignments_config
    ON profile_network_assignments(network_config_id, workspace_id);
