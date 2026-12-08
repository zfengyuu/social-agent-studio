CREATE TABLE app_metadata (
    key TEXT PRIMARY KEY NOT NULL CHECK (length(key) > 0),
    value_json TEXT NOT NULL CHECK (json_valid(value_json)),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    )
);
