CREATE TABLE browser_launch_attempts (
    profile_id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT NOT NULL,
    attempt_token TEXT NOT NULL UNIQUE CHECK (
        length(attempt_token) = 36
        AND substr(attempt_token, 9, 1) = '-'
        AND substr(attempt_token, 14, 1) = '-'
        AND substr(attempt_token, 19, 1) = '-'
        AND substr(attempt_token, 24, 1) = '-'
        AND attempt_token = lower(attempt_token)
        AND replace(attempt_token, '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
    stage TEXT NOT NULL CHECK (stage IN ('preflight', 'started', 'closing')),
    FOREIGN KEY (profile_id, owner_id)
        REFERENCES profile_leases(profile_id, owner_id) ON DELETE CASCADE
);
