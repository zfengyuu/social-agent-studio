CREATE TABLE app_metadata_next (
    key TEXT PRIMARY KEY NOT NULL CHECK (length(key) > 0),
    value_json TEXT NOT NULL CHECK (json_valid(value_json)),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    )
);

INSERT INTO app_metadata_next (key, value_json, created_at, updated_at)
SELECT key, value_json, updated_at, updated_at
FROM app_metadata;

DROP TABLE app_metadata;
ALTER TABLE app_metadata_next RENAME TO app_metadata;
