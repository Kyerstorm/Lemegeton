use actix_web::{
    dev::Payload,
    error::ErrorInternalServerError,
    web,
    Error, FromRequest, HttpRequest, HttpResponse, Responder,
};
use futures_util::future::{ready, LocalBoxFuture, Ready};
use http::HeaderMap;
use serde::{de::DeserializeOwned, Serialize};
use std::ops::Deref;

pub type Response = HttpResponse;
pub type FormRejection = Error;

pub struct State<T>(pub T);

impl<T: Clone + 'static> FromRequest for State<T> {
    type Error = Error;
    type Future = Ready<Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, _: &mut Payload) -> Self::Future {
        ready(
            request
                .app_data::<web::Data<T>>()
                .map(|state| Self(state.get_ref().clone()))
                .ok_or_else(|| ErrorInternalServerError("Application state is unavailable.")),
        )
    }
}

pub struct Headers(pub HeaderMap);

impl Deref for Headers {
    type Target = HeaderMap;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl FromRequest for Headers {
    type Error = Error;
    type Future = Ready<Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, _: &mut Payload) -> Self::Future {
        ready(Ok(Self(request.headers().clone())))
    }
}

pub struct Path<T>(pub T);

impl<T> FromRequest for Path<T>
where
    T: DeserializeOwned + 'static,
{
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, payload: &mut Payload) -> Self::Future {
        let future = web::Path::<T>::from_request(request, payload);
        Box::pin(async move { future.await.map(|value| Self(value.into_inner())) })
    }
}

pub struct Query<T>(pub T);

impl<T> FromRequest for Query<T>
where
    T: DeserializeOwned + 'static,
{
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, payload: &mut Payload) -> Self::Future {
        let future = web::Query::<T>::from_request(request, payload);
        Box::pin(async move { future.await.map(|value| Self(value.into_inner())) })
    }
}

pub struct Json<T>(pub T);

impl<T> FromRequest for Json<T>
where
    T: DeserializeOwned + 'static,
{
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, payload: &mut Payload) -> Self::Future {
        let future = web::Json::<T>::from_request(request, payload);
        Box::pin(async move { future.await.map(|value| Self(value.into_inner())) })
    }
}

impl<T> Responder for Json<T>
where
    T: Serialize,
{
    type Body = actix_web::body::BoxBody;

    fn respond_to(self, _: &HttpRequest) -> HttpResponse<Self::Body> {
        HttpResponse::Ok().json(self.0)
    }
}

pub struct Form<T>(pub T);

impl<T> FromRequest for Form<T>
where
    T: DeserializeOwned + 'static,
{
    type Error = Error;
    type Future = LocalBoxFuture<'static, Result<Self, Self::Error>>;

    fn from_request(request: &HttpRequest, payload: &mut Payload) -> Self::Future {
        let future = web::Form::<T>::from_request(request, payload);
        Box::pin(async move { future.await.map(|value| Self(value.into_inner())) })
    }
}

pub trait IntoResponse {
    fn into_response(self) -> Response;
}

impl IntoResponse for HttpResponse {
    fn into_response(self) -> Response {
        self
    }
}

impl<T> IntoResponse for Json<T>
where
    T: Serialize,
{
    fn into_response(self) -> Response {
        HttpResponse::Ok().json(self.0)
    }
}

impl<T> IntoResponse for (http::StatusCode, Json<T>)
where
    T: Serialize,
{
    fn into_response(self) -> Response {
        HttpResponse::build(self.0).json(self.1.0)
    }
}

impl IntoResponse for (http::StatusCode, &'static str) {
    fn into_response(self) -> Response {
        HttpResponse::build(self.0).body(self.1)
    }
}
