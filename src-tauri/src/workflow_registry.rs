use crate::database::Database;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, Sqlite, SqlitePool, Transaction};
use std::{error::Error, fmt};
use uuid::Uuid;

const WORKFLOW_CATALOG: &str = include_str!("../resources/workflow_catalog.json");
const PLATFORMS: &[&str] = &[
    "facebook",
    "tiktok",
    "youtube",
    "threads",
    "instagram",
    "x",
    "reddit",
    "whatsapp",
    "google_flow",
];
const CATEGORIES: &[&str] = &["publish", "engage", "browse", "inbox", "account", "media"];

#[derive(Debug)]
pub(crate) enum WorkflowError {
    Database,
    InvalidSearch,
    InvalidPlatform,
    InvalidCategory,
    InvalidTemplate,
    InvalidName,
    InvalidInputs,
    InvalidWorkspaceId,
    NoWorkspaceSelected,
    WorkspaceChanged,
}

impl fmt::Display for WorkflowError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Database => "Workflow registry data is unavailable.",
            Self::InvalidSearch => "Search text must be 100 characters or fewer.",
            Self::InvalidPlatform => "Choose a supported workflow platform.",
            Self::InvalidCategory => "Choose a supported workflow category.",
            Self::InvalidTemplate => "The workflow template is unavailable.",
            Self::InvalidName => "Draft name must be between 1 and 80 characters.",
            Self::InvalidInputs => "Draft inputs do not match the template input schema.",
            Self::InvalidWorkspaceId => "The requested workspace reference is invalid.",
            Self::NoWorkspaceSelected => "Select a workspace before saving a workflow draft.",
            Self::WorkspaceChanged => {
                "The selected workspace changed. Reload the workflow registry."
            }
        })
    }
}

impl Error for WorkflowError {}

impl From<sqlx::Error> for WorkflowError {
    fn from(_error: sqlx::Error) -> Self {
        Self::Database
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CatalogSeed {
    id: String,
    title: String,
    platform: String,
    catalog_category: String,
    status: String,
    depends_on: Vec<String>,
    objective: String,
    safeguards: String,
    source_path: String,
    input_schema: Value,
}

#[derive(Debug, FromRow)]
struct WorkflowTemplateRow {
    template_key: String,
    title: String,
    platform: String,
    category: String,
    reference_status: String,
    capability_status: String,
    template_version: i64,
    dependencies_json: String,
    objective: String,
    safeguards: String,
    source_path: String,
    input_schema_json: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkflowTemplate {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub category: String,
    pub status: String,
    pub capability_status: String,
    pub template_version: i64,
    pub depends_on: Vec<String>,
    pub objective: String,
    pub safeguards: String,
    pub source_path: String,
    pub input_schema: Value,
}

#[derive(Debug, FromRow, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkflowDraftSummary {
    pub id: String,
    pub template_key: String,
    pub name: String,
    pub state: String,
    pub version: i64,
    pub created_at: String,
}

#[derive(Debug, FromRow)]
struct WorkflowDraftRow {
    id: String,
    template_key: String,
    name: String,
    state: String,
    version: i64,
    created_at: String,
}

pub(crate) async fn seed_catalog(pool: &SqlitePool) -> Result<(), WorkflowError> {
    let entries: Vec<CatalogSeed> =
        serde_json::from_str(WORKFLOW_CATALOG).map_err(|_| WorkflowError::Database)?;
    if entries.len() != 57 {
        return Err(WorkflowError::Database);
    }

    let mut transaction = pool.begin().await?;
    for entry in entries {
        let dependencies_json =
            serde_json::to_string(&entry.depends_on).map_err(|_| WorkflowError::Database)?;
        let input_schema_json =
            serde_json::to_string(&entry.input_schema).map_err(|_| WorkflowError::Database)?;
        sqlx::query(
            "INSERT INTO workflow_templates \
             (template_key, platform, category, title, reference_status, capability_status, \
              template_version, dependencies_json, objective, safeguards, source_path, \
              input_schema_json, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, 'catalog_only', 1, ?6, ?7, ?8, ?9, ?10, \
                     strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) \
             ON CONFLICT(template_key) DO UPDATE SET \
                platform = excluded.platform, \
                category = excluded.category, \
                title = excluded.title, \
                reference_status = excluded.reference_status, \
                capability_status = 'catalog_only', \
                template_version = excluded.template_version, \
                dependencies_json = excluded.dependencies_json, \
                objective = excluded.objective, \
                safeguards = excluded.safeguards, \
                source_path = excluded.source_path, \
                input_schema_json = excluded.input_schema_json, \
                updated_at = excluded.updated_at",
        )
        .bind(entry.id)
        .bind(entry.platform)
        .bind(entry.catalog_category)
        .bind(entry.title)
        .bind(entry.status)
        .bind(dependencies_json)
        .bind(entry.objective)
        .bind(entry.safeguards)
        .bind(entry.source_path)
        .bind(input_schema_json)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

pub(crate) async fn list_templates(
    database: &Database,
    search: Option<&str>,
    platform: Option<&str>,
    category: Option<&str>,
) -> Result<Vec<WorkflowTemplate>, WorkflowError> {
    let search = match search {
        Some(value) => {
            let trimmed = value.trim();
            if trimmed.chars().count() > 100 {
                return Err(WorkflowError::InvalidSearch);
            }
            (!trimmed.is_empty()).then(|| trimmed.to_lowercase())
        }
        None => None,
    };
    let platform = normalize_filter(platform, PLATFORMS, WorkflowError::InvalidPlatform)?;
    let category = normalize_filter(category, CATEGORIES, WorkflowError::InvalidCategory)?;
    let rows = sqlx::query_as::<_, WorkflowTemplateRow>(
        "SELECT template_key, title, platform, category, reference_status, capability_status, \
                template_version, dependencies_json, objective, safeguards, source_path, \
                input_schema_json \
         FROM workflow_templates ORDER BY platform, title COLLATE NOCASE, template_key",
    )
    .fetch_all(database.pool())
    .await?;

    rows.into_iter()
        .map(WorkflowTemplate::try_from)
        .collect::<Result<Vec<_>, _>>()
        .map(|templates| {
            templates
                .into_iter()
                .filter(|template| {
                    platform
                        .as_deref()
                        .is_none_or(|value| template.platform == value)
                        && category
                            .as_deref()
                            .is_none_or(|value| template.category == value)
                        && search.as_deref().is_none_or(|value| {
                            [
                                template.id.as_str(),
                                template.title.as_str(),
                                template.platform.as_str(),
                                template.category.as_str(),
                                template.objective.as_str(),
                                template.safeguards.as_str(),
                            ]
                            .iter()
                            .any(|field| field.to_lowercase().contains(value))
                                || template
                                    .depends_on
                                    .iter()
                                    .any(|dependency| dependency.to_lowercase().contains(value))
                        })
                })
                .collect()
        })
}

impl TryFrom<WorkflowTemplateRow> for WorkflowTemplate {
    type Error = WorkflowError;

    fn try_from(row: WorkflowTemplateRow) -> Result<Self, Self::Error> {
        Ok(Self {
            id: row.template_key,
            title: row.title,
            platform: row.platform,
            category: row.category,
            status: row.reference_status,
            capability_status: row.capability_status,
            template_version: row.template_version,
            depends_on: serde_json::from_str(&row.dependencies_json)
                .map_err(|_| WorkflowError::Database)?,
            objective: row.objective,
            safeguards: row.safeguards,
            source_path: row.source_path,
            input_schema: serde_json::from_str(&row.input_schema_json)
                .map_err(|_| WorkflowError::Database)?,
        })
    }
}

fn normalize_filter(
    value: Option<&str>,
    allowed: &[&str],
    error: WorkflowError,
) -> Result<Option<String>, WorkflowError> {
    let Some(value) = value else {
        return Ok(None);
    };
    let normalized = value.trim().to_ascii_lowercase();
    if normalized.is_empty() {
        return Ok(None);
    }
    if normalized.len() > 32 || !allowed.contains(&normalized.as_str()) {
        return Err(error);
    }
    Ok(Some(normalized))
}

fn validate_inputs(schema: &Value, inputs: &Value) -> Result<(), WorkflowError> {
    let schema = schema.as_object().ok_or(WorkflowError::InvalidInputs)?;
    let properties = schema
        .get("properties")
        .and_then(Value::as_object)
        .ok_or(WorkflowError::InvalidInputs)?;
    if schema.get("type").and_then(Value::as_str) != Some("object") {
        return Err(WorkflowError::InvalidInputs);
    }
    let additional_properties = schema
        .get("additionalProperties")
        .and_then(Value::as_bool)
        .ok_or(WorkflowError::InvalidInputs)?;
    let input_object = inputs.as_object().ok_or(WorkflowError::InvalidInputs)?;
    for required in schema
        .get("required")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let key = required.as_str().ok_or(WorkflowError::InvalidInputs)?;
        if !input_object.contains_key(key) {
            return Err(WorkflowError::InvalidInputs);
        }
    }
    for (key, value) in input_object {
        let Some(property_schema) = properties.get(key) else {
            if !additional_properties {
                return Err(WorkflowError::InvalidInputs);
            }
            continue;
        };
        validate_property(property_schema, value)?;
    }
    Ok(())
}

fn validate_property(schema: &Value, value: &Value) -> Result<(), WorkflowError> {
    let schema = schema.as_object().ok_or(WorkflowError::InvalidInputs)?;
    if let Some(expected) = schema.get("type").and_then(Value::as_str) {
        let matches = match expected {
            "string" => value.is_string(),
            "number" => value.as_f64().is_some(),
            "integer" => value.as_i64().is_some() || value.as_u64().is_some(),
            "boolean" => value.is_boolean(),
            "object" => value.is_object(),
            "array" => value.is_array(),
            _ => false,
        };
        if !matches {
            return Err(WorkflowError::InvalidInputs);
        }
    }
    if let Some(values) = schema.get("enum").and_then(Value::as_array)
        && !values.contains(value)
    {
        return Err(WorkflowError::InvalidInputs);
    }
    if let Some(text) = value.as_str() {
        let length = text.chars().count();
        if schema
            .get("minLength")
            .and_then(Value::as_u64)
            .is_some_and(|minimum| length < minimum as usize)
            || schema
                .get("maxLength")
                .and_then(Value::as_u64)
                .is_some_and(|maximum| length > maximum as usize)
        {
            return Err(WorkflowError::InvalidInputs);
        }
    }
    Ok(())
}

pub(crate) async fn create_draft(
    database: &Database,
    workspace_id: &str,
    template_key: &str,
    name: &str,
    inputs: &Value,
) -> Result<WorkflowDraftSummary, WorkflowError> {
    let workspace_id = Uuid::parse_str(workspace_id)
        .map_err(|_| WorkflowError::InvalidWorkspaceId)?
        .hyphenated()
        .to_string();
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(WorkflowError::InvalidName);
    }
    if !template_key.starts_with('W') || template_key.len() != 4 {
        return Err(WorkflowError::InvalidTemplate);
    }

    let mut transaction = database.pool().begin().await?;
    let selected_workspace = selected_workspace_id(&mut transaction).await?;
    match selected_workspace {
        None => return Err(WorkflowError::NoWorkspaceSelected),
        Some(selected) if selected != workspace_id => return Err(WorkflowError::WorkspaceChanged),
        Some(_) => {}
    }

    let schema_json: Option<String> = sqlx::query_scalar(
        "SELECT input_schema_json FROM workflow_templates WHERE template_key = ?1",
    )
    .bind(template_key)
    .fetch_optional(&mut *transaction)
    .await?;
    let schema_json = schema_json.ok_or(WorkflowError::InvalidTemplate)?;
    let schema: Value =
        serde_json::from_str(&schema_json).map_err(|_| WorkflowError::InvalidInputs)?;
    validate_inputs(&schema, inputs)?;
    let inputs_json = serde_json::to_string(inputs).map_err(|_| WorkflowError::InvalidInputs)?;

    let id = Uuid::new_v4().to_string();
    let created_at: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now')")
        .fetch_one(&mut *transaction)
        .await?;
    sqlx::query(
        "INSERT INTO workflows (id, workspace_id, template_key, name, state, created_at, updated_at) \
         VALUES (?1, ?2, ?3, ?4, 'draft', ?5, ?5)",
    )
    .bind(&id)
    .bind(&workspace_id)
    .bind(template_key)
    .bind(name)
    .bind(&created_at)
    .execute(&mut *transaction)
    .await?;
    sqlx::query(
        "INSERT INTO workflow_versions (workflow_id, version, inputs_json, input_schema_json, created_at) \
         VALUES (?1, 1, ?2, ?3, ?4)",
    )
    .bind(&id)
    .bind(inputs_json)
    .bind(schema_json)
    .bind(&created_at)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await?;

    Ok(WorkflowDraftSummary {
        id,
        template_key: template_key.to_owned(),
        name: name.to_owned(),
        state: "draft".to_owned(),
        version: 1,
        created_at,
    })
}

pub(crate) async fn list_drafts(
    database: &Database,
    workspace_id: &str,
) -> Result<Vec<WorkflowDraftSummary>, WorkflowError> {
    let workspace_id = Uuid::parse_str(workspace_id)
        .map_err(|_| WorkflowError::InvalidWorkspaceId)?
        .hyphenated()
        .to_string();
    let mut transaction = database.pool().begin().await?;
    let selected_workspace = selected_workspace_id(&mut transaction).await?;
    match selected_workspace {
        None => return Err(WorkflowError::NoWorkspaceSelected),
        Some(selected) if selected != workspace_id => return Err(WorkflowError::WorkspaceChanged),
        Some(_) => {}
    }
    let drafts = list_drafts_in_transaction(&mut transaction, &workspace_id).await?;
    transaction.commit().await?;
    Ok(drafts)
}

async fn selected_workspace_id(
    transaction: &mut Transaction<'_, Sqlite>,
) -> Result<Option<String>, WorkflowError> {
    sqlx::query_scalar(
        "SELECT json_extract(value_json, '$') FROM app_metadata \
         WHERE key = 'selected_workspace_id'",
    )
    .fetch_optional(&mut **transaction)
    .await
    .map_err(WorkflowError::from)
}

async fn list_drafts_in_transaction(
    transaction: &mut Transaction<'_, Sqlite>,
    workspace_id: &str,
) -> Result<Vec<WorkflowDraftSummary>, WorkflowError> {
    let rows = sqlx::query_as::<_, WorkflowDraftRow>(
        "SELECT workflows.id, workflows.template_key, workflows.name, workflows.state, \
                MAX(workflow_versions.version) AS version, workflows.created_at \
         FROM workflows \
         JOIN workflow_versions ON workflow_versions.workflow_id = workflows.id \
         WHERE workflows.workspace_id = ?1 \
         GROUP BY workflows.id \
         ORDER BY workflows.created_at DESC, workflows.id",
    )
    .bind(workspace_id)
    .fetch_all(&mut **transaction)
    .await?;
    Ok(rows
        .into_iter()
        .map(|row| WorkflowDraftSummary {
            id: row.id,
            template_key: row.template_key,
            name: row.name,
            state: row.state,
            version: row.version,
            created_at: row.created_at,
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::{
        WorkflowError, create_draft, list_drafts, list_drafts_in_transaction, list_templates,
        selected_workspace_id, validate_inputs,
    };
    use crate::{database::Database, workspace};
    use serde_json::json;
    use std::{
        fs,
        path::{Path, PathBuf},
        sync::atomic::{AtomicU64, Ordering},
        time::{SystemTime, UNIX_EPOCH},
    };

    static TEMP_DIRECTORY_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TempDirectory(PathBuf);

    impl TempDirectory {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock is after Unix epoch")
                .as_nanos();
            let sequence = TEMP_DIRECTORY_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "social-agent-studio-workflow-registry-{}-{nonce}-{sequence}",
                std::process::id(),
            ));
            fs::create_dir_all(&path).expect("create isolated test directory");
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn create_selected_workspace(database: &Database, name: &str) -> String {
        workspace::create_workspace(database, name, "Asia/Ho_Chi_Minh", "en")
            .await
            .expect("create selected workspace")
            .id
    }

    #[test]
    fn filters_compose_and_invalid_parameters_are_rejected() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("registry.sqlite3"))
                .await
                .expect("open database");
            let templates =
                list_templates(&database, Some("For You"), Some("tiktok"), Some("browse"))
                    .await
                    .expect("filter workflow catalog");
            assert_eq!(templates.len(), 1);
            assert_eq!(templates[0].id, "W023");
            assert_eq!(templates[0].capability_status, "catalog_only");
            assert_eq!(templates[0].status, "DEFERRED");
            assert!(matches!(
                list_templates(&database, None, Some("snapchat"), None).await,
                Err(WorkflowError::InvalidPlatform)
            ));
            assert!(matches!(
                list_templates(&database, Some(&"x".repeat(101)), None, None).await,
                Err(WorkflowError::InvalidSearch)
            ));
            assert!(matches!(
                list_templates(&database, None, None, Some("bulk")).await,
                Err(WorkflowError::InvalidCategory)
            ));
        });
    }

    #[test]
    fn input_validation_fails_closed_without_a_boolean_additional_properties_policy() {
        for schema in [
            json!({"type": "object", "properties": {}}),
            json!({
                "type": "object",
                "properties": {},
                "additionalProperties": null
            }),
        ] {
            assert!(matches!(
                validate_inputs(&schema, &json!({"unexpected": true})),
                Err(WorkflowError::InvalidInputs)
            ));
        }
    }

    #[test]
    fn drafts_reject_unknown_input_and_keep_saved_versions_immutable() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("registry.sqlite3"))
                .await
                .expect("open database");
            let workspace_id = create_selected_workspace(&database, "Drafts").await;
            assert!(matches!(
                create_draft(
                    &database,
                    &workspace_id,
                    "W001",
                    "Example",
                    &json!({"message": "not approved"})
                )
                .await,
                Err(WorkflowError::InvalidInputs)
            ));
            assert!(
                list_drafts(&database, &workspace_id)
                    .await
                    .expect("list empty draft collection")
                    .is_empty()
            );

            let draft = create_draft(&database, &workspace_id, "W001", "  Example  ", &json!({}))
                .await
                .expect("save empty-schema local draft");
            assert_eq!(draft.name, "Example");
            assert_eq!(draft.state, "draft");
            assert_eq!(draft.version, 1);
            assert_eq!(
                list_drafts(&database, &workspace_id).await.unwrap().len(),
                1
            );

            let update = sqlx::query(
                "UPDATE workflow_versions SET inputs_json = '{}' WHERE workflow_id = ?1",
            )
            .bind(&draft.id)
            .execute(database.pool())
            .await;
            assert!(update.is_err(), "saved workflow versions cannot be updated");
            let delete = sqlx::query("DELETE FROM workflow_versions WHERE workflow_id = ?1")
                .bind(&draft.id)
                .execute(database.pool())
                .await;
            assert!(
                delete.is_err(),
                "saved workflow versions cannot be deleted directly"
            );
            sqlx::query("DELETE FROM workflows WHERE id = ?1")
                .bind(&draft.id)
                .execute(database.pool())
                .await
                .expect("parent cleanup may cascade immutable versions");
            let remaining_versions: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM workflow_versions WHERE workflow_id = ?1")
                    .bind(&draft.id)
                    .fetch_one(database.pool())
                    .await
                    .expect("query cascaded version cleanup");
            assert_eq!(remaining_versions, 0);
        });
    }

    #[test]
    fn draft_commands_enforce_selected_workspace_and_name_bounds() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let database = Database::open(temp.path().join("registry.sqlite3"))
                .await
                .expect("open database");
            let first = create_selected_workspace(&database, "First").await;
            assert!(matches!(
                create_draft(&database, &first, "W001", " ", &json!({})).await,
                Err(WorkflowError::InvalidName)
            ));
            let _second = create_selected_workspace(&database, "Second").await;
            assert!(matches!(
                create_draft(&database, &first, "W001", "Example", &json!({})).await,
                Err(WorkflowError::WorkspaceChanged)
            ));
            assert!(matches!(
                list_drafts(&database, &first).await,
                Err(WorkflowError::WorkspaceChanged)
            ));
        });
    }

    #[test]
    fn draft_listing_uses_one_selection_snapshot_for_check_and_query() {
        let temp = TempDirectory::new();
        tauri::async_runtime::block_on(async {
            let path = temp.path().join("registry.sqlite3");
            let database = Database::open(&path).await.expect("open primary database");
            let first = create_selected_workspace(&database, "First").await;
            create_draft(&database, &first, "W001", "First draft", &json!({}))
                .await
                .expect("save first-workspace draft");
            let second = create_selected_workspace(&database, "Second").await;
            workspace::select_workspace(&database, &first)
                .await
                .expect("select first workspace");

            let other_instance = Database::open(&path)
                .await
                .expect("open second app database pool");
            let mut transaction = database.pool().begin().await.expect("begin read snapshot");
            assert_eq!(
                selected_workspace_id(&mut transaction)
                    .await
                    .expect("read selected workspace"),
                Some(first.clone())
            );
            workspace::select_workspace(&other_instance, &second)
                .await
                .expect("switch workspace from another app instance");

            let drafts = list_drafts_in_transaction(&mut transaction, &first)
                .await
                .expect("query drafts through the same read snapshot");
            transaction.commit().await.expect("commit read snapshot");
            assert_eq!(drafts.len(), 1);
            assert_eq!(drafts[0].name, "First draft");
        });
    }
}
