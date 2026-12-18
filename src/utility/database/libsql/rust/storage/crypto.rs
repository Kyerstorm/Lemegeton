use crate::pqc::{PqcKeyRing, MAX_ENVELOPE_BYTES, MAX_SECRET_BYTES};
use aws_lc_rs::{
    hkdf::{self, KeyType, Salt},
    signature::{KeyPair, PqdsaKeyPair, UnparsedPublicKey, ML_DSA_65, ML_DSA_65_SIGNING},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    ChaCha20Poly1305, Nonce,
};
use std::{collections::HashMap, sync::OnceLock};
use zeroize::Zeroizing;

#[derive(Clone)]
pub struct StorageCipher {
    active_key_id: String,
    keys: HashMap<String, Zeroizing<[u8; 32]>>,
    pqc: PqcKeyRing,
}

struct OutputLength(usize);

impl KeyType for OutputLength {
    fn len(&self) -> usize {
        self.0
    }
}

impl StorageCipher {
    pub fn from_env() -> Result<Self, String> {
        let raw = Zeroizing::new(std::env::var("DATABASE_ENCRYPTION_KEYS")
            .map_err(|_| "DATABASE_ENCRYPTION_KEYS is required for legacy envelope recovery and ML-DSA signing.".to_string())?);
        let active = std::env::var("DATABASE_ENCRYPTION_ACTIVE_KEY_ID")
            .map_err(|_| "DATABASE_ENCRYPTION_ACTIVE_KEY_ID is required.".to_string())?;
        let mut keys = HashMap::new();
        for entry in raw.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
            let (id, encoded) = entry.split_once(':')
                .ok_or_else(|| "DATABASE_ENCRYPTION_KEYS contains an invalid key entry.".to_string())?;
            if !valid_key_id(id) || encoded.len() != 64 || !encoded.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("DATABASE_ENCRYPTION_KEYS must use key IDs and 64-character hexadecimal keys.".to_string());
            }
            let mut key = Zeroizing::new([0_u8; 32]);
            for (index, byte) in key.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&encoded[index * 2..index * 2 + 2], 16)
                    .map_err(|_| "DATABASE_ENCRYPTION_KEYS contains a non-hexadecimal key.".to_string())?;
            }
            if keys.insert(id.to_string(), key).is_some() {
                return Err("DATABASE_ENCRYPTION_KEYS contains a duplicate key ID.".to_string());
            }
        }
        let pqc = PqcKeyRing::from_env()?;
        Self::new(active, keys, pqc)
    }

    pub fn from_single_key(key_id: &str, key: [u8; 32]) -> Result<Self, String> {
        let mut keys = HashMap::new();
        keys.insert(key_id.to_string(), Zeroizing::new(key));
        static TEST_PQC_KEY_RING: OnceLock<PqcKeyRing> = OnceLock::new();
        let pqc = TEST_PQC_KEY_RING.get_or_init(|| {
            PqcKeyRing::from_generated_key("test-only")
                .expect("test ML-KEM key generation must succeed")
        }).clone();
        Self::new(key_id.to_string(), keys, pqc)
    }

    fn new(
        active_key_id: String,
        keys: HashMap<String, Zeroizing<[u8; 32]>>,
        pqc: PqcKeyRing,
    ) -> Result<Self, String> {
        if !valid_key_id(&active_key_id) || !keys.contains_key(&active_key_id) {
            return Err("The active database encryption key ID is not present in the legacy key ring.".to_string());
        }
        if keys.is_empty() || keys.len() > 8 {
            return Err("The legacy database encryption key ring must contain between one and eight keys.".to_string());
        }
        Ok(Self { active_key_id, keys, pqc })
    }

    pub fn active_key_id(&self) -> &str {
        self.pqc.active_key_id()
    }

    /// New persisted values always use the post-quantum ML-KEM-768 envelope.
    pub fn encrypt(&self, context: &str, plaintext: &str) -> Result<String, String> {
        self.pqc.encrypt(context, plaintext)
    }

    /// Reads PQC2 values and older authenticated V1 values so existing installations can migrate.
    pub fn decrypt(&self, context: &str, envelope: &str) -> Result<String, String> {
        if envelope.starts_with("pqc2.") {
            return self.pqc.decrypt(context, envelope);
        }
        self.decrypt_legacy(context, envelope)
    }

    fn decrypt_legacy(&self, context: &str, envelope: &str) -> Result<String, String> {
        if envelope.len() > MAX_ENVELOPE_BYTES {
            return Err("The legacy encrypted value exceeds the supported size limit.".to_string());
        }
        let mut parts = envelope.split('.');
        if parts.next() != Some("v1") {
            return Err("The persisted value is not a supported PQC or legacy envelope.".to_string());
        }
        let key_id = parts.next().ok_or_else(|| "The legacy encrypted value has no key ID.".to_string())?;
        let nonce = parts.next().and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
            .ok_or_else(|| "The legacy encrypted value has an invalid nonce.".to_string())?;
        let ciphertext = parts.next().and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
            .ok_or_else(|| "The legacy encrypted value has invalid ciphertext.".to_string())?;
        if parts.next().is_some() || !valid_key_id(key_id) || nonce.len() != 12 || ciphertext.len() < 16 || ciphertext.len() > MAX_SECRET_BYTES + 16 {
            return Err("The legacy encrypted value has an invalid envelope.".to_string());
        }
        let key = self.keys.get(key_id)
            .ok_or_else(|| format!("Legacy database encryption key '{key_id}' is unavailable; restore it before migration."))?;
        let cipher = ChaCha20Poly1305::new_from_slice(&key[..])
            .map_err(|_| "The legacy database encryption key is invalid.".to_string())?;
        let plaintext = cipher.decrypt(
            Nonce::from_slice(&nonce),
            Payload { msg: &ciphertext, aad: context.as_bytes() },
        ).map_err(|_| "The legacy persisted value failed authenticated decryption.".to_string())?;
        String::from_utf8(plaintext).map_err(|_| "The decrypted value is not valid UTF-8.".to_string())
    }

    pub fn needs_rotation(&self, envelope: &str) -> bool {
        !envelope.starts_with("pqc2.") || self.pqc.needs_rotation(envelope)
    }

    /// FIPS 204 ML-DSA-65 signs canonical, domain-separated application attestations.
    pub fn sign(&self, context: &str, message: &[u8]) -> Result<String, String> {
        validate_signature_input(context, message)?;
        let key = self.keys.get(&self.active_key_id)
            .ok_or_else(|| "The active ML-DSA seed key is unavailable.".to_string())?;
        let seed = derive_mldsa_seed(&**key, &self.active_key_id)?;
        let key_pair = PqdsaKeyPair::from_seed(&ML_DSA_65_SIGNING, &*seed)
            .map_err(|_| "The ML-DSA-65 signing key could not be derived.".to_string())?;
        let canonical = signature_message(context, message)?;
        let mut signature = vec![0_u8; ML_DSA_65_SIGNING.signature_len()];
        let length = key_pair.sign(&canonical, &mut signature)
            .map_err(|_| "ML-DSA-65 signing failed.".to_string())?;
        signature.truncate(length);
        Ok(format!("mldsa65.v1.{}.{}", self.active_key_id, URL_SAFE_NO_PAD.encode(signature)))
    }

    pub fn verify(&self, context: &str, message: &[u8], envelope: &str) -> Result<(), String> {
        validate_signature_input(context, message)?;
        let mut parts = envelope.split('.');
        if parts.next() != Some("mldsa65") || parts.next() != Some("v1") {
            return Err("The ML-DSA signature envelope is not supported.".to_string());
        }
        let key_id = parts.next().ok_or_else(|| "The ML-DSA signature has no key ID.".to_string())?;
        let signature = parts.next().and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
            .ok_or_else(|| "The ML-DSA signature encoding is invalid.".to_string())?;
        if parts.next().is_some() || signature.len() != ML_DSA_65_SIGNING.signature_len() {
            return Err("The ML-DSA signature envelope has invalid fields.".to_string());
        }
        let key = self.keys.get(key_id)
            .ok_or_else(|| format!("ML-DSA signing key '{key_id}' is unavailable."))?;
        let seed = derive_mldsa_seed(&**key, key_id)?;
        let key_pair = PqdsaKeyPair::from_seed(&ML_DSA_65_SIGNING, &*seed)
            .map_err(|_| "The ML-DSA-65 verification key could not be derived.".to_string())?;
        let canonical = signature_message(context, message)?;
        let verifier = UnparsedPublicKey::new(&ML_DSA_65, key_pair.public_key().as_ref());
        verifier.verify(&canonical, &signature)
            .map_err(|_| "The ML-DSA-65 signature is invalid.".to_string())
    }

    pub fn signing_public_key(&self, key_id: &str) -> Result<String, String> {
        let key = self.keys.get(key_id)
            .ok_or_else(|| format!("ML-DSA signing key '{key_id}' is unavailable."))?;
        let seed = derive_mldsa_seed(&**key, key_id)?;
        let pair = PqdsaKeyPair::from_seed(&ML_DSA_65_SIGNING, &*seed)
            .map_err(|_| "The ML-DSA-65 public key could not be derived.".to_string())?;
        Ok(URL_SAFE_NO_PAD.encode(pair.public_key().as_ref()))
    }

    pub fn wrap_backup_key(&self, secret: &[u8], context: &str) -> Result<crate::pqc::WrappedSecret, String> {
        self.pqc.wrap_secret(secret, context)
    }

    pub fn unwrap_backup_key(
        &self,
        key_id: &str,
        kem_ciphertext: &[u8],
        nonce: &[u8],
        ciphertext: &[u8],
        context: &str,
    ) -> Result<Vec<u8>, String> {
        self.pqc.unwrap_secret(key_id, kem_ciphertext, nonce, ciphertext, context)
    }

    pub fn generate_pqc_key_pair() -> Result<(String, String), String> {
        PqcKeyRing::generate_key_pair()
    }
}

fn validate_signature_input(context: &str, message: &[u8]) -> Result<(), String> {
    if context.trim().is_empty() || context.len() > 256 || message.len() > 1024 * 1024 {
        return Err("The ML-DSA context or signed payload exceeds the supported size.".to_string());
    }
    Ok(())
}

fn derive_mldsa_seed(key: &[u8; 32], key_id: &str) -> Result<Zeroizing<[u8; 32]>, String> {
    let salt = Salt::new(hkdf::HKDF_SHA512, b"Lemegeton.ML-DSA-65.seed.v1");
    let prk = salt.extract(key);
    let mut info = b"Lemegeton.ML-DSA-65.keygen.v1\0".to_vec();
    info.extend_from_slice(&(key_id.len() as u16).to_be_bytes());
    info.extend_from_slice(key_id.as_bytes());
    let info_parts: [&[u8]; 1] = [info.as_slice()];
    let okm = prk.expand(&info_parts, OutputLength(32))
        .map_err(|_| "HKDF-SHA-512 could not derive the ML-DSA-65 seed.".to_string())?;
    let mut seed = Zeroizing::new([0_u8; 32]);
    okm.fill(&mut *seed)
        .map_err(|_| "HKDF-SHA-512 could not derive the ML-DSA-65 seed.".to_string())?;
    Ok(seed)
}

fn signature_message(context: &str, message: &[u8]) -> Result<Vec<u8>, String> {
    let mut canonical = b"Lemegeton.ML-DSA-65.signature.v1\0".to_vec();
    canonical.extend_from_slice(&(context.len() as u16).to_be_bytes());
    canonical.extend_from_slice(context.as_bytes());
    canonical.extend_from_slice(&(message.len() as u32).to_be_bytes());
    canonical.extend_from_slice(message);
    Ok(canonical)
}

fn valid_key_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_envelopes_remain_decryptable_while_new_values_use_ml_kem() {
        let cipher = StorageCipher::from_single_key("primary", [7_u8; 32]).unwrap();
        let legacy_nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
        let legacy_cipher = ChaCha20Poly1305::new_from_slice(&[7_u8; 32]).unwrap();
        let legacy_ciphertext = legacy_cipher.encrypt(
            &legacy_nonce,
            Payload { msg: b"old-session", aad: b"sessions:one" },
        ).unwrap();
        let legacy = format!(
            "v1.primary.{}.{}",
            URL_SAFE_NO_PAD.encode(legacy_nonce),
            URL_SAFE_NO_PAD.encode(legacy_ciphertext),
        );
        assert_eq!(cipher.decrypt("sessions:one", &legacy).unwrap(), "old-session");

        let encrypted = cipher.encrypt("sessions:two", "new-session").unwrap();
        assert!(encrypted.starts_with("pqc2."));
        assert_eq!(cipher.decrypt("sessions:two", &encrypted).unwrap(), "new-session");
        assert!(cipher.decrypt("sessions:three", &encrypted).is_err());
        assert!(cipher.needs_rotation(&legacy));
        assert!(!cipher.needs_rotation(&encrypted));
    }

    #[test]
    fn database_backup_manifest_signatures_are_context_bound_and_tamper_evident() {
        let cipher = StorageCipher::from_single_key("backup", [17_u8; 32]).unwrap();
        let payload = br#"{"format":"lemegeton-database-backup","version":2}"#;
        let signature = cipher.sign("database-backup-manifest:v2", payload).unwrap();
        assert!(cipher.verify("database-backup-manifest:v2", payload, &signature).is_ok());
        assert!(cipher.verify("database-backup-manifest:v2", b"modified", &signature).is_err());
        assert!(cipher.verify("different-context", payload, &signature).is_err());
    }

    #[test]
    fn ml_dsa_65_signatures_are_context_bound_and_tamper_evident() {
        let cipher = StorageCipher::from_single_key("primary", [9_u8; 32]).unwrap();
        let signature = cipher.sign("dashboard-outbox", b"event-payload").unwrap();
        assert!(signature.starts_with("mldsa65.v1.primary."));
        assert!(cipher.verify("dashboard-outbox", b"event-payload", &signature).is_ok());
        assert!(cipher.verify("other-context", b"event-payload", &signature).is_err());
        assert!(cipher.verify("dashboard-outbox", b"changed", &signature).is_err());
    }
}
