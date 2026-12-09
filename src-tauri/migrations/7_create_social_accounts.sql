CREATE TABLE social_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    platform TEXT NOT NULL CHECK (
        length(platform) BETWEEN 1 AND 40
        AND platform = lower(trim(platform))
        AND platform GLOB '[a-z0-9]*'
        AND platform NOT GLOB '*[^a-z0-9._-]*'
    ),
    external_id TEXT NOT NULL CHECK (
        length(trim(external_id)) BETWEEN 1 AND 160
        AND external_id = trim(external_id)
        AND instr(external_id, char(10)) = 0
        AND instr(external_id, char(13)) = 0
    ),
    health TEXT NOT NULL DEFAULT 'needs_human'
        CHECK (health IN ('needs_human', 'verified', 'expired')),
    verified_at TEXT CHECK (
        verified_at IS NULL
        OR strftime('%Y-%m-%dT%H:%M:%fZ', verified_at) = verified_at
    ),
    checked_at TEXT CHECK (
        checked_at IS NULL
        OR strftime('%Y-%m-%dT%H:%M:%fZ', checked_at) = checked_at
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    CHECK (
        (health = 'verified' AND verified_at IS NOT NULL)
        OR (health != 'verified' AND verified_at IS NULL)
    ),
    UNIQUE (profile_id, platform COLLATE NOCASE, external_id COLLATE NOCASE)
);

CREATE INDEX social_accounts_profile_health ON social_accounts(profile_id, health);
