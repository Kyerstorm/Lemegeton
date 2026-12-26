use actix_web::{http::{header, StatusCode}, HttpMessage, HttpRequest, HttpResponse};
use crate::{
    security::CspNonce,
    state::AppState,
    web_types::{Path, State},
};
use std::path::Path as FsPath;

fn page_nonce(request: &HttpRequest) -> Option<&str> {
    request.extensions().get::<CspNonce>().map(|value| value.0.as_str())
}

async fn export_page(path: &str, nonce: Option<&str>) -> HttpResponse {
    match tokio::fs::read(path).await {
        Ok(contents) => {
            let html = match String::from_utf8(contents) {
                Ok(html) => html,
                Err(_) => return HttpResponse::InternalServerError().body("Could not secure the dashboard document."),
            };
            let html = match nonce {
                Some(nonce) => crate::security::add_nonce_to_elements(&html, nonce),
                None => html,
            };
            HttpResponse::Ok()
                .insert_header((header::CONTENT_TYPE, "text/html; charset=utf-8"))
                .insert_header((header::CACHE_CONTROL, "no-store"))
                .body(html)
        }
        Err(_) => HttpResponse::ServiceUnavailable()
            .body("The Next.js dashboard has not been exported. Run npm install --prefix web/frontend && npm run build --prefix web/frontend."),
    }
}

fn replace_public_origin(content: &str, origin: &str) -> String {
    content.replace("https://example.invalid", origin)
}

async fn export_public_text(path: &str, content_type: &str, origin: &str) -> HttpResponse {
    match tokio::fs::read_to_string(path).await {
        Ok(contents) => HttpResponse::Ok()
            .insert_header((header::CONTENT_TYPE, content_type))
            .insert_header((header::CACHE_CONTROL, "public, max-age=3600"))
            .body(replace_public_origin(&contents, origin)),
        Err(_) => HttpResponse::ServiceUnavailable()
            .body("The Next.js dashboard has not been exported. Run npm install --prefix web/frontend && npm run build --prefix web/frontend."),
    }
}

pub async fn robots_txt(State(state): State<AppState>) -> HttpResponse {
    export_public_text("web/frontend/out/robots.txt", "text/plain; charset=utf-8", &state.config.public_origin).await
}

pub async fn sitemap_xml(State(state): State<AppState>) -> HttpResponse {
    export_public_text("web/frontend/out/sitemap.xml", "application/xml; charset=utf-8", &state.config.public_origin).await
}

pub async fn home_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/index.html", page_nonce(&request)).await
}

pub async fn dashboard_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/dashboard.html", page_nonce(&request)).await
}

pub async fn admin_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/admin.html", page_nonce(&request)).await
}

pub async fn login_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/login.html", page_nonce(&request)).await
}

pub async fn custom_roles_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/custom-roles.html", page_nonce(&request)).await
}

pub async fn terms_of_service_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/terms-of-service.html", page_nonce(&request)).await
}

pub async fn privacy_policy_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/privacy-policy.html", page_nonce(&request)).await
}

pub async fn community_guidelines_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/community-guidelines.html", page_nonce(&request)).await
}

pub async fn copyright_complaints_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/copyright-complaints.html", page_nonce(&request)).await
}

pub async fn dmca_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/dmca.html", page_nonce(&request)).await
}

pub async fn status_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/status.html", page_nonce(&request)).await
}

pub async fn how_it_works_html(request: HttpRequest) -> HttpResponse {
    export_page("web/frontend/out/how-it-works.html", page_nonce(&request)).await
}

pub async fn next_asset(Path(path): Path<String>) -> HttpResponse {
    if path.is_empty() || path.split('/').any(|part| part.is_empty() || part == "." || part == "..") {
        return HttpResponse::NotFound().body("Asset not found");
    }
    let root = FsPath::new("web/frontend/out/_next");
    let disk_path = root.join(&path);
    if !disk_path.starts_with(root) {
        return HttpResponse::NotFound().body("Asset not found");
    }
    let content_type = match disk_path.extension().and_then(|value| value.to_str()).unwrap_or("") {
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        _ => return HttpResponse::NotFound().body("Asset not found"),
    };
    let contents = match tokio::fs::read(&disk_path).await {
        Ok(contents) => contents,
        Err(_) => return HttpResponse::NotFound().body("Asset not found"),
    };
    HttpResponse::Ok()
        .insert_header((header::CONTENT_TYPE, content_type))
        .insert_header((header::CACHE_CONTROL, "public, max-age=31536000, immutable"))
        .body(contents)
}

async fn exported_public_asset(root: &str, path: &str) -> HttpResponse {
    if path.is_empty()
        || path.contains('\\')
        || path.split('/').any(|part| part.is_empty() || part == "." || part == "..")
    {
        return HttpResponse::NotFound().body("Asset not found");
    }

    let root = FsPath::new(root);
    let disk_path = root.join(path);
    if !disk_path.starts_with(root) {
        return HttpResponse::NotFound().body("Asset not found");
    }

    let content_type = match disk_path.extension().and_then(|value| value.to_str()).unwrap_or("") {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "webm" => "video/webm",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => return HttpResponse::NotFound().body("Asset not found"),
    };

    let contents = match tokio::fs::read(&disk_path).await {
        Ok(contents) => contents,
        Err(_) => return HttpResponse::NotFound().body("Asset not found"),
    };

    HttpResponse::Ok()
        .insert_header((header::CONTENT_TYPE, content_type))
        .insert_header((header::CACHE_CONTROL, "public, max-age=3600"))
        .insert_header(("X-Content-Type-Options", "nosniff"))
        .body(contents)
}

pub async fn brand_asset(Path(path): Path<String>) -> HttpResponse {
    exported_public_asset("web/frontend/out/brand", &path).await
}

pub async fn font_asset(Path(path): Path<String>) -> HttpResponse {
    exported_public_asset("web/frontend/out/fonts", &path).await
}

pub async fn app_icon() -> HttpResponse {
    exported_public_asset("web/frontend/out", "icon.svg").await
}

pub async fn apple_touch_icon() -> HttpResponse {
    exported_public_asset("web/frontend/out", "apple-touch-icon.png").await
}

pub async fn not_found_html(request: HttpRequest) -> HttpResponse {
    let nonce = page_nonce(&request);
    match tokio::fs::read("web/frontend/out/404.html").await {
        Ok(contents) => {
            let html = match String::from_utf8(contents) {
                Ok(html) => html,
                Err(_) => return HttpResponse::NotFound().body("Page not found"),
            };
            let html = match nonce {
                Some(nonce) => crate::security::add_nonce_to_elements(&html, nonce),
                None => html,
            };
            HttpResponse::NotFound()
                .insert_header((header::CONTENT_TYPE, "text/html; charset=utf-8"))
                .insert_header((header::CACHE_CONTROL, "no-store"))
                .body(html)
        }
        Err(_) => HttpResponse::NotFound().body("Page not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_origin_replaces_sitemap_placeholder() {
        let content = "<loc>https://example.invalid/privacy-policy</loc>";
        assert_eq!(
            replace_public_origin(content, "https://dashboard.example"),
            "<loc>https://dashboard.example/privacy-policy</loc>"
        );
    }

    #[tokio::test]
    async fn next_asset_route_returns_not_found_for_source_maps() {
        let response = next_asset(Path("static/chunks/app.js.map".to_string())).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn public_brand_asset_route_rejects_path_traversal() {
        let response = brand_asset(Path("../.env".to_string())).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn public_font_asset_route_rejects_unknown_extensions() {
        let response = font_asset(Path("unexpected.bin".to_string())).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn next_asset_route_rejects_path_traversal() {
        let response = next_asset(Path("../.env".to_string())).await;
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
    }
}
