use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::Manager;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use rand::{RngCore, thread_rng, Rng};

use crate::SessionState;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PasswordHistoryEntry {
    pub password: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct BackupCodeEntry {
    pub code: String,
    pub used: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct PasswordItem {
    pub id: String,
    pub title: String,
    pub category: String, // "login", "card", "note", "passkey", "api"
    pub username: Option<String>,
    pub password: Option<String>,
    pub url: Option<String>,
    pub notes: Option<String>,
    pub two_factor_secret: Option<String>,
    pub custom_icon: Option<String>,
    pub vault_id: Option<String>,
    pub deleted_at: Option<String>,
    pub passkey_credential_id: Option<String>,
    pub passkey_private_key: Option<String>,
    pub passkey_user_handle: Option<String>,
    pub passkey_relying_party: Option<String>,
    pub password_history: Option<Vec<PasswordHistoryEntry>>,
    pub backup_codes: Option<Vec<BackupCodeEntry>>,
    pub is_subscription: Option<bool>,
    pub subscription_cost: Option<f64>,
    pub subscription_cycle: Option<String>, // "monthly", "yearly"
    pub subscription_renewal_date: Option<String>,
    pub is_alias_email: Option<bool>,
    pub alias_id: Option<String>,
    pub alias_provider: Option<String>,
    pub alias_status: Option<String>,
    pub is_pinned: Option<bool>,
    pub is_favorite: Option<bool>,
    pub custom_order: Option<i32>,
    pub is_honeytoken: Option<bool>,
    pub tags: Option<Vec<String>>,
    pub crypto_network: Option<String>,
    pub crypto_seed_phrase: Option<String>,
    pub crypto_private_key: Option<String>,
    pub crypto_public_address: Option<String>,
    pub crypto_derivation_path: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Debug)]
pub struct EncryptedDatabase {
    // Master Password wrapping
    pub salt: String,                 // Base64 encoded salt for Master Password
    pub nonce: String,                // Base64 encoded nonce for encrypting vault_key
    pub encrypted_vault_key: String,   // Base64 encoded encrypted vault_key (AES-GCM-256)
    
    // Emergency Recovery Key wrapping
    pub recovery_salt: String,        // Base64 encoded salt for Recovery Key
    pub recovery_nonce: String,       // Base64 encoded nonce for encrypting vault_key
    pub encrypted_vault_key_recovery: String, // Base64 encoded encrypted vault_key (AES-GCM-256)
    
    // Items database encrypted with the vault_key
    pub db_nonce: String,             // Base64 encoded nonce for items encryption
    pub ciphertext: String,           // Base64 encoded items ciphertext (AES-GCM-256)
}

/// Retrieves the database file path under the user's AppData/Roaming folder.
fn get_db_path(app_handle: &tauri::AppHandle) -> Result<PathBuf, String> {
    let app_dir = app_handle.path().app_data_dir()
        .map_err(|e| format!("Failed to get app data directory: {}", e))?;
    
    if !app_dir.exists() {
        std::fs::create_dir_all(&app_dir)
            .map_err(|e| format!("Failed to create app data directory: {}", e))?;
    }
    
    Ok(app_dir.join("passwords.db"))
}

/// Generates a readable, high-entropy emergency recovery key (e.g. UMBRA-A1B2-C3D4-E5F6-G7H8)
fn generate_recovery_key() -> String {
    let mut rng = thread_rng();
    let charset = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // Easily readable characters (no 0, O, 1, I)
    let mut parts = Vec::new();
    for _ in 0..4 {
        let part: String = (0..4)
            .map(|_| {
                let idx = rng.gen_range(0..charset.len());
                charset.chars().nth(idx).unwrap()
            })
            .collect();
        parts.push(part);
    }
    format!("UMBRA-{}", parts.join("-"))
}

/// Command to check if the encrypted database file exists.
#[tauri::command]
pub fn check_db_exists(app_handle: tauri::AppHandle) -> bool {
    match get_db_path(&app_handle) {
        Ok(path) => path.exists(),
        Err(_) => false,
    }
}

/// Command to initialize the database with a master password.
/// Generates and returns a secure Emergency Recovery Key.
#[tauri::command]
pub fn create_db(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    master_password: String,
) -> Result<String, String> {
    if master_password.trim().is_empty() {
        return Err("Master password cannot be empty.".to_string());
    }

    let mut rng = thread_rng();

    // 1. Generate the master symmetric Vault Key (32 bytes)
    let mut vault_key = [0u8; 32];
    rng.fill_bytes(&mut vault_key);

    // 2. Generate salts
    let mut salt = [0u8; 16];
    rng.fill_bytes(&mut salt);
    
    let mut recovery_salt = [0u8; 16];
    rng.fill_bytes(&mut recovery_salt);

    // 3. Generate Emergency Recovery Key
    let recovery_key = generate_recovery_key();

    // 4. Derive keys from password and recovery key
    let mut master_pass_key = crate::crypto::derive_key(&master_password, &salt)?;
    let mut recovery_pass_key = crate::crypto::derive_key(&recovery_key, &recovery_salt)?;

    // 5. Encrypt the Vault Key with the Master Password key
    let (nonce, encrypted_vault_key) = crate::crypto::encrypt(&master_pass_key, &vault_key)?;
    
    // 6. Encrypt the Vault Key with the Recovery Key key
    let (recovery_nonce, encrypted_vault_key_recovery) = crate::crypto::encrypt(&recovery_pass_key, &vault_key)?;

    // 7. Encrypt an empty list of password items `[]` with the Vault Key
    let plaintext = b"[]";
    let (db_nonce, ciphertext) = crate::crypto::encrypt(&vault_key, plaintext)?;

    // Assemble the encrypted database model
    let db_payload = EncryptedDatabase {
        salt: BASE64.encode(salt),
        nonce: BASE64.encode(nonce),
        encrypted_vault_key: BASE64.encode(encrypted_vault_key),
        
        recovery_salt: BASE64.encode(recovery_salt),
        recovery_nonce: BASE64.encode(recovery_nonce),
        encrypted_vault_key_recovery: BASE64.encode(encrypted_vault_key_recovery),
        
        db_nonce: BASE64.encode(db_nonce),
        ciphertext: BASE64.encode(ciphertext),
    };

    // Serialize
    let path = get_db_path(&app_handle)?;
    let file_content = serde_json::to_string(&db_payload)
        .map_err(|e| format!("Serialization error: {}", e))?;
    
    // Encrypt JSON with Windows DPAPI to bind it to this machine/user account
    let dpapi_encrypted = crate::crypto::dpapi_encrypt(file_content.as_bytes())?;
    
    std::fs::write(&path, dpapi_encrypted)
        .map_err(|e| format!("Failed to write database file: {}", e))?;

    // Store vault key in active session state
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.master_key = Some(vault_key);

    // Zero out sensitive stack keys
    for byte in master_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }
    for byte in recovery_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(recovery_key)
}

/// Command to decrypt and unlock the database with the master password.
#[tauri::command]
pub fn unlock_db(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    master_password: String,
) -> Result<Vec<PasswordItem>, String> {
    let path = get_db_path(&app_handle)?;
    if !path.exists() {
        return Err("Database file does not exist. Please setup a master password first.".to_string());
    }

    // Read the encrypted file bytes
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database file: {}", e))?;
    
    // Decrypt the bytes with Windows DPAPI
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database file is corrupted: {}", e))?;

    // Decode Base64 payloads
    let salt = BASE64.decode(db_payload.salt).map_err(|e| format!("Failed to decode salt: {}", e))?;
    let nonce = BASE64.decode(db_payload.nonce).map_err(|e| format!("Failed to decode nonce: {}", e))?;
    let enc_vault_key = BASE64.decode(db_payload.encrypted_vault_key).map_err(|e| format!("Failed to decode vault key: {}", e))?;
    
    let db_nonce = BASE64.decode(db_payload.db_nonce).map_err(|e| format!("Failed to decode db nonce: {}", e))?;
    let ciphertext = BASE64.decode(db_payload.ciphertext).map_err(|e| format!("Failed to decode ciphertext: {}", e))?;

    // Derive the master password key
    let mut master_pass_key = crate::crypto::derive_key(&master_password, &salt)?;
    
    // Decrypt the Vault Key
    let decrypted_vault_key_bytes = crate::crypto::decrypt(&master_pass_key, &nonce, &enc_vault_key)?;
    if decrypted_vault_key_bytes.len() != 32 {
        return Err("Invalid decrypted vault key length.".to_string());
    }
    
    let mut vault_key = [0u8; 32];
    vault_key.copy_from_slice(&decrypted_vault_key_bytes);

    // Decrypt the items database using the Vault Key
    let decrypted_items_bytes = crate::crypto::decrypt(&vault_key, &db_nonce, &ciphertext)?;
    let items: Vec<PasswordItem> = serde_json::from_slice(&decrypted_items_bytes)
        .map_err(|e| format!("Database parsing error: {}", e))?;

    // Save vault key in session state
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.master_key = Some(vault_key);

    // Zero out stack keys
    for byte in master_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(items)
}

/// Command to decrypt and verify the vault key for the extension, saving it separately in session state.
#[tauri::command]
pub fn unlock_db_extension(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    master_password: String,
) -> Result<(), String> {
    let path = get_db_path(&app_handle)?;
    if !path.exists() {
        return Err("Database file does not exist. Please setup a master password first.".to_string());
    }

    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database file: {}", e))?;
    
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database file is corrupted: {}", e))?;

    let salt = BASE64.decode(db_payload.salt).map_err(|e| format!("Failed to decode salt: {}", e))?;
    let nonce = BASE64.decode(db_payload.nonce).map_err(|e| format!("Failed to decode nonce: {}", e))?;
    let enc_vault_key = BASE64.decode(db_payload.encrypted_vault_key).map_err(|e| format!("Failed to decode vault key: {}", e))?;

    let mut master_pass_key = crate::crypto::derive_key(&master_password, &salt)?;
    let decrypted_vault_key_bytes = crate::crypto::decrypt(&master_pass_key, &nonce, &enc_vault_key)?;
    
    if decrypted_vault_key_bytes.len() != 32 {
        return Err("Invalid decrypted vault key length.".to_string());
    }
    
    let mut vault_key = [0u8; 32];
    vault_key.copy_from_slice(&decrypted_vault_key_bytes);

    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.extension_master_key = Some(vault_key);

    for byte in master_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(())
}


/// Command to decrypt and unlock the database using the Emergency Recovery Key.
#[tauri::command]
pub fn recover_db(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    recovery_key: String,
) -> Result<Vec<PasswordItem>, String> {
    let path = get_db_path(&app_handle)?;
    if !path.exists() {
        return Err("Database file does not exist.".to_string());
    }

    // Read file bytes
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database file: {}", e))?;
    
    // Decrypt DPAPI
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;

    // Decode Base64 payloads
    let recovery_salt = BASE64.decode(db_payload.recovery_salt).map_err(|e| format!("Failed to decode recovery salt: {}", e))?;
    let recovery_nonce = BASE64.decode(db_payload.recovery_nonce).map_err(|e| format!("Failed to decode recovery nonce: {}", e))?;
    let enc_vault_key_rec = BASE64.decode(db_payload.encrypted_vault_key_recovery).map_err(|e| format!("Failed to decode recovery vault key: {}", e))?;
    
    let db_nonce = BASE64.decode(db_payload.db_nonce).map_err(|e| format!("Failed to decode db nonce: {}", e))?;
    let ciphertext = BASE64.decode(db_payload.ciphertext).map_err(|e| format!("Failed to decode ciphertext: {}", e))?;

    // Clean formatting from user input (upper case, spaces)
    let formatted_key = recovery_key.trim().to_uppercase().replace(" ", "");

    // Derive key from Recovery Key
    let mut recovery_pass_key = crate::crypto::derive_key(&formatted_key, &recovery_salt)?;

    // Decrypt the Vault Key
    let decrypted_vault_key_bytes = crate::crypto::decrypt(&recovery_pass_key, &recovery_nonce, &enc_vault_key_rec)?;
    if decrypted_vault_key_bytes.len() != 32 {
        return Err("Invalid decrypted vault key length.".to_string());
    }
    
    let mut vault_key = [0u8; 32];
    vault_key.copy_from_slice(&decrypted_vault_key_bytes);

    // Decrypt items database
    let decrypted_items_bytes = crate::crypto::decrypt(&vault_key, &db_nonce, &ciphertext)?;
    let items: Vec<PasswordItem> = serde_json::from_slice(&decrypted_items_bytes)
        .map_err(|e| format!("Database parsing error: {}", e))?;

    // Save vault key in session state
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.master_key = Some(vault_key);

    // Zero out stack key
    for byte in recovery_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(items)
}

/// Reset the Master Password and generate a new Recovery Key after a successful recovery.
/// Returns the new Recovery Key.
#[tauri::command]
pub fn reset_master_password_with_key(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    new_password: String,
) -> Result<String, String> {
    if new_password.trim().is_empty() {
        return Err("New password cannot be empty.".to_string());
    }

    // Retrieve vault key from active session
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.master_key {
            Some(k) => *k,
            None => return Err("Bóveda bloqueada. Desbloquea para restablecer contraseña.".to_string()),
        }
    };

    let path = get_db_path(&app_handle)?;
    if !path.exists() {
        return Err("Database file not found.".to_string());
    }

    // Read current payload bytes
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database: {}", e))?;
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;

    let mut rng = thread_rng();

    // Generate new salts
    let mut new_salt = [0u8; 16];
    rng.fill_bytes(&mut new_salt);

    let mut new_recovery_salt = [0u8; 16];
    rng.fill_bytes(&mut new_recovery_salt);

    // Generate new Recovery Key
    let new_recovery_key = generate_recovery_key();

    // Derive new keys
    let mut new_master_key = crate::crypto::derive_key(&new_password, &new_salt)?;
    let mut new_recovery_pass_key = crate::crypto::derive_key(&new_recovery_key, &new_recovery_salt)?;

    // Re-encrypt the Vault Key under both new keys
    let (new_nonce, encrypted_vault_key) = crate::crypto::encrypt(&new_master_key, &vault_key)?;
    let (new_rec_nonce, encrypted_vault_key_recovery) = crate::crypto::encrypt(&new_recovery_pass_key, &vault_key)?;

    // Assemble new database payload preserving the existing items ciphertext
    let new_payload = EncryptedDatabase {
        salt: BASE64.encode(new_salt),
        nonce: BASE64.encode(new_nonce),
        encrypted_vault_key: BASE64.encode(encrypted_vault_key),
        
        recovery_salt: BASE64.encode(new_recovery_salt),
        recovery_nonce: BASE64.encode(new_rec_nonce),
        encrypted_vault_key_recovery: BASE64.encode(encrypted_vault_key_recovery),
        
        db_nonce: db_payload.db_nonce,
        ciphertext: db_payload.ciphertext,
    };

    let new_file_content = serde_json::to_string(&new_payload)
        .map_err(|e| format!("Serialization error: {}", e))?;
    
    // Encrypt JSON with Windows DPAPI
    let dpapi_encrypted = crate::crypto::dpapi_encrypt(new_file_content.as_bytes())?;
    
    std::fs::write(&path, dpapi_encrypted)
        .map_err(|e| format!("Failed to write database: {}", e))?;

    // Zero out stack keys
    for byte in new_master_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }
    for byte in new_recovery_pass_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(new_recovery_key)
}

/// Internal helper to retrieve decrypted items if already unlocked.
pub fn get_items_internal(app_handle: &tauri::AppHandle) -> Result<Vec<PasswordItem>, String> {
    let state = app_handle.state::<SessionState>();
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.master_key {
            Some(k) => *k,
            None => return Err("Application is locked. Unlock to view items.".to_string()),
        }
    };

    let path = get_db_path(app_handle)?;
    if !path.exists() {
        return Err("Database file not found.".to_string());
    }

    // Read bytes
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database: {}", e))?;
    
    // Decrypt with Windows DPAPI
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;
    
    let db_nonce = BASE64.decode(db_payload.db_nonce).map_err(|e| format!("Failed to decode db nonce: {}", e))?;
    let ciphertext = BASE64.decode(db_payload.ciphertext).map_err(|e| format!("Failed to decode ciphertext: {}", e))?;

    let decrypted = crate::crypto::decrypt(&vault_key, &db_nonce, &ciphertext)?;
    let items: Vec<PasswordItem> = serde_json::from_slice(&decrypted)
        .map_err(|e| format!("Database parsing error: {}", e))?;

    Ok(items)
}

/// Internal helper to retrieve decrypted items for the browser extension using extension_master_key.
pub fn get_items_internal_extension(app_handle: &tauri::AppHandle) -> Result<Vec<PasswordItem>, String> {
    let state = app_handle.state::<SessionState>();
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.extension_master_key {
            Some(k) => *k,
            None => return Err("Extension is locked. Unlock to view items.".to_string()),
        }
    };

    let path = get_db_path(app_handle)?;
    if !path.exists() {
        return Err("Database file not found.".to_string());
    }

    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database: {}", e))?;
    
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;
    
    let db_nonce = BASE64.decode(db_payload.db_nonce).map_err(|e| format!("Failed to decode db nonce: {}", e))?;
    let ciphertext = BASE64.decode(db_payload.ciphertext).map_err(|e| format!("Failed to decode ciphertext: {}", e))?;

    let decrypted = crate::crypto::decrypt(&vault_key, &db_nonce, &ciphertext)?;
    let items: Vec<PasswordItem> = serde_json::from_slice(&decrypted)
        .map_err(|e| format!("Database parsing error: {}", e))?;

    Ok(items)
}


/// Command to retrieve decrypted items if already unlocked.
#[tauri::command]
pub fn get_items(
    app_handle: tauri::AppHandle,
) -> Result<Vec<PasswordItem>, String> {
    get_items_internal(&app_handle)
}

#[tauri::command]
pub fn lock_db(state: tauri::State<'_, SessionState>) -> Result<(), String> {
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    if let Some(ref mut key) = session.master_key {
        for byte in key.iter_mut() {
            unsafe { std::ptr::write_volatile(byte, 0); }
        }
    }
    session.master_key = None;
    Ok(())
}

/// Command to lock the extension and wipe the extension master key from memory.
#[tauri::command]
pub fn lock_db_extension(state: tauri::State<'_, SessionState>) -> Result<(), String> {
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    if let Some(ref mut key) = session.extension_master_key {
        for byte in key.iter_mut() {
            unsafe { std::ptr::write_volatile(byte, 0); }
        }
    }
    session.extension_master_key = None;
    Ok(())
}

/// Creates a backup of the current database file, rotating to keep the last 5.
fn create_auto_backup(db_path: &std::path::Path) -> Result<(), String> {
    if !db_path.exists() {
        return Ok(());
    }
    let parent = db_path.parent().ok_or_else(|| "Failed to get parent directory".to_string())?;
    let backup_dir = parent.join("backups");
    std::fs::create_dir_all(&backup_dir)
        .map_err(|e| format!("Failed to create backups directory: {}", e))?;
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let backup_path = backup_dir.join(format!("passwords_backup_{}.db", timestamp));
    std::fs::copy(db_path, &backup_path)
        .map_err(|e| format!("Failed to copy backup file: {}", e))?;
    if let Ok(entries) = std::fs::read_dir(&backup_dir) {
        let mut backups: Vec<(std::time::SystemTime, std::path::PathBuf)> = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with("passwords_backup_") && name.ends_with(".db") {
                        if let Ok(metadata) = entry.metadata() {
                            if let Ok(modified) = metadata.modified() {
                                backups.push((modified, path));
                            }
                        }
                    }
                }
            }
        }
        backups.sort_by_key(|b| b.0);
        if backups.len() > 5 {
            let to_delete = backups.len() - 5;
            for i in 0..to_delete {
                let _ = std::fs::remove_file(&backups[i].1);
            }
        }
    }
    Ok(())
}

/// Command to encrypt and save password items.
#[tauri::command]
pub fn save_items(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    items: Vec<PasswordItem>,
) -> Result<(), String> {
    // Retrieve vault key from state
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.master_key {
            Some(k) => *k,
            None => return Err("Application is locked. Unlock to save changes.".to_string()),
        }
    };

    let path = get_db_path(&app_handle)?;
    if !path.exists() {
        return Err("Database file not found.".to_string());
    }

    // Read the current file bytes and decrypt with DPAPI to preserve the existing salt/metadata
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database: {}", e))?;
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;
    
    // Serialize items and encrypt with the Vault Key
    let plaintext = serde_json::to_vec(&items)
        .map_err(|e| format!("Failed to serialize items: {}", e))?;
    
    let (db_nonce, ciphertext) = crate::crypto::encrypt(&vault_key, &plaintext)?;

    // Assemble and write, keeping everything else the same (salts and wrapped vault keys)
    let new_payload = EncryptedDatabase {
        salt: db_payload.salt,
        nonce: db_payload.nonce,
        encrypted_vault_key: db_payload.encrypted_vault_key,
        
        recovery_salt: db_payload.recovery_salt,
        recovery_nonce: db_payload.recovery_nonce,
        encrypted_vault_key_recovery: db_payload.encrypted_vault_key_recovery,
        
        db_nonce: BASE64.encode(db_nonce),
        ciphertext: BASE64.encode(ciphertext),
    };

    let new_file_content = serde_json::to_string(&new_payload)
        .map_err(|e| format!("Serialization error: {}", e))?;
    
    // Encrypt JSON with Windows DPAPI to bind it to this machine/user
    let dpapi_encrypted = crate::crypto::dpapi_encrypt(new_file_content.as_bytes())?;
    
    // Create backup of current file before overwriting
    let _ = create_auto_backup(&path);

    std::fs::write(&path, dpapi_encrypted)
        .map_err(|e| format!("Failed to write database: {}", e))?;

    Ok(())
}

/// Command to check if the session is currently unlocked.
#[tauri::command]
pub fn is_unlocked(state: tauri::State<'_, SessionState>) -> bool {
    if let Ok(session) = state.lock() {
        session.master_key.is_some()
    } else {
        false
    }
}

/// Command to change the master password.
#[tauri::command]
pub fn change_master_password(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    old_password: String,
    new_password: String,
) -> Result<(), String> {
    if new_password.trim().is_empty() {
        return Err("New master password cannot be empty.".to_string());
    }

    // 1. Read file bytes and decrypt
    let path = get_db_path(&app_handle)?;
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database file: {}", e))?;
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;

    // 2. Decode current values
    let salt = BASE64.decode(&db_payload.salt).map_err(|e| format!("Failed to decode salt: {}", e))?;
    let nonce = BASE64.decode(&db_payload.nonce).map_err(|e| format!("Failed to decode nonce: {}", e))?;
    let enc_vault_key = BASE64.decode(&db_payload.encrypted_vault_key).map_err(|e| format!("Failed to decode vault key: {}", e))?;

    // 3. Derive old key and verify password
    let mut old_master_key = crate::crypto::derive_key(&old_password, &salt)?;
    let decrypted_vault_key_bytes = crate::crypto::decrypt(&old_master_key, &nonce, &enc_vault_key)?;
    if decrypted_vault_key_bytes.len() != 32 {
        return Err("Contraseña anterior incorrecta.".to_string());
    }
    let mut vault_key = [0u8; 32];
    vault_key.copy_from_slice(&decrypted_vault_key_bytes);

    // 4. Generate new salt and encrypt Vault Key with the new Master Password
    let mut rng = thread_rng();
    let mut new_salt = [0u8; 16];
    rng.fill_bytes(&mut new_salt);

    let mut new_master_key = crate::crypto::derive_key(&new_password, &new_salt)?;
    let (new_nonce, new_enc_vault_key) = crate::crypto::encrypt(&new_master_key, &vault_key)?;

    // 5. Assemble database payload, keeping recovery key parameters and items ciphertext unchanged!
    let new_payload = EncryptedDatabase {
        salt: BASE64.encode(new_salt),
        nonce: BASE64.encode(new_nonce),
        encrypted_vault_key: BASE64.encode(new_enc_vault_key),
        
        recovery_salt: db_payload.recovery_salt,
        recovery_nonce: db_payload.recovery_nonce,
        encrypted_vault_key_recovery: db_payload.encrypted_vault_key_recovery,
        
        db_nonce: db_payload.db_nonce,
        ciphertext: db_payload.ciphertext,
    };

    let file_content = serde_json::to_string(&new_payload)
        .map_err(|e| format!("Serialization error: {}", e))?;
    
    // Encrypt with Windows DPAPI
    let dpapi_encrypted = crate::crypto::dpapi_encrypt(file_content.as_bytes())?;
    
    // Create backup of current file before overwriting
    let _ = create_auto_backup(&path);

    std::fs::write(&path, dpapi_encrypted)
        .map_err(|e| format!("Failed to write database file: {}", e))?;

    // Update session state with the vault key
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.master_key = Some(vault_key);

    // Zero out stack keys
    for byte in old_master_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }
    for byte in new_master_key.iter_mut() {
        unsafe { std::ptr::write_volatile(byte, 0); }
    }

    Ok(())
}

/// Command to generate a secure random password with customized criteria.
#[tauri::command]
pub fn generate_secure_password(
    length: usize,
    upper: bool,
    lower: bool,
    digits: bool,
    symbols: bool,
) -> Result<String, String> {
    let mut charset = String::new();
    if upper {
        charset.push_str("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    }
    if lower {
        charset.push_str("abcdefghijklmnopqrstuvwxyz");
    }
    if digits {
        charset.push_str("0123456789");
    }
    if symbols {
        charset.push_str("!@#$%^&*()_+-=[]{}|;:,.<>?");
    }

    if charset.is_empty() {
        return Err("At least one character set must be selected.".to_string());
    }

    let mut rng = thread_rng();
    let password: String = (0..length)
        .map(|_| {
            let idx = rng.gen_range(0..charset.len());
            charset.chars().nth(idx).unwrap()
        })
        .collect();

    Ok(password)
}

/// Command to import items from a decrypted JSON string and save them.
#[tauri::command]
pub fn import_items_json(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
    json_string: String,
    overwrite: bool,
) -> Result<Vec<PasswordItem>, String> {
    let imported_items: Vec<PasswordItem> = serde_json::from_str(&json_string)
        .map_err(|e| format!("Invalid JSON backup format: {}", e))?;

    // Retrieve current items
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.master_key {
            Some(k) => *k,
            None => return Err("Application is locked. Unlock to import data.".to_string()),
        }
    };

    let path = get_db_path(&app_handle)?;
    let mut current_items = if overwrite {
        Vec::new()
    } else {
        // Read current and decrypt with DPAPI
        let file_bytes = std::fs::read(&path)
            .map_err(|e| format!("Failed to read database: {}", e))?;
        let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
        let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
            .map_err(|e| format!("Database is corrupted: {}", e))?;
        
        let db_nonce = BASE64.decode(db_payload.db_nonce).map_err(|e| format!("Failed to decode db nonce: {}", e))?;
        let ciphertext = BASE64.decode(db_payload.ciphertext).map_err(|e| format!("Failed to decode ciphertext: {}", e))?;
        
        let decrypted = crate::crypto::decrypt(&vault_key, &db_nonce, &ciphertext)?;
        serde_json::from_slice::<Vec<PasswordItem>>(&decrypted)
            .map_err(|e| format!("Database parsing error: {}", e))?
    };

    if overwrite {
        current_items = imported_items;
    } else {
        // Append items, replacing ones with matching IDs or adding new ones
        for item in imported_items {
            if let Some(pos) = current_items.iter().position(|x| x.id == item.id) {
                current_items[pos] = item;
            } else {
                current_items.push(item);
            }
        }
    }

    // Save updated list
    save_items(app_handle, state, current_items.clone())?;

    Ok(current_items)
}

/// Command to delete the database file from disk (Factory Reset).
#[tauri::command]
pub fn delete_db(
    app_handle: tauri::AppHandle,
    state: tauri::State<'_, SessionState>,
) -> Result<(), String> {
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.master_key = None;

    let path = get_db_path(&app_handle)?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Failed to delete database file: {}", e))?;
    }
    Ok(())
}

/// Command to enable/disable Anti-Screen-Capture & Anti-Overlay protection (Windows SetWindowDisplayAffinity)
#[tauri::command]
pub fn set_screen_capture_protection(
    app_handle: tauri::AppHandle,
    enable: bool,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        if let Some(window) = app_handle.get_webview_window("main") {
            if let Ok(hwnd) = window.hwnd() {
                unsafe {
                    extern "system" {
                        fn LoadLibraryA(lpLibFileName: *const u8) -> *mut std::ffi::c_void;
                        fn GetProcAddress(hModule: *mut std::ffi::c_void, lpProcName: *const u8) -> *mut std::ffi::c_void;
                    }

                    let module = LoadLibraryA(b"user32.dll\0".as_ptr());
                    if !module.is_null() {
                        let proc = GetProcAddress(module, b"SetWindowDisplayAffinity\0".as_ptr());
                        if !proc.is_null() {
                            type SetWindowDisplayAffinityFunc = unsafe extern "system" fn(*mut std::ffi::c_void, u32) -> i32;
                            let func: SetWindowDisplayAffinityFunc = std::mem::transmute(proc);
                            let affinity: u32 = if enable { 0x00000011 } else { 0 };
                            func(hwnd.0 as *mut std::ffi::c_void, affinity);
                        }
                    }
                }
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app_handle, enable);
    }
    Ok(())
}

/// Helper for browser extension to encrypt and write password items using extension_master_key.
pub fn save_items_extension(
    app_handle: &tauri::AppHandle,
    items: Vec<PasswordItem>,
) -> Result<(), String> {
    let state = app_handle.state::<SessionState>();
    let vault_key = {
        let session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
        match &session.extension_master_key {
            Some(k) => *k,
            None => return Err("Extension is locked. Unlock to save changes.".to_string()),
        }
    };

    let path = get_db_path(app_handle)?;
    if !path.exists() {
        return Err("Database file not found.".to_string());
    }

    // Read current file bytes and decrypt with DPAPI to preserve existing salt/metadata
    let file_bytes = std::fs::read(&path)
        .map_err(|e| format!("Failed to read database: {}", e))?;
    let decrypted_json_bytes = crate::crypto::dpapi_decrypt(&file_bytes)?;
    let db_payload: EncryptedDatabase = serde_json::from_slice(&decrypted_json_bytes)
        .map_err(|e| format!("Database is corrupted: {}", e))?;
    
    // Serialize and encrypt with Vault Key
    let plaintext = serde_json::to_vec(&items)
        .map_err(|e| format!("Failed to serialize items: {}", e))?;
    
    let (db_nonce, ciphertext) = crate::crypto::encrypt(&vault_key, &plaintext)?;

    let new_payload = EncryptedDatabase {
        salt: db_payload.salt,
        nonce: db_payload.nonce,
        encrypted_vault_key: db_payload.encrypted_vault_key,
        
        recovery_salt: db_payload.recovery_salt,
        recovery_nonce: db_payload.recovery_nonce,
        encrypted_vault_key_recovery: db_payload.encrypted_vault_key_recovery,
        
        db_nonce: BASE64.encode(db_nonce),
        ciphertext: BASE64.encode(ciphertext),
    };

    let new_file_content = serde_json::to_string(&new_payload)
        .map_err(|e| format!("Serialization error: {}", e))?;
    
    let dpapi_encrypted = crate::crypto::dpapi_encrypt(new_file_content.as_bytes())?;
    let _ = create_auto_backup(&path);
    std::fs::write(&path, &dpapi_encrypted)
        .map_err(|e| format!("Failed to write database file: {}", e))?;

    Ok(())
}

/// Helper for browser extension to import JSON items using extension_master_key.
#[tauri::command]
pub fn import_items_json_extension(
    app_handle: tauri::AppHandle,
    json_str: String,
) -> Result<usize, String> {
    let parsed: Vec<PasswordItem> = serde_json::from_str(&json_str)
        .map_err(|e| format!("Formato JSON no válido: {}", e))?;
    
    let count = parsed.len();
    save_items_extension(&app_handle, parsed)?;
    Ok(count)
}

