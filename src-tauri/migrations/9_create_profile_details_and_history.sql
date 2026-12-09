ALTER TABLE profiles ADD COLUMN notes TEXT NOT NULL DEFAULT '' CHECK (
    length(notes) <= 2000
);

CREATE TABLE social_account_health_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
    health TEXT NOT NULL CHECK (health IN ('needs_human', 'verified', 'expired')),
    checked_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', checked_at) = checked_at
    ),
    source TEXT NOT NULL CHECK (source = 'user_confirmation')
);

CREATE INDEX social_account_health_checks_account_sequence
    ON social_account_health_checks(account_id, id DESC);

INSERT INTO social_account_health_checks (account_id, health, checked_at, source)
SELECT id, health, checked_at, 'user_confirmation'
FROM social_accounts
WHERE checked_at IS NOT NULL;

CREATE TABLE profile_incidents (
    id TEXT PRIMARY KEY NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    social_account_id TEXT REFERENCES social_accounts(id) ON DELETE SET NULL,
    opening_check_sequence INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind = 'login_failure'),
    status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
    opened_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', opened_at) = opened_at
    ),
    resolved_at TEXT CHECK (
        resolved_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', resolved_at) = resolved_at
    ),
    CHECK (
        (status = 'open' AND resolved_at IS NULL)
        OR (status = 'resolved' AND resolved_at IS NOT NULL)
    )
);

CREATE INDEX profile_incidents_profile_status_opened
    ON profile_incidents(profile_id, status, opened_at DESC);
CREATE UNIQUE INDEX profile_incidents_one_open_login_failure
    ON profile_incidents(social_account_id, kind)
    WHERE status = 'open' AND social_account_id IS NOT NULL;

WITH expired_accounts AS (
    SELECT social_accounts.id AS account_id, social_accounts.profile_id,
           social_accounts.checked_at,
           (SELECT MAX(health_checks.id) FROM social_account_health_checks AS health_checks
            WHERE health_checks.account_id = social_accounts.id) AS check_sequence
    FROM social_accounts
    WHERE social_accounts.health = 'expired' AND social_accounts.checked_at IS NOT NULL
)
INSERT INTO profile_incidents (
    id, profile_id, social_account_id, opening_check_sequence, kind, status,
    opened_at, resolved_at
)
SELECT lower(
           substr(hex(randomblob(4)), 1, 8) || '-' ||
           substr(hex(randomblob(2)), 1, 4) || '-4' ||
           substr(hex(randomblob(2)), 2, 3) || '-' ||
           substr('89ab', (random() & 3) + 1, 1) ||
           substr(hex(randomblob(2)), 2, 3) || '-' ||
           hex(randomblob(6))
       ),
       profile_id, account_id, check_sequence, 'login_failure', 'open', checked_at, NULL
FROM expired_accounts;

CREATE TABLE profile_session_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    session_opened_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', session_opened_at) = session_opened_at
    ),
    observed_state TEXT NOT NULL CHECK (
        observed_state IN ('launching', 'running', 'closed', 'expired')
    ),
    observed_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', observed_at) = observed_at
    )
);

CREATE INDEX profile_session_history_profile_time
    ON profile_session_history(profile_id, observed_at DESC, id DESC);

INSERT INTO profile_session_history (profile_id, session_opened_at, observed_state, observed_at)
SELECT profile_id, opened_at, state, heartbeat_at FROM browser_sessions;
