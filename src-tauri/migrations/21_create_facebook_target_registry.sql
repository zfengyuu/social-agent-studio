CREATE UNIQUE INDEX identity_targets_id_workspace
    ON identity_targets(id, workspace_id);

CREATE TABLE facebook_target_reviews (
    identity_target_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    access_state TEXT NOT NULL CHECK (
        access_state IN ('unverified', 'public', 'authorized', 'denied')
    ),
    posting_permission TEXT NOT NULL CHECK (
        posting_permission IN ('unknown', 'allowed', 'restricted', 'denied')
    ),
    source TEXT NOT NULL CHECK (source = 'user_confirmation'),
    reviewed_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', reviewed_at) = reviewed_at
    ),
    PRIMARY KEY(identity_target_id, workspace_id),
    FOREIGN KEY(identity_target_id, workspace_id)
        REFERENCES identity_targets(id, workspace_id) ON DELETE CASCADE
);

CREATE TABLE facebook_page_url_confirmations (
    identity_target_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source = 'user_confirmation'),
    confirmed_at TEXT NOT NULL CHECK (
        strftime('%Y-%m-%dT%H:%M:%fZ', confirmed_at) = confirmed_at
    ),
    PRIMARY KEY(identity_target_id, workspace_id),
    FOREIGN KEY(identity_target_id, workspace_id)
        REFERENCES identity_targets(id, workspace_id) ON DELETE CASCADE
);

CREATE TABLE group_memberships (
    identity_target_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    membership_state TEXT NOT NULL DEFAULT 'pending' CHECK (
        membership_state IN ('pending', 'joined', 'not_member')
    ),
    source TEXT CHECK (source IS NULL OR source = 'user_confirmation'),
    checked_at TEXT CHECK (
        checked_at IS NULL OR strftime('%Y-%m-%dT%H:%M:%fZ', checked_at) = checked_at
    ),
    relevance_note TEXT CHECK (
        relevance_note IS NULL OR (
            length(trim(relevance_note)) BETWEEN 1 AND 1000
            AND relevance_note = trim(relevance_note)
            AND instr(relevance_note, char(10)) = 0
            AND instr(relevance_note, char(13)) = 0
        )
    ),
    PRIMARY KEY(identity_target_id, workspace_id),
    FOREIGN KEY(identity_target_id, workspace_id)
        REFERENCES identity_targets(id, workspace_id) ON DELETE CASCADE,
    CHECK (
        (membership_state = 'pending' AND source IS NULL AND checked_at IS NULL)
        OR (membership_state IN ('joined', 'not_member')
            AND source = 'user_confirmation' AND checked_at IS NOT NULL)
    )
);

CREATE INDEX facebook_target_reviews_workspace_reviewed
    ON facebook_target_reviews(workspace_id, reviewed_at DESC);
CREATE INDEX group_memberships_workspace_state
    ON group_memberships(workspace_id, membership_state);

CREATE TRIGGER social_targets_facebook_url_insert
BEFORE INSERT ON social_targets
WHEN NEW.platform = 'facebook'
    AND NEW.kind IN ('page', 'group')
    AND (
        NOT (
            lower(NEW.canonical_url) LIKE 'https://facebook.com/%'
            OR lower(NEW.canonical_url) LIKE 'https://www.facebook.com/%'
            OR lower(NEW.canonical_url) LIKE 'https://m.facebook.com/%'
        )
        OR instr(NEW.canonical_url, '?') > 0
        OR instr(NEW.canonical_url, '#') > 0
    )
BEGIN
    SELECT RAISE(ABORT, 'facebook target URL host mismatch');
END;

CREATE TRIGGER social_targets_facebook_url_update
BEFORE UPDATE OF platform, kind, canonical_url ON social_targets
WHEN NEW.platform = 'facebook'
    AND NEW.kind IN ('page', 'group')
    AND (
        NOT (
            lower(NEW.canonical_url) LIKE 'https://facebook.com/%'
            OR lower(NEW.canonical_url) LIKE 'https://www.facebook.com/%'
            OR lower(NEW.canonical_url) LIKE 'https://m.facebook.com/%'
        )
        OR instr(NEW.canonical_url, '?') > 0
        OR instr(NEW.canonical_url, '#') > 0
    )
BEGIN
    SELECT RAISE(ABORT, 'facebook target URL host mismatch');
END;

CREATE TRIGGER facebook_target_reviews_insert
BEFORE INSERT ON facebook_target_reviews
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    JOIN social_identities ON social_identities.id = identity_targets.identity_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind IN ('page', 'group')
        AND (social_targets.kind = 'group' OR (
            social_identities.kind = 'page'
            AND social_targets.external_id = social_identities.external_id
        ))
)
BEGIN
    SELECT RAISE(ABORT, 'facebook review target mismatch');
END;

CREATE TRIGGER facebook_page_url_confirmations_insert
BEFORE INSERT ON facebook_page_url_confirmations
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    JOIN social_identities ON social_identities.id = identity_targets.identity_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'page'
        AND social_targets.external_id = social_identities.external_id
        AND social_identities.kind = 'page'
        AND (
            lower(social_targets.canonical_url) LIKE 'https://facebook.com/%'
            OR lower(social_targets.canonical_url) LIKE 'https://www.facebook.com/%'
            OR lower(social_targets.canonical_url) LIKE 'https://m.facebook.com/%'
        )
        AND instr(social_targets.canonical_url, '?') = 0
        AND instr(social_targets.canonical_url, '#') = 0
)
BEGIN
    SELECT RAISE(ABORT, 'facebook page URL confirmation mismatch');
END;

CREATE TRIGGER facebook_page_url_confirmations_update
BEFORE UPDATE OF identity_target_id, workspace_id ON facebook_page_url_confirmations
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    JOIN social_identities ON social_identities.id = identity_targets.identity_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'page'
        AND social_targets.external_id = social_identities.external_id
        AND social_identities.kind = 'page'
        AND (
            lower(social_targets.canonical_url) LIKE 'https://facebook.com/%'
            OR lower(social_targets.canonical_url) LIKE 'https://www.facebook.com/%'
            OR lower(social_targets.canonical_url) LIKE 'https://m.facebook.com/%'
        )
        AND instr(social_targets.canonical_url, '?') = 0
        AND instr(social_targets.canonical_url, '#') = 0
)
BEGIN
    SELECT RAISE(ABORT, 'facebook page URL confirmation mismatch');
END;

CREATE TRIGGER facebook_target_reviews_update
BEFORE UPDATE OF identity_target_id, workspace_id ON facebook_target_reviews
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    JOIN social_identities ON social_identities.id = identity_targets.identity_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind IN ('page', 'group')
        AND (social_targets.kind = 'group' OR (
            social_identities.kind = 'page'
            AND social_targets.external_id = social_identities.external_id
        ))
)
BEGIN
    SELECT RAISE(ABORT, 'facebook review target mismatch');
END;

CREATE TRIGGER group_memberships_insert
BEFORE INSERT ON group_memberships
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'group'
)
BEGIN
    SELECT RAISE(ABORT, 'group membership target mismatch');
END;

CREATE TRIGGER group_memberships_update
BEFORE UPDATE OF identity_target_id, workspace_id ON group_memberships
WHEN NOT EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    WHERE identity_targets.id = NEW.identity_target_id
        AND identity_targets.workspace_id = NEW.workspace_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'group'
)
BEGIN
    SELECT RAISE(ABORT, 'group membership target mismatch');
END;

CREATE TRIGGER identity_targets_facebook_page_insert
BEFORE INSERT ON identity_targets
WHEN EXISTS (
    SELECT 1 FROM social_targets
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'page'
)
AND NOT EXISTS (
    SELECT 1 FROM social_targets
    JOIN social_identities ON social_identities.id = NEW.identity_id
    JOIN social_accounts ON social_accounts.id = social_identities.account_id
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_identities.workspace_id = NEW.workspace_id
        AND social_accounts.platform = 'facebook'
        AND social_identities.kind = 'page'
        AND social_identities.external_id = social_targets.external_id
)
BEGIN
    SELECT RAISE(ABORT, 'facebook page identity mismatch');
END;

CREATE TRIGGER identity_targets_facebook_page_update
BEFORE UPDATE OF identity_id, target_id, workspace_id ON identity_targets
WHEN EXISTS (
    SELECT 1 FROM social_targets
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'page'
)
AND NOT EXISTS (
    SELECT 1 FROM social_targets
    JOIN social_identities ON social_identities.id = NEW.identity_id
    JOIN social_accounts ON social_accounts.id = social_identities.account_id
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_identities.workspace_id = NEW.workspace_id
        AND social_accounts.platform = 'facebook'
        AND social_identities.kind = 'page'
        AND social_identities.external_id = social_targets.external_id
)
BEGIN
    SELECT RAISE(ABORT, 'facebook page identity mismatch');
END;

CREATE TRIGGER identity_targets_facebook_url_insert
BEFORE INSERT ON identity_targets
WHEN EXISTS (
    SELECT 1 FROM social_targets
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind IN ('page', 'group')
        AND (
            NOT (
                lower(social_targets.canonical_url) LIKE 'https://facebook.com/%'
                OR lower(social_targets.canonical_url) LIKE 'https://www.facebook.com/%'
                OR lower(social_targets.canonical_url) LIKE 'https://m.facebook.com/%'
            )
            OR instr(social_targets.canonical_url, '?') > 0
            OR instr(social_targets.canonical_url, '#') > 0
        )
)
BEGIN
    SELECT RAISE(ABORT, 'facebook target URL host mismatch');
END;

CREATE TRIGGER identity_targets_facebook_url_update
BEFORE UPDATE OF identity_id, target_id, workspace_id ON identity_targets
WHEN EXISTS (
    SELECT 1 FROM social_targets
    WHERE social_targets.id = NEW.target_id
        AND social_targets.workspace_id = NEW.workspace_id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind IN ('page', 'group')
        AND (
            NOT (
                lower(social_targets.canonical_url) LIKE 'https://facebook.com/%'
                OR lower(social_targets.canonical_url) LIKE 'https://www.facebook.com/%'
                OR lower(social_targets.canonical_url) LIKE 'https://m.facebook.com/%'
            )
            OR instr(social_targets.canonical_url, '?') > 0
            OR instr(social_targets.canonical_url, '#') > 0
        )
)
BEGIN
    SELECT RAISE(ABORT, 'facebook target URL host mismatch');
END;

CREATE TRIGGER social_targets_facebook_page_update
BEFORE UPDATE OF platform, kind, external_id, workspace_id ON social_targets
WHEN OLD.platform = 'facebook'
    AND OLD.kind = 'page'
    AND EXISTS (
        SELECT 1 FROM identity_targets
        WHERE identity_targets.target_id = OLD.id
            AND identity_targets.workspace_id = OLD.workspace_id
    )
    AND (
        NEW.platform != 'facebook'
        OR NEW.kind != 'page'
        OR NEW.external_id IS NULL
        OR NOT EXISTS (
            SELECT 1 FROM identity_targets
        JOIN social_identities ON social_identities.id = identity_targets.identity_id
        JOIN social_accounts ON social_accounts.id = social_identities.account_id
        WHERE identity_targets.target_id = OLD.id
            AND identity_targets.workspace_id = NEW.workspace_id
            AND social_identities.workspace_id = NEW.workspace_id
            AND social_accounts.platform = 'facebook'
            AND social_identities.kind = 'page'
            AND social_identities.external_id = NEW.external_id
        )
    )
BEGIN
    SELECT RAISE(ABORT, 'facebook page identity mismatch');
END;

CREATE TRIGGER social_targets_facebook_page_url_attestation_invalidate
AFTER UPDATE OF canonical_url, platform, kind ON social_targets
WHEN OLD.platform = 'facebook'
    AND OLD.kind = 'page'
    AND (NEW.platform != 'facebook' OR NEW.kind != 'page' OR NEW.canonical_url != OLD.canonical_url)
BEGIN
    DELETE FROM facebook_page_url_confirmations
    WHERE workspace_id = OLD.workspace_id
        AND identity_target_id IN (
            SELECT id FROM identity_targets
            WHERE target_id = OLD.id AND workspace_id = OLD.workspace_id
        );
END;

CREATE TRIGGER social_identities_facebook_page_update
BEFORE UPDATE OF account_id, kind, external_id, workspace_id ON social_identities
WHEN EXISTS (
    SELECT 1 FROM identity_targets
    JOIN social_targets ON social_targets.id = identity_targets.target_id
    JOIN social_accounts ON social_accounts.id = NEW.account_id
    WHERE identity_targets.identity_id = OLD.id
        AND social_targets.platform = 'facebook'
        AND social_targets.kind = 'page'
        AND (identity_targets.workspace_id != NEW.workspace_id
            OR social_targets.workspace_id != NEW.workspace_id
            OR social_accounts.platform != 'facebook'
            OR NEW.kind != 'page'
            OR social_targets.external_id IS NULL
            OR NEW.external_id != social_targets.external_id)
)
BEGIN
    SELECT RAISE(ABORT, 'facebook page identity mismatch');
END;
