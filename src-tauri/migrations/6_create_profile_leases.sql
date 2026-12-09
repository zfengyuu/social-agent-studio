CREATE TABLE profile_leases (
    profile_id TEXT PRIMARY KEY NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL CHECK (
        length(owner_id) = 36
        AND substr(owner_id, 9, 1) = '-'
        AND substr(owner_id, 14, 1) = '-'
        AND substr(owner_id, 19, 1) = '-'
        AND substr(owner_id, 24, 1) = '-'
        AND owner_id = lower(owner_id)
    ),
    control_mode TEXT NOT NULL CHECK (control_mode IN ('worker', 'paused', 'manual')),
    heartbeat_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', heartbeat_at) = heartbeat_at
    ),
    expires_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) = expires_at
    ),
    UNIQUE (profile_id, owner_id)
);

CREATE INDEX profile_leases_expiry ON profile_leases(expires_at);

CREATE TABLE browser_sessions (
    profile_id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('launching', 'running')),
    opened_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', opened_at) = opened_at
    ),
    heartbeat_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', heartbeat_at) = heartbeat_at
    ),
    FOREIGN KEY (profile_id, owner_id)
        REFERENCES profile_leases(profile_id, owner_id) ON DELETE CASCADE
);

CREATE INDEX browser_sessions_owner ON browser_sessions(owner_id);
