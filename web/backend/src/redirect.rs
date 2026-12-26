use actix_web::{http::{header, StatusCode}, HttpResponse};

use crate::web_types::{IntoResponse, Response};

pub struct Redirect {
    status: StatusCode,
    target: String,
}

impl Redirect {
    pub fn to(target: impl Into<String>) -> Self {
        Self { status: StatusCode::SEE_OTHER, target: target.into() }
    }

    pub fn permanent(target: impl Into<String>) -> Self {
        Self { status: StatusCode::PERMANENT_REDIRECT, target: target.into() }
    }

    pub fn temporary(target: impl Into<String>) -> Self {
        Self { status: StatusCode::TEMPORARY_REDIRECT, target: target.into() }
    }
}

impl IntoResponse for Redirect {
    fn into_response(self) -> Response {
        HttpResponse::build(self.status)
            .insert_header((header::LOCATION, self.target))
            .finish()
    }
}
