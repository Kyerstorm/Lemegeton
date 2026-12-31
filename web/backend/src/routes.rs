use actix_web::{
    http::StatusCode,
    web,
    HttpRequest,
    HttpResponse,
};
use crate::{api, auth, redirect::Redirect, ui, web_types::{IntoResponse, State}};
use crate::state::AppState;

async fn readiness(State(state): State<AppState>) -> HttpResponse {
    match state.store.health().await {
        Ok(()) => HttpResponse::Ok().json(serde_json::json!({"status":"ready"})),
        Err(_) => HttpResponse::build(StatusCode::SERVICE_UNAVAILABLE)
            .json(serde_json::json!({"status":"unavailable"})),
    }
}

fn legacy_export_target(path: &str) -> Option<&'static str> {
    match path {
        "/index.html" => Some("/"),
        "/login.html" | "/login/index.html" => Some("/login"),
        "/admin.html" | "/admin/index.html" => Some("/admin"),
        "/custom-roles.html" | "/custom-roles/index.html" => Some("/custom-roles"),
        "/how-it-works.html" | "/how-it-works/index.html" | "/How-it-works" | "/How-it-works/" => Some("/how-it-works"),
        "/status.html" | "/status/index.html" => Some("/status"),
        "/terms-of-service.html" | "/terms-of-service/index.html" => Some("/terms-of-service"),
        "/privacy-policy.html" | "/privacy-policy/index.html" => Some("/privacy-policy"),
        "/community-guidelines.html" | "/community-guidelines/index.html" => Some("/community-guidelines"),
        "/copyright-complaints.html" | "/copyright-complaints/index.html" => Some("/copyright-complaints"),
        "/dmca.html" | "/dmca/index.html" => Some("/dmca"),
        "/garden.html" | "/garden/index.html" => Some("/"),
        _ => None,
    }
}

async fn not_found(request: HttpRequest) -> HttpResponse {
    if request.path().starts_with("/api/") {
        return HttpResponse::NotFound().json(serde_json::json!({"error":"Route not found."}));
    }
    if let Some(target) = legacy_export_target(request.path()) {
        return Redirect::permanent(target).into_response();
    }
    ui::not_found_html(request).await
}

pub fn configure(config: &mut web::ServiceConfig) {
    config
        .route("/health/ready", web::get().to(readiness))
        .route("/robots.txt", web::get().to(ui::robots_txt))
        .route("/sitemap.xml", web::get().to(ui::sitemap_xml))
        .route("/", web::get().to(auth::home))
        .route("/admin", web::get().to(auth::admin_page))
        .route("/admin/", web::get().to(|| async { Redirect::permanent("/admin").into_response() }))
        .route("/dashboard", web::get().to(auth::dashboard_page))
        .route("/dashboard/", web::get().to(|| async { Redirect::permanent("/dashboard").into_response() }))
        .route("/dashboard/{user_id}/{guild_id}", web::get().to(auth::guild_page))
        .route("/dashboard/{user_id}/{guild_id}/", web::get().to(auth::guild_page))
        .route("/dashboard/{user_id}/{guild_id}/{section}", web::get().to(auth::guild_section_page))
        .route("/dashboard/{user_id}/{guild_id}/{section}/", web::get().to(auth::guild_section_page))
        .route("/invite", web::get().to(auth::invite_bot))
        .route("/invite/", web::get().to(|| async { Redirect::permanent("/invite").into_response() }))
        .route("/login", web::get().to(auth::login_page))
        .route("/login/", web::get().to(|| async { Redirect::permanent("/login").into_response() }))
        .route("/how-it-works", web::get().to(ui::how_it_works_html))
        .route("/how-it-works/", web::get().to(|| async { Redirect::permanent("/how-it-works").into_response() }))
        .route("/How-it-works", web::get().to(|| async { Redirect::permanent("/how-it-works").into_response() }))
        .route("/How-it-works/", web::get().to(|| async { Redirect::permanent("/how-it-works").into_response() }))
        .route("/github", web::get().to(|| async { Redirect::permanent("https://github.com/Kyerstorm/Lemegeton").into_response() }))
        .route("/github/", web::get().to(|| async { Redirect::permanent("https://github.com/Kyerstorm/Lemegeton").into_response() }))
        .route("/issues", web::get().to(|| async { Redirect::permanent("https://github.com/Kyerstorm/Lemegeton/issues").into_response() }))
        .route("/issues/", web::get().to(|| async { Redirect::permanent("https://github.com/Kyerstorm/Lemegeton/issues").into_response() }))
        .route("/terms-of-service", web::get().to(ui::terms_of_service_html))
        .route("/terms-of-service/", web::get().to(|| async { Redirect::permanent("/terms-of-service").into_response() }))
        .route("/privacy-policy", web::get().to(ui::privacy_policy_html))
        .route("/privacy-policy/", web::get().to(|| async { Redirect::permanent("/privacy-policy").into_response() }))
        .route("/privacy", web::get().to(|| async { Redirect::permanent("/privacy-policy").into_response() }))
        .route("/privacy/", web::get().to(|| async { Redirect::permanent("/privacy-policy").into_response() }))
        .route("/terms", web::get().to(|| async { Redirect::permanent("/terms-of-service").into_response() }))
        .route("/terms/", web::get().to(|| async { Redirect::permanent("/terms-of-service").into_response() }))
        .route("/tos", web::get().to(|| async { Redirect::permanent("/terms-of-service").into_response() }))
        .route("/tos/", web::get().to(|| async { Redirect::permanent("/terms-of-service").into_response() }))
        .route("/community", web::get().to(|| async { Redirect::permanent("/community-guidelines").into_response() }))
        .route("/community/", web::get().to(|| async { Redirect::permanent("/community-guidelines").into_response() }))
        .route("/guidelines", web::get().to(|| async { Redirect::permanent("/community-guidelines").into_response() }))
        .route("/guidelines/", web::get().to(|| async { Redirect::permanent("/community-guidelines").into_response() }))
        .route("/copyright", web::get().to(|| async { Redirect::permanent("/copyright-complaints").into_response() }))
        .route("/copyright/", web::get().to(|| async { Redirect::permanent("/copyright-complaints").into_response() }))
        .route("/community-guidelines", web::get().to(ui::community_guidelines_html))
        .route("/community-guidelines/", web::get().to(|| async { Redirect::permanent("/community-guidelines").into_response() }))
        .route("/copyright-complaints", web::get().to(ui::copyright_complaints_html))
        .route("/copyright-complaints/", web::get().to(|| async { Redirect::permanent("/copyright-complaints").into_response() }))
        .route("/dmca", web::get().to(ui::dmca_html))
        .route("/dmca/", web::get().to(|| async { Redirect::permanent("/dmca").into_response() }))
        .route("/thank-you", web::get().to(|| async { Redirect::temporary("/#thank-you").into_response() }))
        .route("/thank-you/", web::get().to(|| async { Redirect::temporary("/#thank-you").into_response() }))
        .route("/status", web::get().to(ui::status_html))
        .route("/status/", web::get().to(|| async { Redirect::permanent("/status").into_response() }))
        .route("/garden", web::get().to(|| async { Redirect::permanent("/").into_response() }))
        .route("/garden/", web::get().to(|| async { Redirect::permanent("/").into_response() }))
        .route("/oauth/start", web::post().to(auth::oauth_start))
        .route("/oauth/callback", web::get().to(auth::oauth_callback))
        .route("/api/bootstrap", web::get().to(auth::bootstrap))
        .route("/api/admin/bootstrap", web::get().to(api::admin::bootstrap))
        .route("/api/admin/2fa/status", web::get().to(api::admin::totp_status))
        .route("/api/admin/2fa/enroll", web::post().to(api::admin::totp_enroll))
        .route("/api/admin/2fa/confirm", web::post().to(api::admin::totp_confirm))
        .route("/api/admin/2fa/verify", web::post().to(api::admin::totp_verify))
        .route("/api/admin/2fa/recover", web::post().to(api::admin::totp_recover))
        .route("/api/admin/2fa", web::delete().to(api::admin::totp_disable))
        .route("/api/admin/overview", web::get().to(api::admin::overview))
        .route("/api/admin/guilds", web::get().to(api::admin::guilds))
        .route("/api/admin/principals", web::get().to(api::admin::principals))
        .route("/api/admin/principals", web::post().to(api::admin::add_principal))
        .route("/api/admin/principals", web::delete().to(api::admin::remove_principal))
        .route("/api/admin/runtime", web::get().to(api::admin::runtime))
        .route("/api/admin/security", web::get().to(api::admin::security))
        .route("/api/admin/audit/checkpoint", web::post().to(api::admin::create_checkpoint))
        .route("/api/admin/storage", web::get().to(api::admin::storage))
        .route("/api/admin/settings", web::get().to(api::admin::settings))
        .route("/api/security/cap", web::get().to(api::cap_config))
        .service(web::resource("/api/consent")
            .route(web::get().to(api::policy_consent))
            .route(web::post().to(api::accept_policy_consent)))
        .service(web::resource("/api/cookies")
            .route(web::get().to(api::cookie_consent))
            .route(web::post().to(api::save_cookie_preferences)))
        .route("/api/performance/vitals", web::post().to(api::record_web_vitals))
        .route("/api/logout", web::post().to(auth::logout))
        .route("/api/system", web::get().to(api::system))
        .route("/api/status", web::get().to(api::public_status))
        .route("/api/integrations", web::get().to(api::integrations))
        .route("/api/logs", web::get().to(api::logs))
        .route("/api/audit/integrity", web::get().to(api::audit_integrity))
        .route("/api/audit/checkpoint", web::post().to(api::create_audit_checkpoint))
        .route("/api/guilds/{guild_id}/issues", web::post().to(api::report_issue))
        .route("/api/guilds/{guild_id}/overview", web::get().to(api::overview))
        .service(web::resource("/api/guilds/{guild_id}/settings")
            .route(web::get().to(api::server_settings))
            .route(web::put().to(api::save_server_settings)))
        .service(web::resource("/api/guilds/{guild_id}/archive-settings")
            .route(web::get().to(api::archive_settings))
            .route(web::put().to(api::save_archive_settings)))
        .service(web::resource("/api/guilds/{guild_id}/commands")
            .route(web::get().to(api::commands))
            .route(web::put().to(api::save_commands)))
        .route("/api/guilds/{guild_id}/command-access", web::get().to(api::command_access))
        .route("/api/guilds/{guild_id}/command-access/{command}", web::put().to(api::set_command_access))
        .route("/api/guilds/{guild_id}/commands/{fullname:.*}", web::put().to(api::set_command))
        .route("/api/guilds/{guild_id}/sync", web::post().to(api::sync_guild))
        .route("/api/guilds/{guild_id}/reset", web::post().to(api::reset_guild))
        .route("/api/guilds/{guild_id}/audit", web::get().to(api::audit))
        .route("/api/guilds/{guild_id}/database", web::get().to(api::database))
        .route("/api/guilds/{guild_id}/search", web::get().to(api::database_search))
        .route("/api/guilds/{guild_id}/atlas", web::get().to(api::atlas))
        .route("/_next/{path:.*}", web::get().to(ui::next_asset))
        .route("/brand/{path:.*}", web::get().to(ui::brand_asset))
        .route("/fonts/{path:.*}", web::get().to(ui::font_asset))
        .route("/icon.svg", web::get().to(ui::app_icon))
        .route("/apple-touch-icon.png", web::get().to(ui::apple_touch_icon))
        .route("/custom-roles/", web::get().to(|| async { Redirect::permanent("/custom-roles").into_response() }))
        .route("/custom-roles.html", web::get().to(|| async { Redirect::permanent("/custom-roles").into_response() }))
        .route("/custom-roles/index.html", web::get().to(|| async { Redirect::permanent("/custom-roles").into_response() }))
        .route("/custom-roles", web::route().to(api::custom_roles_proxy))
        .route("/custom-roles/api/{path:.*}", web::route().to(api::custom_roles_proxy))
        .route("/{user_id}/{guild_id}", web::get().to(auth::guild_page))
        .route("/{user_id}/{guild_id}/", web::get().to(auth::guild_page))
        .route("/{user_id}/{guild_id}/{section}", web::get().to(auth::guild_section_page))
        .default_service(web::route().to(not_found));
}

#[cfg(test)]
mod tests {
    use super::legacy_export_target;

    #[test]
    fn legacy_static_export_filenames_redirect_to_clean_routes() {
        for (path, target) in [
            ("/index.html", "/"),
            ("/login.html", "/login"),
            ("/login/index.html", "/login"),
            ("/admin.html", "/admin"),
            ("/admin/index.html", "/admin"),
            ("/custom-roles.html", "/custom-roles"),
            ("/custom-roles/index.html", "/custom-roles"),
            ("/how-it-works.html", "/how-it-works"),
            ("/how-it-works/index.html", "/how-it-works"),
            ("/How-it-works/", "/how-it-works"),
            ("/status.html", "/status"),
            ("/status/index.html", "/status"),
            ("/terms-of-service/index.html", "/terms-of-service"),
            ("/privacy-policy/index.html", "/privacy-policy"),
            ("/community-guidelines/index.html", "/community-guidelines"),
            ("/copyright-complaints/index.html", "/copyright-complaints"),
            ("/dmca/index.html", "/dmca"),
            ("/garden.html", "/"),
        ] {
            assert_eq!(legacy_export_target(path), Some(target), "{path}");
        }
        assert_eq!(legacy_export_target("/not-a-page/index.html"), None);
    }
}
