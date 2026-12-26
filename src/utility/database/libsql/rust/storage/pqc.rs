use aws_lc_rs::{
    hkdf::{self, KeyType, Salt},
    kem::{Ciphertext, DecapsulationKey, EncapsulationKey, ML_KEM_768},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chacha20poly1305::{
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
    ChaCha20Poly1305, Nonce,
};
use std::collections::HashMap;
use zeroize::Zeroizing;

const KEM_PRIVATE_KEY_BYTES: usize = 2400;
const KEM_PUBLIC_KEY_BYTES: usize = 1184;
const KEM_CIPHERTEXT_BYTES: usize = 1088;
const AEAD_KEY_BYTES: usize = 32;
const AEAD_NONCE_BYTES: usize = 12;
const AEAD_TAG_BYTES: usize = 16;
pub const MAX_CONTEXT_BYTES: usize = 256;
pub const MAX_SECRET_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_SECRET_BASE64URL_BYTES: usize = (MAX_SECRET_BYTES + 2) / 3 * 4;
pub const MAX_WRAPPED_CIPHERTEXT_BASE64URL_BYTES: usize = (MAX_SECRET_BYTES + AEAD_TAG_BYTES + 2) / 3 * 4;
pub const MAX_ENVELOPE_BYTES: usize = MAX_WRAPPED_CIPHERTEXT_BASE64URL_BYTES + 2_000;
const MAX_KEY_COUNT: usize = 8;

#[derive(Clone)]
struct KemKeyMaterial {
    private_key: Zeroizing<Vec<u8>>,
    public_key: Vec<u8>,
}

#[derive(Clone)]
pub struct PqcKeyRing {
    active_key_id: String,
    keys: HashMap<String, KemKeyMaterial>,
}

#[derive(Clone, Debug)]
pub struct WrappedSecret {
    pub key_id: String,
    pub kem_ciphertext: String,
    pub nonce: String,
    pub ciphertext: String,
}

struct OutputLength(usize);

impl KeyType for OutputLength {
    fn len(&self) -> usize {
        self.0
    }
}

impl PqcKeyRing {
    pub fn from_env() -> Result<Self, String> {
        let raw = Zeroizing::new(std::env::var("DATABASE_PQC_KEM_KEYS")
            .map_err(|_| "DATABASE_PQC_KEM_KEYS is required; refusing non-PQ encrypted storage.".to_string())?);
        let active = std::env::var("DATABASE_PQC_ACTIVE_KEY_ID")
            .map_err(|_| "DATABASE_PQC_ACTIVE_KEY_ID is required.".to_string())?;
        Self::parse(&active, &raw)
    }

    fn parse(active_key_id: &str, raw: &str) -> Result<Self, String> {
        let mut keys = HashMap::new();
        for entry in raw.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
            let mut fields = entry.splitn(3, ':');
            let id = fields.next().unwrap_or_default();
            let private = fields.next().unwrap_or_default();
            let public = fields.next().unwrap_or_default();
            if !valid_key_id(id) {
                return Err("DATABASE_PQC_KEM_KEYS contains an invalid key ID.".to_string());
            }
            if private.len() != 3_200 || public.len() != 1_579 {
                return Err("ML-KEM-768 key entries have invalid encoded key lengths.".to_string());
            }
            let private_key = Zeroizing::new(URL_SAFE_NO_PAD.decode(private)
                .map_err(|_| "DATABASE_PQC_KEM_KEYS contains an invalid base64url private key.".to_string())?);
            let public_key = URL_SAFE_NO_PAD.decode(public)
                .map_err(|_| "DATABASE_PQC_KEM_KEYS contains an invalid base64url public key.".to_string())?;
            if private_key.len() != KEM_PRIVATE_KEY_BYTES || public_key.len() != KEM_PUBLIC_KEY_BYTES {
                return Err("ML-KEM-768 keys must contain 2400 private-key bytes and 1184 public-key bytes.".to_string());
            }
            validate_key_pair(private_key.as_slice(), &public_key)?;
            if keys.insert(id.to_string(), KemKeyMaterial { private_key, public_key }).is_some() {
                return Err("DATABASE_PQC_KEM_KEYS contains a duplicate key ID.".to_string());
            }
            if keys.len() > MAX_KEY_COUNT {
                return Err("DATABASE_PQC_KEM_KEYS supports at most eight retained key pairs.".to_string());
            }
        }
        if keys.is_empty() || !keys.contains_key(active_key_id) || !valid_key_id(active_key_id) {
            return Err("DATABASE_PQC_ACTIVE_KEY_ID must identify a key pair in DATABASE_PQC_KEM_KEYS.".to_string());
        }
        Ok(Self { active_key_id: active_key_id.to_string(), keys })
    }

    pub fn from_generated_key(key_id: &str) -> Result<Self, String> {
        let (private_key, public_key) = Self::generate_key_pair()?;
        let private_key = Zeroizing::new(private_key);
        let raw = Zeroizing::new(format!("{key_id}:{}:{}", private_key.as_str(), public_key));
        Self::parse(key_id, &raw)
    }

    pub fn generate_key_pair() -> Result<(String, String), String> {
        let decapsulation_key = DecapsulationKey::generate(&ML_KEM_768)
            .map_err(|_| "AWS-LC could not generate an ML-KEM-768 key pair.".to_string())?;
        let encapsulation_key = decapsulation_key.encapsulation_key()
            .map_err(|_| "AWS-LC could not derive the ML-KEM-768 public key.".to_string())?;
        let private_key = decapsulation_key.key_bytes()
            .map_err(|_| "AWS-LC could not serialize the ML-KEM-768 private key.".to_string())?;
        let public_key = encapsulation_key.key_bytes()
            .map_err(|_| "AWS-LC could not serialize the ML-KEM-768 public key.".to_string())?;
        Ok((
            URL_SAFE_NO_PAD.encode(private_key.as_ref()),
            URL_SAFE_NO_PAD.encode(public_key.as_ref()),
        ))
    }

    pub fn active_key_id(&self) -> &str {
        &self.active_key_id
    }

    pub fn encrypt(&self, context: &str, plaintext: &str) -> Result<String, String> {
        let wrapped = self.wrap_secret(plaintext.as_bytes(), context)?;
        Ok(format!(
            "pqc2.{}.{}.{}.{}",
            wrapped.key_id,
            wrapped.kem_ciphertext,
            wrapped.nonce,
            wrapped.ciphertext,
        ))
    }

    pub fn decrypt(&self, context: &str, envelope: &str) -> Result<String, String> {
        validate_context(context)?;
        if envelope.len() > MAX_ENVELOPE_BYTES {
            return Err("The PQC envelope exceeds the supported size limit.".to_string());
        }
        let mut fields = envelope.split('.');
        if fields.next() != Some("pqc2") {
            return Err("The persisted value is not a supported PQC envelope.".to_string());
        }
        let key_id = fields.next().ok_or_else(|| "The PQC envelope has no key ID.".to_string())?;
        let kem_ciphertext = fields.next().ok_or_else(|| "The PQC envelope has no KEM ciphertext.".to_string())?;
        let nonce = fields.next().ok_or_else(|| "The PQC envelope has no nonce.".to_string())?;
        let ciphertext = fields.next().ok_or_else(|| "The PQC envelope has no ciphertext.".to_string())?;
        if !valid_key_id(key_id) || kem_ciphertext.len() > 1_500 || nonce.len() != 16
            || ciphertext.len() > MAX_WRAPPED_CIPHERTEXT_BASE64URL_BYTES {
            return Err("The PQC envelope contains invalid or oversized fields.".to_string());
        }
        if fields.next().is_some() {
            return Err("The PQC envelope has an invalid field count.".to_string());
        }
        let nonce = URL_SAFE_NO_PAD.decode(nonce)
            .map_err(|_| "The PQC envelope has an invalid nonce.".to_string())?;
        let ciphertext = URL_SAFE_NO_PAD.decode(ciphertext)
            .map_err(|_| "The PQC envelope has invalid ciphertext.".to_string())?;
        let kem_ciphertext = URL_SAFE_NO_PAD.decode(kem_ciphertext)
            .map_err(|_| "The PQC envelope has invalid KEM ciphertext.".to_string())?;
        let plaintext = self.unwrap_secret(key_id, &kem_ciphertext, &nonce, &ciphertext, context)?;
        String::from_utf8(plaintext)
            .map_err(|_| "The decrypted value is not valid UTF-8.".to_string())
    }

    pub fn wrap_secret(&self, plaintext: &[u8], context: &str) -> Result<WrappedSecret, String> {
        validate_context(context)?;
        if plaintext.len() > MAX_SECRET_BYTES {
            return Err("The secret exceeds the 64 MiB storage limit.".to_string());
        }
        let material = self.keys.get(&self.active_key_id)
            .ok_or_else(|| "The active ML-KEM-768 private key is unavailable.".to_string())?;
        let public_key = EncapsulationKey::new(&ML_KEM_768, &material.public_key)
            .map_err(|_| "The active ML-KEM-768 public key is invalid.".to_string())?;
        let (kem_ciphertext, shared_secret) = public_key.encapsulate()
            .map_err(|_| "ML-KEM-768 encapsulation failed.".to_string())?;
        let key = derive_aead_key(shared_secret.as_ref(), &self.active_key_id, context)?;
        let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
        let aad = associated_data(&self.active_key_id, context);
        let cipher = ChaCha20Poly1305::new_from_slice(&key[..])
            .map_err(|_| "The derived PQC encryption key is invalid.".to_string())?;
        let ciphertext = cipher.encrypt(&nonce, Payload { msg: plaintext, aad: &aad })
            .map_err(|_| "Authenticated PQC encryption failed.".to_string())?;
        Ok(WrappedSecret {
            key_id: self.active_key_id.clone(),
            kem_ciphertext: URL_SAFE_NO_PAD.encode(kem_ciphertext.as_ref()),
            nonce: URL_SAFE_NO_PAD.encode(nonce),
            ciphertext: URL_SAFE_NO_PAD.encode(ciphertext),
        })
    }

    pub fn unwrap_secret(
        &self,
        key_id: &str,
        kem_ciphertext: &[u8],
        nonce: &[u8],
        ciphertext: &[u8],
        context: &str,
    ) -> Result<Vec<u8>, String> {
        validate_context(context)?;
        if !valid_key_id(key_id) || kem_ciphertext.len() != KEM_CIPHERTEXT_BYTES
            || nonce.len() != AEAD_NONCE_BYTES || ciphertext.len() < AEAD_TAG_BYTES
            || ciphertext.len() > MAX_SECRET_BYTES + AEAD_TAG_BYTES {
            return Err("The PQC envelope has invalid cryptographic field lengths.".to_string());
        }
        let material = self.keys.get(key_id)
            .ok_or_else(|| format!("ML-KEM-768 key '{key_id}' is unavailable; restore it before decrypting this data."))?;
        let decapsulation_key = DecapsulationKey::new(&ML_KEM_768, material.private_key.as_slice())
            .map_err(|_| "The ML-KEM-768 private key could not be loaded.".to_string())?;
        let shared_secret = decapsulation_key.decapsulate(Ciphertext::from(kem_ciphertext))
            .map_err(|_| "ML-KEM-768 decapsulation failed.".to_string())?;
        let key = derive_aead_key(shared_secret.as_ref(), key_id, context)?;
        let cipher = ChaCha20Poly1305::new_from_slice(&key[..])
            .map_err(|_| "The derived PQC decryption key is invalid.".to_string())?;
        let aad = associated_data(key_id, context);
        cipher.decrypt(Nonce::from_slice(nonce), Payload { msg: ciphertext, aad: &aad })
            .map_err(|_| "The PQC value failed authenticated decryption.".to_string())
    }

    pub fn needs_rotation(&self, envelope: &str) -> bool {
        envelope.split('.').nth(1) != Some(self.active_key_id.as_str())
    }
}

fn validate_key_pair(private_key: &[u8], public_key: &[u8]) -> Result<(), String> {
    let decapsulation_key = DecapsulationKey::new(&ML_KEM_768, private_key)
        .map_err(|_| "The ML-KEM-768 private key could not be parsed.".to_string())?;
    let encapsulation_key = EncapsulationKey::new(&ML_KEM_768, public_key)
        .map_err(|_| "The ML-KEM-768 public key could not be parsed.".to_string())?;
    let (ciphertext, encapsulated_secret) = encapsulation_key.encapsulate()
        .map_err(|_| "The ML-KEM-768 key pair could not be validated.".to_string())?;
    let decapsulated_secret = decapsulation_key.decapsulate(Ciphertext::from(ciphertext.as_ref()))
        .map_err(|_| "The ML-KEM-768 key pair did not pass its pair-consistency check.".to_string())?;
    if encapsulated_secret.as_ref() != decapsulated_secret.as_ref() {
        return Err("The ML-KEM-768 public and private keys do not form a matching pair.".to_string());
    }
    Ok(())
}

fn derive_aead_key(shared_secret: &[u8], key_id: &str, context: &str) -> Result<Zeroizing<[u8; AEAD_KEY_BYTES]>, String> {
    let salt = Salt::new(hkdf::HKDF_SHA512, b"Lemegeton.PQC.HKDF-SHA512.v2");
    let prk = salt.extract(shared_secret);
    let mut info = b"Lemegeton.PQC.AEAD.v2\0".to_vec();
    info.extend_from_slice(&(key_id.len() as u16).to_be_bytes());
    info.extend_from_slice(key_id.as_bytes());
    info.extend_from_slice(&(context.len() as u16).to_be_bytes());
    info.extend_from_slice(context.as_bytes());
    let info_parts: [&[u8]; 1] = [info.as_slice()];
    let okm = prk.expand(&info_parts, OutputLength(AEAD_KEY_BYTES))
        .map_err(|_| "PQC HKDF-SHA-512 key derivation failed.".to_string())?;
    let mut key = Zeroizing::new([0u8; AEAD_KEY_BYTES]);
    okm.fill(&mut *key)
        .map_err(|_| "PQC HKDF-SHA-512 key derivation failed.".to_string())?;
    Ok(key)
}

fn associated_data(key_id: &str, context: &str) -> Vec<u8> {
    let mut aad = b"Lemegeton.PQC.Envelope.v2\0".to_vec();
    aad.extend_from_slice(&(key_id.len() as u16).to_be_bytes());
    aad.extend_from_slice(key_id.as_bytes());
    aad.extend_from_slice(&(context.len() as u16).to_be_bytes());
    aad.extend_from_slice(context.as_bytes());
    aad
}

fn validate_context(context: &str) -> Result<(), String> {
    if context.trim().is_empty() || context.len() > MAX_CONTEXT_BYTES {
        return Err("A non-empty, stable PQC context of at most 256 bytes is required.".to_string());
    }
    Ok(())
}

fn valid_key_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ml_kem_768_envelopes_authenticate_payload_and_record_context() {
        let ring = PqcKeyRing::from_generated_key("primary").unwrap();
        let envelope = ring.encrypt("dashboard-session:one", "access-and-refresh-token").unwrap();
        assert_eq!(
            ring.decrypt("dashboard-session:one", &envelope).unwrap(),
            "access-and-refresh-token",
        );
        assert!(ring.decrypt("dashboard-session:two", &envelope).is_err());
        let mut changed = envelope.into_bytes();
        let last = changed.len() - 1;
        changed[last] ^= 1;
        assert!(ring.decrypt("dashboard-session:one", std::str::from_utf8(&changed).unwrap()).is_err());
        assert!(ring.decrypt("dashboard-session:one", "pqc2.bad$.not-base64.not-base64.not-base64").is_err());
        assert!(ring.wrap_secret(b"secret", &"x".repeat(MAX_CONTEXT_BYTES + 1)).is_err());
    }

    #[test]
    fn pqc_envelope_rejects_malformed_identifiers_and_oversized_contexts() {
        let ring = PqcKeyRing::from_generated_key("primary").unwrap();
        assert!(ring.decrypt(" ", "pqc2.primary.invalid.invalid.invalid").is_err());
        assert!(ring.decrypt("x".repeat(MAX_CONTEXT_BYTES + 1).as_str(), "pqc2.primary.invalid.invalid.invalid").is_err());
        assert!(ring.wrap_secret(b"secret", &"x".repeat(MAX_CONTEXT_BYTES + 1)).is_err());
    }

    #[test]
    fn retained_ml_kem_keys_decrypt_previous_envelopes_after_rotation() {
        let previous = PqcKeyRing::from_generated_key("old").unwrap();
        let wrapped = previous.wrap_secret(b"backup-data-key", "backup-key-wrap:old").unwrap();
        let next = PqcKeyRing::from_generated_key("new").unwrap();
        let current = PqcKeyRing {
            active_key_id: "new".to_string(),
            keys: HashMap::from([
                ("old".to_string(), previous.keys.get("old").unwrap().clone()),
                ("new".to_string(), next.keys.get("new").unwrap().clone()),
            ]),
        };
        let kem_ciphertext = URL_SAFE_NO_PAD.decode(wrapped.kem_ciphertext).unwrap();
        let nonce = URL_SAFE_NO_PAD.decode(wrapped.nonce).unwrap();
        let ciphertext = URL_SAFE_NO_PAD.decode(wrapped.ciphertext).unwrap();
        assert_eq!(
            current.unwrap_secret("old", &kem_ciphertext, &nonce, &ciphertext, "backup-key-wrap:old").unwrap(),
            b"backup-data-key",
        );
    }
}
