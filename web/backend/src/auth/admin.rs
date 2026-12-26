use crate::state::{
    is_bot_administrator, is_bot_moderator, is_owner, session_from_headers, write_session,
    ApiError, ApiResult, AppState, Session,
};
use crate::web_types::Headers;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AdminRole {
    Owner,
    Developer,
    Administrator,
}

impl AdminRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Developer => "developer",
            Self::Administrator => "administrator",
        }
    }

    pub fn can_manage_developers(self) -> bool {
        matches!(self, Self::Owner)
    }

    pub fn can_manage_administrators(self) -> bool {
        matches!(self, Self::Owner | Self::Developer)
    }
}

pub async fn resolve_admin_role(state: &AppState, user_id: &str) -> ApiResult<Option<AdminRole>> {
    if is_owner(state, user_id) {
        return Ok(Some(AdminRole::Owner));
    }
    if is_bot_moderator(state, user_id).await? {
        return Ok(Some(AdminRole::Developer));
    }
    if is_bot_administrator(state, user_id).await? {
        return Ok(Some(AdminRole::Administrator));
    }
    Ok(None)
}

pub async fn require_admin(
    state: &AppState,
    headers: &Headers,
    developer_only: bool,
    require_mfa: bool,
) -> ApiResult<(String, Session, AdminRole)> {
    let (session_id, session) = session_from_headers(state, headers).await?;
    let role = resolve_admin_role(state, &session.user.id).await?
        .ok_or_else(|| ApiError::forbidden("Global administrator access is required."))?;

    if developer_only && !matches!(role, AdminRole::Owner | AdminRole::Developer) {
        return Err(ApiError::forbidden("This operation is restricted to developers."));
    }

    if require_mfa
        && !state.store.admin_mfa_verified(&session_id, &session.user.id, crate::state::now_secs())
            .await.map_err(|_| ApiError::unavailable())?
    {
        return Err(ApiError::forbidden("Complete two-factor verification before using global administration."));
    }

    Ok((session_id, session, role))
}

pub async fn require_admin_write(
    state: &AppState,
    headers: &Headers,
    developer_only: bool,
    require_mfa: bool,
) -> ApiResult<(String, Session, AdminRole)> {
    let _ = write_session(state, headers).await?;
    require_admin(state, headers, developer_only, require_mfa).await
}
