use crate::api::error::AppError;
use crate::api::state::AppState;
use crate::themes::validate_css_properties;
use crate::themes::{ActiveTheme, Theme};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Request body for creating a new custom theme.
#[derive(Debug, Deserialize)]
pub struct CreateThemeRequest {
    pub name: String,
    pub light: HashMap<String, String>,
    pub dark: HashMap<String, String>,
}

/// Request body for updating an existing theme (partial).
#[derive(Debug, Deserialize)]
pub struct UpdateThemeRequest {
    pub name: Option<String>,
    pub light: Option<HashMap<String, String>>,
    pub dark: Option<HashMap<String, String>>,
}

/// Summary response for listing themes.
#[derive(Debug, Serialize)]
pub struct ThemeSummary {
    pub id: String,
    pub name: String,
    pub light_count: usize,
    pub dark_count: usize,
}

/// Full theme response.
#[derive(Debug, Serialize)]
pub struct ThemeResponse {
    pub id: String,
    pub name: String,
    pub light: HashMap<String, String>,
    pub dark: HashMap<String, String>,
}

/// Active theme response.
#[derive(Debug, Serialize)]
pub struct ActiveThemeResponse {
    pub theme_id: Option<String>,
    pub mode: String,
    pub scope: String,
    pub preferred_light: Option<String>,
    pub preferred_dark: Option<String>,
}

impl From<crate::themes::ActiveTheme> for ActiveThemeResponse {
    fn from(active: crate::themes::ActiveTheme) -> Self {
        Self {
            theme_id: active.theme_id,
            mode: active.mode,
            scope: active.scope,
            preferred_light: active.preferred_light,
            preferred_dark: active.preferred_dark,
        }
    }
}

/// Request body for setting the active theme.
#[derive(Debug, Deserialize)]
pub struct SetActiveThemeRequest {
    pub theme_id: Option<String>,
    pub mode: String,
}

/// Request body for setting just the theme scope.
#[derive(Debug, Deserialize)]
pub struct SetActiveScopeRequest {
    pub scope: String,
}

/// Request body for setting the day/night toggle endpoints (preferred light +
/// dark themes). Each field is optional so a caller can update just one.
#[derive(Debug, Deserialize)]
pub struct SetActivePreferredRequest {
    #[serde(default)]
    pub light: Option<String>,
    #[serde(default)]
    pub dark: Option<String>,
}

/// Validates theme name and CSS properties for create/update.
fn validate_theme_request(
    name: Option<&str>,
    light: Option<&HashMap<String, String>>,
    dark: Option<&HashMap<String, String>>,
) -> Result<(), AppError> {
    if let Some(n) = name {
        if n.trim().is_empty() {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Theme name cannot be empty",
                ),
                "Theme name cannot be empty".to_string(),
            ));
        }
    }
    if let Some(l) = light {
        if let Some(bad_key) = validate_css_properties(l) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("CSS property key must start with '--': {}", bad_key),
                ),
                format!("CSS property key must start with '--': {}", bad_key),
            ));
        }
    }
    if let Some(d) = dark {
        if let Some(bad_key) = validate_css_properties(d) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    format!("CSS property key must start with '--': {}", bad_key),
                ),
                format!("CSS property key must start with '--': {}", bad_key),
            ));
        }
    }
    Ok(())
}

/// GET /api/v1/themes — List all custom themes with property counts.
///
/// Returns a JSON array of theme summaries. Default built-in themes are not included.
/// GET /api/v1/themes - List all available themes as summaries.
///
/// Returns `ThemeSummary` (id, name, light/dark property counts) rather than
/// full `CustomTheme` objects to keep the response payload small. The frontend
/// fetches the full property map separately via `GET /themes/:id` when a theme
/// is selected for rendering. This two-request pattern avoids serializing
/// hundreds of CSS properties for every theme on every list call.
pub async fn list_themes(
    State(state): State<AppState>,
) -> Result<Json<Vec<ThemeSummary>>, AppError> {
    let config = state.theme_manager.config().await;
    let summaries = config
        .themes
        .into_iter()
        .map(|t| ThemeSummary {
            id: t.id,
            name: t.name,
            light_count: t.light.len(),
            dark_count: t.dark.len(),
        })
        .collect();
    Ok(Json(summaries))
}

/// GET /api/v1/themes/:id — Get a single theme by id.
///
/// Returns the full theme object including light and dark property maps.
/// Returns 404 if the theme does not exist.
pub async fn get_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<(StatusCode, Json<ThemeResponse>), AppError> {
    let config = state.theme_manager.config().await;
    let theme = config
        .themes
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| {
            AppError::user(
                std::io::Error::new(std::io::ErrorKind::NotFound, "Theme not found"),
                "Theme not found".to_string(),
            )
        })?;
    Ok((
        StatusCode::OK,
        Json(ThemeResponse {
            id: theme.id,
            name: theme.name,
            light: theme.light,
            dark: theme.dark,
        }),
    ))
}

/// POST /api/v1/themes — Create a new custom theme.
///
/// Validates that the name is non-empty and unique (case-insensitive), and that all CSS property keys start with `--`.
/// Returns 201 Created with the new theme including its assigned id.
pub async fn create_theme(
    State(state): State<AppState>,
    Json(body): Json<CreateThemeRequest>,
) -> Result<(StatusCode, Json<ThemeResponse>), AppError> {
    validate_theme_request(Some(&body.name), Some(&body.light), Some(&body.dark))?;

    let theme = Theme {
        id: uuid::Uuid::new_v4().to_string(),
        name: body.name.trim().to_string(),
        light: body.light,
        dark: body.dark,
    };

    state
        .theme_manager
        .create_theme(theme.clone())
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A theme with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    Ok((
        StatusCode::CREATED,
        Json(ThemeResponse {
            id: theme.id,
            name: theme.name,
            light: theme.light,
            dark: theme.dark,
        }),
    ))
}

/// PUT /api/v1/themes/:id — Update an existing theme (partial update).
///
/// Any of name, light, or dark may be provided. Validates uniqueness (case-insensitive) and CSS property keys.
/// Returns 404 if the theme does not exist.
pub async fn update_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<UpdateThemeRequest>,
) -> Result<(StatusCode, Json<ThemeResponse>), AppError> {
    validate_theme_request(
        body.name.as_deref(),
        body.light.as_ref(),
        body.dark.as_ref(),
    )?;

    let id_clone = id.clone();
    let found = state
        .theme_manager
        .update_theme(&id, body.name.as_deref(), |theme| {
            if let Some(ref name) = body.name {
                theme.name = name.trim().to_string();
            }
            if let Some(light) = body.light {
                theme.light = light;
            }
            if let Some(dark) = body.dark {
                theme.dark = dark;
            }
        })
        .await
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                AppError::user(e, "A theme with this name already exists".to_string())
            }
            _ => AppError::new(e),
        })?;

    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Theme not found"),
            "Theme not found".to_string(),
        ));
    }

    let config = state.theme_manager.config().await;
    let theme = config
        .themes
        .into_iter()
        .find(|t| t.id == id_clone)
        .ok_or_else(|| AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Theme not found"),
            "Theme not found".to_string(),
        ))?;

    Ok((
        StatusCode::OK,
        Json(ThemeResponse {
            id: theme.id,
            name: theme.name,
            light: theme.light,
            dark: theme.dark,
        }),
    ))
}

/// DELETE /api/v1/themes/:id — Delete a custom theme.
///
/// Returns 204 No Content on success, 404 if the theme does not exist.
pub async fn delete_theme(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, AppError> {
    let found = state.theme_manager.delete_theme(&id).await?;
    if !found {
        return Err(AppError::user(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Theme not found"),
            "Theme not found".to_string(),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// GET /api/v1/themes/active — Get the currently active theme, mode, and scope.
///
/// Returns `{theme_id, mode, scope}` where `theme_id` is null for the
/// built-in default. `scope` is "global" or "per-workspace".
pub async fn get_active_theme(
    State(state): State<AppState>,
) -> Result<Json<ActiveThemeResponse>, AppError> {
    let active = state.theme_manager.active().await;
    Ok(Json(active.into()))
}

/// PUT /api/v1/themes/active — Set the currently active theme and mode.
///
/// Body: `{theme_id: string | null, mode: "light" | "dark" | "peaches"}`.
/// Persists the selection to disk. Validates that theme_id exists if provided.
/// The current scope is preserved (use PUT /themes/scope to change it).
pub async fn set_active_theme(
    State(state): State<AppState>,
    Json(body): Json<SetActiveThemeRequest>,
) -> Result<Json<ActiveThemeResponse>, AppError> {
    let mode = body.mode.trim().to_lowercase();
    if !crate::themes::BUILTIN_MODES.contains(&mode.as_str()) {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Mode must be a built-in theme mode",
            ),
            "Mode must be a built-in theme mode".to_string(),
        ));
    }

    // Validate theme_id exists if provided
    if let Some(ref id) = body.theme_id {
        let config = state.theme_manager.config().await;
        if !config.themes.iter().any(|t| &t.id == id) {
            return Err(AppError::user(
                std::io::Error::new(std::io::ErrorKind::NotFound, "Theme not found"),
                "Theme not found".to_string(),
            ));
        }
    }

    // Preserve the existing scope + preferred toggle endpoints — this endpoint
    // changes theme_id/mode only. Scope goes through PUT /themes/scope and the
    // preferred endpoints through PUT /themes/preferred.
    let existing = state.theme_manager.active().await;
    let active = ActiveTheme {
        theme_id: body.theme_id,
        mode,
        scope: existing.scope,
        preferred_light: existing.preferred_light,
        preferred_dark: existing.preferred_dark,
    };
    state.theme_manager.save_active(active.clone()).await?;
    Ok(Json(active.into()))
}

/// PUT /api/v1/themes/scope — Set the theme scope ("global" or "per-workspace").
///
/// Body: `{scope: "global" | "per-workspace"}`. Persists alongside the active
/// theme so the toggle is honored across machines (previously stored only in
/// localStorage, which broke multi-machine consistency).
pub async fn set_active_theme_scope(
    State(state): State<AppState>,
    Json(body): Json<SetActiveScopeRequest>,
) -> Result<Json<ActiveThemeResponse>, AppError> {
    let scope = body.scope.trim().to_lowercase();
    if scope != "global" && scope != "per-workspace" {
        return Err(AppError::user(
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "Scope must be 'global' or 'per-workspace'",
            ),
            "Scope must be 'global' or 'per-workspace'".to_string(),
        ));
    }

    let mut active = state.theme_manager.active().await;
    active.scope = scope;
    state.theme_manager.save_active(active.clone()).await?;
    Ok(Json(active.into()))
}

/// PUT /api/v1/themes/preferred — Set the day/night toggle endpoints.
///
/// Body: `{light?: string, dark?: string}`. Each field is optional; only the
/// provided ones are updated. These are the preferred light + dark themes the
/// sun/moon toggle swaps between, persisted server-side (global scope) so the
/// toggle targets follow the user across browsers. Under 'per-workspace' scope
/// the frontend stores these in the workspace settings instead.
pub async fn set_active_theme_preferred(
    State(state): State<AppState>,
    Json(body): Json<SetActivePreferredRequest>,
) -> Result<Json<ActiveThemeResponse>, AppError> {
    let normalize = |value: &str| -> Result<String, AppError> {
        let v = value.trim().to_lowercase();
        if !crate::themes::BUILTIN_MODES.contains(&v.as_str()) {
            return Err(AppError::user(
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "Preferred theme must be a built-in mode",
                ),
                "Preferred theme must be a built-in mode".to_string(),
            ));
        }
        Ok(v)
    };

    let mut active = state.theme_manager.active().await;
    if let Some(ref light) = body.light {
        active.preferred_light = Some(normalize(light)?);
    }
    if let Some(ref dark) = body.dark {
        active.preferred_dark = Some(normalize(dark)?);
    }
    state.theme_manager.save_active(active.clone()).await?;
    Ok(Json(active.into()))
}
