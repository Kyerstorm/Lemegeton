use lemegeton_storage::{json_params, result_to_json, LibSqlStore, LibSqlTransaction, PqcKeyRing, StorageCipher};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use napi::{Error, Result};
use napi_derive::napi;
use serde_json::Value as JsonValue;
use std::{collections::HashMap, sync::{Arc, OnceLock}};
use tokio::sync::{Mutex, RwLock};
use zeroize::Zeroize;

type TransactionHandle = Arc<Mutex<Option<LibSqlTransaction>>>;

static DATABASE: OnceLock<Arc<RwLock<Option<Arc<LibSqlStore>>>>> = OnceLock::new();
static TRANSACTIONS: OnceLock<Arc<Mutex<HashMap<String, TransactionHandle>>>> = OnceLock::new();
static STORAGE_CIPHER: OnceLock<std::result::Result<StorageCipher, String>> = OnceLock::new();
static PQC_KEY_RING: OnceLock<std::result::Result<PqcKeyRing, String>> = OnceLock::new();

fn storage_cipher() -> Result<&'static StorageCipher> {
    match STORAGE_CIPHER.get_or_init(StorageCipher::from_env) {
        Ok(cipher) => Ok(cipher),
        Err(error) => Err(Error::from_reason(error.clone())),
    }
}

fn pqc_key_ring() -> Result<&'static PqcKeyRing> {
    match PQC_KEY_RING.get_or_init(PqcKeyRing::from_env) {
        Ok(ring) => Ok(ring),
        Err(error) => Err(Error::from_reason(error.clone())),
    }
}

fn database_slot() -> &'static Arc<RwLock<Option<Arc<LibSqlStore>>>> {
    DATABASE.get_or_init(|| Arc::new(RwLock::new(None)))
}

fn transaction_slot() -> &'static Arc<Mutex<HashMap<String, TransactionHandle>>> {
    TRANSACTIONS.get_or_init(|| Arc::new(Mutex::new(HashMap::new())))
}

async fn database() -> Result<Arc<LibSqlStore>> {
    database_slot().read().await.clone()
        .ok_or_else(|| Error::from_reason("The libSQL database has not been opened."))
}

fn parse_params(raw: &str) -> Result<Vec<libsql::Value>> {
    let parsed: JsonValue = serde_json::from_str(raw)
        .map_err(|error| Error::from_reason(format!("Invalid database parameters: {error}")))?;
    json_params(parsed).map_err(Error::from_reason)
}

fn encode_result(result: lemegeton_storage::QueryResult) -> Result<String> {
    serde_json::to_string(&result_to_json(result))
        .map_err(|error| Error::from_reason(format!("Could not encode database result: {error}")))
}

#[napi]
pub async fn open_database(path: String) -> Result<()> {
    let store = LibSqlStore::open(&path).await.map_err(Error::from_reason)?;
    *database_slot().write().await = Some(Arc::new(store));
    Ok(())
}

#[napi]
pub async fn backup_database(path: String) -> Result<()> {
    database().await?.backup_to(&path).await.map_err(Error::from_reason)
}

#[napi]
pub async fn inspect_database(path: String) -> Result<String> {
    let store = LibSqlStore::open(&path).await.map_err(Error::from_reason)?;
    let (integrity, table_count) = store.inspect().await.map_err(Error::from_reason)?;
    serde_json::to_string(&serde_json::json!({
        "integrity": integrity,
        "tableCount": table_count,
    })).map_err(|error| Error::from_reason(format!("Could not encode libSQL inspection: {error}")))
}

#[napi]
pub async fn integrity_check() -> Result<String> {
    database().await?.integrity_check().await.map_err(Error::from_reason)
}

#[napi]
pub async fn execute_batch(sql: String) -> Result<()> {
    database().await?.execute_batch(&sql).await.map_err(Error::from_reason)
}

#[napi]
pub async fn query_database(sql: String, params: String) -> Result<String> {
    let values = parse_params(&params)?;
    let result = database().await?.query(&sql, values).await.map_err(Error::from_reason)?;
    encode_result(result)
}

#[napi]
pub async fn begin_transaction() -> Result<String> {
    let transaction = database().await?.begin().await.map_err(Error::from_reason)?;
    let id = uuid::Uuid::new_v4().to_string();
    transaction_slot().lock().await.insert(id.clone(), Arc::new(Mutex::new(Some(transaction))));
    Ok(id)
}

#[napi]
pub async fn query_transaction(id: String, sql: String, params: String) -> Result<String> {
    let values = parse_params(&params)?;
    let handle = transaction_slot().lock().await.get(&id).cloned()
        .ok_or_else(|| Error::from_reason("The database transaction is no longer active."))?;
    let guard = handle.lock().await;
    let transaction = guard.as_ref()
        .ok_or_else(|| Error::from_reason("The database transaction is no longer active."))?;
    let result = transaction.query(&sql, values).await.map_err(Error::from_reason)?;
    encode_result(result)
}

#[napi]
pub async fn commit_transaction(id: String) -> Result<()> {
    let handle = transaction_slot().lock().await.remove(&id)
        .ok_or_else(|| Error::from_reason("The database transaction is no longer active."))?;
    let transaction = handle.lock().await.take()
        .ok_or_else(|| Error::from_reason("The database transaction has already completed."))?;
    transaction.commit().await.map_err(Error::from_reason)
}

#[napi]
pub async fn rollback_transaction(id: String) -> Result<()> {
    let handle = transaction_slot().lock().await.remove(&id)
        .ok_or_else(|| Error::from_reason("The database transaction is no longer active."))?;
    let transaction = handle.lock().await.take()
        .ok_or_else(|| Error::from_reason("The database transaction has already completed."))?;
    transaction.rollback().await.map_err(Error::from_reason)
}

#[napi]
pub fn encrypt_data(mut plaintext: String, context: String) -> Result<String> {
    let result = storage_cipher()?.encrypt(&context, &plaintext);
    use zeroize::Zeroize;
    plaintext.zeroize();
    result.map_err(Error::from_reason)
}

#[napi]
pub fn decrypt_data(envelope: String, context: String) -> Result<String> {
    storage_cipher()?.decrypt(&context, &envelope).map_err(Error::from_reason)
}

#[napi]
pub fn generate_pqc_kem_key_pair() -> Result<String> {
    let (private_key, public_key) = StorageCipher::generate_pqc_key_pair()
        .map_err(Error::from_reason)?;
    serde_json::to_string(&serde_json::json!({
        "privateKey": private_key,
        "publicKey": public_key,
        "algorithm": "ML-KEM-768",
    })).map_err(|error| Error::from_reason(format!("Could not encode the PQC key pair: {error}")))
}

#[napi]
pub fn pqc_active_key_id() -> Result<String> {
    Ok(pqc_key_ring()?.active_key_id().to_string())
}

#[napi]
pub fn wrap_pqc_secret(secret_base64url: String, context: String) -> Result<String> {
    let mut secret = URL_SAFE_NO_PAD.decode(secret_base64url)
        .map_err(|_| Error::from_reason("The secret to wrap is not valid base64url."))?;
    let result = match pqc_key_ring() {
        Ok(ring) => ring.wrap_secret(&secret, &context),
        Err(error) => {
            secret.zeroize();
            return Err(error);
        }
    };
    secret.zeroize();
    let wrapped = result.map_err(Error::from_reason)?;
    serde_json::to_string(&serde_json::json!({
        "keyId": wrapped.key_id,
        "kemCiphertext": wrapped.kem_ciphertext,
        "nonce": wrapped.nonce,
        "ciphertext": wrapped.ciphertext,
    })).map_err(|error| Error::from_reason(format!("Could not encode the wrapped PQC secret: {error}")))
}

#[napi]
pub fn unwrap_pqc_secret(
    key_id: String,
    kem_ciphertext: String,
    nonce: String,
    ciphertext: String,
    context: String,
) -> Result<String> {
    let kem_ciphertext = URL_SAFE_NO_PAD.decode(kem_ciphertext)
        .map_err(|_| Error::from_reason("The PQC KEM ciphertext is invalid."))?;
    let nonce = URL_SAFE_NO_PAD.decode(nonce)
        .map_err(|_| Error::from_reason("The PQC nonce is invalid."))?;
    let ciphertext = URL_SAFE_NO_PAD.decode(ciphertext)
        .map_err(|_| Error::from_reason("The wrapped PQC secret is invalid."))?;
    let result = match pqc_key_ring() {
        Ok(ring) => ring.unwrap_secret(&key_id, &kem_ciphertext, &nonce, &ciphertext, &context),
        Err(error) => return Err(error),
    };
    let mut secret = result.map_err(Error::from_reason)?;
    let encoded = URL_SAFE_NO_PAD.encode(&secret);
    secret.zeroize();
    Ok(encoded)
}

#[napi]
pub fn sign_pqc_message(context: String, message: String) -> Result<String> {
    storage_cipher()?.sign(&context, message.as_bytes()).map_err(Error::from_reason)
}

#[napi]
pub fn verify_pqc_message(context: String, message: String, signature: String) -> Result<bool> {
    Ok(storage_cipher()?.verify(&context, message.as_bytes(), &signature).is_ok())
}

#[napi]
pub fn get_pqc_signing_public_key(key_id: String) -> Result<String> {
    storage_cipher()?.signing_public_key(&key_id).map_err(Error::from_reason)
}
