CREATE TABLE social_identities (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('personal', 'page')),
    external_id TEXT NOT NULL CHECK (
        length(trim(external_id)) BETWEEN 1 AND 160
        AND external_id = trim(external_id)
        AND instr(external_id, char(10)) = 0
        AND instr(external_id, char(13)) = 0
    ),
    display_name TEXT NOT NULL CHECK (
        length(trim(display_name)) BETWEEN 1 AND 100
        AND display_name = trim(display_name)
        AND instr(display_name, char(10)) = 0
        AND instr(display_name, char(13)) = 0
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (account_id, kind, external_id COLLATE NOCASE),
    UNIQUE (id, workspace_id)
);

CREATE TABLE social_targets (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (
        length(platform) BETWEEN 1 AND 40
        AND platform = lower(trim(platform))
        AND platform GLOB '[a-z0-9]*'
        AND platform NOT GLOB '*[^a-z0-9._-]*'
    ),
    kind TEXT NOT NULL CHECK (kind IN ('page', 'group', 'profile', 'channel', 'other')),
    canonical_url TEXT NOT NULL CHECK (
        length(canonical_url) BETWEEN 9 AND 2048
        AND canonical_url = trim(canonical_url)
        AND canonical_url LIKE 'https://%'
        AND instr(canonical_url, char(10)) = 0
        AND instr(canonical_url, char(13)) = 0
    ),
    external_id TEXT CHECK (
        external_id IS NULL
        OR (
            length(trim(external_id)) BETWEEN 1 AND 160
            AND external_id = trim(external_id)
            AND instr(external_id, char(10)) = 0
            AND instr(external_id, char(13)) = 0
        )
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    UNIQUE (workspace_id, platform, canonical_url),
    UNIQUE (id, workspace_id)
);

CREATE TABLE identity_targets (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    identity_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    permissions_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(permissions_json)),
    verified_at TEXT CHECK (
        verified_at IS NULL
        OR strftime('%Y-%m-%dT%H:%M:%fZ', verified_at) = verified_at
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    FOREIGN KEY (identity_id, workspace_id)
        REFERENCES social_identities(id, workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (target_id, workspace_id)
        REFERENCES social_targets(id, workspace_id) ON DELETE CASCADE,
    UNIQUE (identity_id, target_id)
);

CREATE INDEX social_identities_workspace_account
    ON social_identities(workspace_id, account_id);
CREATE INDEX social_targets_workspace_platform
    ON social_targets(workspace_id, platform);
CREATE INDEX identity_targets_workspace_identity
    ON identity_targets(workspace_id, identity_id);
CREATE INDEX identity_targets_workspace_target
    ON identity_targets(workspace_id, target_id);

CREATE TRIGGER social_identities_workspace_insert
BEFORE INSERT ON social_identities
WHEN NOT EXISTS (
    SELECT 1 FROM social_accounts
    JOIN profiles ON profiles.id = social_accounts.profile_id
    WHERE social_accounts.id = NEW.account_id
        AND profiles.workspace_id = NEW.workspace_id
)
BEGIN
    SELECT RAISE(ABORT, 'social identity workspace mismatch');
END;

CREATE TRIGGER social_identities_workspace_update
BEFORE UPDATE OF account_id, workspace_id ON social_identities
WHEN NOT EXISTS (
    SELECT 1 FROM social_accounts
    JOIN profiles ON profiles.id = social_accounts.profile_id
    WHERE social_accounts.id = NEW.account_id
        AND profiles.workspace_id = NEW.workspace_id
)
BEGIN
    SELECT RAISE(ABORT, 'social identity workspace mismatch');
END;

CREATE TRIGGER identity_targets_platform_insert
BEFORE INSERT ON identity_targets
WHEN NOT EXISTS (
    SELECT 1 FROM social_identities
    JOIN social_accounts ON social_accounts.id = social_identities.account_id
    JOIN social_targets ON social_targets.id = NEW.target_id
    WHERE social_identities.id = NEW.identity_id
        AND social_identities.workspace_id = NEW.workspace_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_accounts.platform = social_targets.platform
)
BEGIN
    SELECT RAISE(ABORT, 'identity target scope or platform mismatch');
END;

CREATE TRIGGER identity_targets_platform_update
BEFORE UPDATE OF identity_id, target_id, workspace_id ON identity_targets
WHEN NOT EXISTS (
    SELECT 1 FROM social_identities
    JOIN social_accounts ON social_accounts.id = social_identities.account_id
    JOIN social_targets ON social_targets.id = NEW.target_id
    WHERE social_identities.id = NEW.identity_id
        AND social_identities.workspace_id = NEW.workspace_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_accounts.platform = social_targets.platform
)
BEGIN
    SELECT RAISE(ABORT, 'identity target scope or platform mismatch');
END;

CREATE TRIGGER social_targets_platform_update
BEFORE UPDATE OF platform ON social_targets
WHEN EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_identities ON social_identities.id = identity_targets.identity_id
    JOIN social_accounts ON social_accounts.id = social_identities.account_id
    WHERE identity_targets.target_id = OLD.id
        AND social_accounts.platform != NEW.platform
)
BEGIN
    SELECT RAISE(ABORT, 'identity target platform mismatch');
END;
