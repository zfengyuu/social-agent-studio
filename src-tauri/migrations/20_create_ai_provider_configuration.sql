CREATE TABLE ai_models (
    model_id TEXT PRIMARY KEY NOT NULL CHECK (model_id = 'gpt-5.4-mini'),
    provider_key TEXT NOT NULL CHECK (provider_key = 'openai'),
    display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 80),
    max_output_tokens INTEGER NOT NULL CHECK (max_output_tokens = 16),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    UNIQUE(provider_key, model_id)
);

INSERT INTO ai_models
    (model_id, provider_key, display_name, max_output_tokens, enabled, created_at)
VALUES
    ('gpt-5.4-mini', 'openai', 'GPT-5.4 mini', 16, 1,
     strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

CREATE TABLE ai_providers (
    workspace_id TEXT PRIMARY KEY NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    provider_key TEXT NOT NULL CHECK (provider_key = 'openai'),
    model_id TEXT NOT NULL REFERENCES ai_models(model_id),
    last_test_state TEXT NOT NULL DEFAULT 'not_tested' CHECK (
        last_test_state IN (
            'not_tested', 'connected', 'invalid_key', 'forbidden', 'rate_limited',
            'unavailable', 'timeout', 'invalid_response'
        )
    ),
    last_test_at TEXT,
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    updated_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', updated_at) = updated_at
    ),
    CHECK ((last_test_state = 'not_tested') = (last_test_at IS NULL))
);

CREATE TABLE ai_usage (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
        AND replace(id, '-', '') NOT GLOB '*[^0-9a-f]*'
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    provider_key TEXT NOT NULL CHECK (provider_key = 'openai'),
    model_id TEXT NOT NULL REFERENCES ai_models(model_id),
    input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
    output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
    total_tokens INTEGER NOT NULL CHECK (total_tokens = input_tokens + output_tokens),
    latency_ms INTEGER NOT NULL CHECK (latency_ms BETWEEN 0 AND 30000),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    )
);

CREATE INDEX ai_usage_workspace_created
    ON ai_usage(workspace_id, created_at DESC, id);
