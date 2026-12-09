use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chacha20poly1305::{
    aead::{Aead, AeadCore, KeyInit, OsRng, Payload},
    ChaCha20Poly1305, Nonce,
};
use std::collections::HashMap;

#[derive(Clone)]
pub struct StorageCipher {
    active_key_id: String,
    keys: HashMap<String, [u8; 32]>,
}

impl StorageCipher {
    pub fn from_env() -> Result<Self, String> {
        let raw = std::env::var("DATABASE_ENCRYPTION_KEYS")
            .map_err(|_| "DATABASE_ENCRYPTION_KEYS is required; refusing plaintext secret storage.".to_string())?;
        let active = std::env::var("DATABASE_ENCRYPTION_ACTIVE_KEY_ID")
            .map_err(|_| "DATABASE_ENCRYPTION_ACTIVE_KEY_ID is required.".to_string())?;
        let mut keys = HashMap::new();
        for entry in raw.split(',').map(str::trim).filter(|entry| !entry.is_empty()) {
            let (id, encoded) = entry.split_once(':')
                .ok_or_else(|| "DATABASE_ENCRYPTION_KEYS contains an invalid key entry.".to_string())?;
            if !valid_key_id(id) || encoded.len() != 64 || !encoded.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("DATABASE_ENCRYPTION_KEYS must use key IDs and 64-character hexadecimal keys.".to_string());
            }
            let mut key = [0_u8; 32];
            for (index, byte) in key.iter_mut().enumerate() {
                *byte = u8::from_str_radix(&encoded[index * 2..index * 2 + 2], 16)
                    .map_err(|_| "DATABASE_ENCRYPTION_KEYS contains a non-hexadecimal key.".to_string())?;
            }
            if keys.insert(id.to_string(), key).is_some() {
                return Err("DATABASE_ENCRYPTION_KEYS contains a duplicate key ID.".to_string());
            }
        }
        Self::new(active, keys)
    }

    pub fn from_single_key(key_id: &str, key: [u8; 32]) -> Result<Self, String> {
        let mut keys = HashMap::new();
        keys.insert(key_id.to_string(), key);
        Self::new(key_id.to_string(), keys)
    }

    fn new(active_key_id: String, keys: HashMap<String, [u8; 32]>) -> Result<Self, String> {
        if !valid_key_id(&active_key_id) || !keys.contains_key(&active_key_id) {
            return Err("The active database encryption key ID is not present in the key ring.".to_string());
        }
        if keys.is_empty() || keys.len() > 8 {
            return Err("The database encryption key ring must contain between one and eight keys.".to_string());
        }
        Ok(Self { active_key_id, keys })
    }

    pub fn active_key_id(&self) -> &str {
        &self.active_key_id
    }

    pub fn encrypt(&self, context: &str, plaintext: &str) -> Result<String, String> {
        let key = self.keys.get(&self.active_key_id)
            .ok_or_else(|| "The active database encryption key is unavailable.".to_string())?;
        let cipher = ChaCha20Poly1305::new_from_slice(key)
            .map_err(|_| "The database encryption key is invalid.".to_string())?;
        let nonce = ChaCha20Poly1305::generate_nonce(&mut OsRng);
        let ciphertext = cipher.encrypt(&nonce, Payload { msg: plaintext.as_bytes(), aad: context.as_bytes() })
            .map_err(|_| "Could not encrypt persisted data.".to_string())?;
        Ok(format!(
            "v1.{}.{}.{}",
            self.active_key_id,
            URL_SAFE_NO_PAD.encode(nonce),
            URL_SAFE_NO_PAD.encode(ciphertext),
        ))
    }

    pub fn decrypt(&self, context: &str, envelope: &str) -> Result<String, String> {
        let mut parts = envelope.split('.');
        if parts.next() != Some("v1") {
            return Err("The persisted value is not an encrypted Lemegeton envelope.".to_string());
        }
        let key_id = parts.next().ok_or_else(|| "The encrypted value has no key ID.".to_string())?;
        let nonce = parts.next().and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
            .ok_or_else(|| "The encrypted value has an invalid nonce.".to_string())?;
        let ciphertext = parts.next().and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
            .ok_or_else(|| "The encrypted value has invalid ciphertext.".to_string())?;
        if parts.next().is_some() || nonce.len() != 12 {
            return Err("The encrypted value has an invalid envelope.".to_string());
        }
        let key = self.keys.get(key_id)
            .ok_or_else(|| format!("Database encryption key '{key_id}' is unavailable; restore it before continuing."))?;
        let cipher = ChaCha20Poly1305::new_from_slice(key)
            .map_err(|_| "The database encryption key is invalid.".to_string())?;
        let plaintext = cipher.decrypt(
            Nonce::from_slice(&nonce),
            Payload { msg: &ciphertext, aad: context.as_bytes() },
        ).map_err(|_| "The persisted value failed authenticated decryption.".to_string())?;
        String::from_utf8(plaintext).map_err(|_| "The decrypted value is not valid UTF-8.".to_string())
    }

    pub fn needs_rotation(&self, envelope: &str) -> bool {
        envelope.split('.').nth(1) != Some(self.active_key_id.as_str())
    }
}

fn valid_key_id(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authenticated_envelopes_bind_ciphertext_to_record_context() {
        let cipher = StorageCipher::from_single_key("primary", [7_u8; 32]).unwrap();
        let envelope = cipher.encrypt("sessions:one", "refresh-token").unwrap();
        assert_eq!(cipher.decrypt("sessions:one", &envelope).unwrap(), "refresh-token");
        assert!(cipher.decrypt("sessions:two", &envelope).is_err());
        let mut tampered = envelope.clone();
        tampered.push('x');
        assert!(cipher.decrypt("sessions:one", &tampered).is_err());
    }

    #[test]
    fn retained_previous_keys_allow_decryption_and_lazy_rotation() {
        let previous = StorageCipher::from_single_key("old", [1_u8; 32]).unwrap();
        let envelope = previous.encrypt("oauth:state", "verifier").unwrap();
        let rotated = StorageCipher::new("new".to_string(), HashMap::from([
            ("old".to_string(), [1_u8; 32]),
            ("new".to_string(), [2_u8; 32]),
        ])).unwrap();
        assert!(rotated.needs_rotation(&envelope));
        let plaintext = rotated.decrypt("oauth:state", &envelope).unwrap();
        let refreshed = rotated.encrypt("oauth:state", &plaintext).unwrap();
        assert!(!rotated.needs_rotation(&refreshed));
        assert_eq!(rotated.decrypt("oauth:state", &refreshed).unwrap(), "verifier");
    }
}
