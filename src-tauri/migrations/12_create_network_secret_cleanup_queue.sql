-- Keep opaque Keychain references durable after a configuration mutation commits.
-- This queue intentionally has no workspace/config foreign key because the owning
-- configuration may already have been deleted when Keychain is unavailable.
CREATE TABLE network_secret_cleanup_queue (
    secret_ref TEXT PRIMARY KEY NOT NULL CHECK (
        length(secret_ref) = 36
        AND substr(secret_ref, 9, 1) = '-'
        AND substr(secret_ref, 14, 1) = '-'
        AND substr(secret_ref, 19, 1) = '-'
        AND substr(secret_ref, 24, 1) = '-'
        AND secret_ref = lower(secret_ref)
    ),
    queued_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', queued_at) = queued_at
    )
);
