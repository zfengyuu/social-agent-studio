CREATE TABLE action_approvals (
    id TEXT PRIMARY KEY NOT NULL CHECK (
        length(id) = 36
        AND substr(id, 9, 1) = '-'
        AND substr(id, 14, 1) = '-'
        AND substr(id, 19, 1) = '-'
        AND substr(id, 24, 1) = '-'
        AND id = lower(id)
    ),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    identity_target_id TEXT NOT NULL REFERENCES identity_targets(id) ON DELETE CASCADE,
    identity_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('publish_post', 'reply_comment')),
    payload_version INTEGER NOT NULL CHECK (payload_version = 1),
    payload_json TEXT NOT NULL CHECK (
        length(CAST(payload_json AS BLOB)) BETWEEN 2 AND 98_304
        AND json_valid(payload_json)
        AND json_type(payload_json) = 'object'
    ),
    payload_hash TEXT NOT NULL CHECK (
        length(payload_hash) = 64
        AND payload_hash = lower(payload_hash)
        AND payload_hash NOT GLOB '*[^0-9a-f]*'
    ),
    state TEXT NOT NULL CHECK (state IN ('pending', 'approved', 'rejected', 'consumed')),
    expires_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', expires_at) = expires_at
    ),
    created_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', created_at) = created_at
    ),
    decided_at TEXT CHECK (
        decided_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', decided_at) = decided_at
    ),
    consumed_at TEXT CHECK (
        consumed_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', consumed_at) = consumed_at
    ),
    FOREIGN KEY (identity_id, workspace_id)
        REFERENCES social_identities(id, workspace_id) ON DELETE CASCADE,
    FOREIGN KEY (target_id, workspace_id)
        REFERENCES social_targets(id, workspace_id) ON DELETE CASCADE,
    CHECK (
        (state = 'pending' AND decided_at IS NULL AND consumed_at IS NULL)
        OR (state IN ('approved', 'rejected') AND decided_at IS NOT NULL AND consumed_at IS NULL)
        OR (state = 'consumed' AND decided_at IS NOT NULL AND consumed_at IS NOT NULL)
    ),
    UNIQUE (id, workspace_id)
);

CREATE INDEX action_approvals_workspace_state_created
    ON action_approvals(workspace_id, state, created_at DESC);
CREATE INDEX action_approvals_scope_expiry
    ON action_approvals(workspace_id, identity_id, target_id, action, expires_at);

CREATE TRIGGER action_approvals_identity_target_insert
BEFORE INSERT ON action_approvals
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND identity_targets.identity_id = NEW.identity_id
        AND identity_targets.target_id = NEW.target_id
)
BEGIN
    SELECT RAISE(ABORT, 'action approval identity-target scope mismatch');
END;

CREATE TRIGGER action_approvals_identity_target_update
BEFORE UPDATE OF identity_target_id, identity_id, target_id, workspace_id ON action_approvals
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND identity_targets.identity_id = NEW.identity_id
        AND identity_targets.target_id = NEW.target_id
)
BEGIN
    SELECT RAISE(ABORT, 'action approval identity-target scope mismatch');
END;

CREATE TRIGGER action_approvals_immutable_scope
BEFORE UPDATE OF workspace_id, identity_target_id, identity_id, target_id, action,
                 payload_version, payload_json, payload_hash, expires_at, created_at
ON action_approvals
BEGIN
    SELECT RAISE(ABORT, 'action approval scope is immutable');
END;

CREATE TRIGGER action_approvals_legal_state_transition
BEFORE UPDATE OF state ON action_approvals
WHEN NOT (
    (OLD.state = 'pending' AND NEW.state IN ('approved', 'rejected'))
    OR (OLD.state = 'approved' AND NEW.state = 'consumed')
)
BEGIN
    SELECT RAISE(ABORT, 'invalid action approval state transition');
END;
