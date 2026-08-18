use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use argon2::{Argon2, Params, Version};
use rand::{RngCore, thread_rng};
#[cfg(target_os = "windows")]
use std::ptr;
#[cfg(target_os = "windows")]
use std::slice;

// Windows Data Protection API (DPAPI) FFI Definitions
#[cfg(target_os = "windows")]
#[allow(non_snake_case)]
#[repr(C)]
struct DATA_BLOB {
    cbData: u32,
    pbData: *mut u8,
}

#[cfg(target_os = "windows")]
#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        pDataIn: *const DATA_BLOB,
        szDataDescr: *const u16,
        pOptionalEntropy: *const DATA_BLOB,
        pvReserved: *mut std::ffi::c_void,
        pPromptStruct: *mut std::ffi::c_void,
        dwFlags: u32,
        pDataOut: *mut DATA_BLOB,
    ) -> i32;

    fn CryptUnprotectData(
        pDataIn: *const DATA_BLOB,
        ppszDataDescr: *mut *mut u16,
        pOptionalEntropy: *const DATA_BLOB,
        pvReserved: *mut std::ffi::c_void,
        pPromptStruct: *mut std::ffi::c_void,
        dwFlags: u32,
        pDataOut: *mut DATA_BLOB,
    ) -> i32;
    
    fn LocalFree(hMem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
}

/// Derives a 32-byte key from a master password and a salt using Argon2id.
/// Upgraded parameters:
/// - Memory: 131,072 KB (128 MB)
/// - Iterations: 3
/// - Parallelism: 1
pub fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    
    let params = Params::new(131072, 3, 1, Some(32))
        .map_err(|e| format!("Argon2 params configuration error: {}", e))?;
    
    let argon2 = Argon2::new(argon2::Algorithm::Argon2id, Version::V0x13, params);
    
    argon2.hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("Argon2 derivation error: {}", e))?;
    
    Ok(key)
}

/// Encrypts plaintext bytes using AES-256-GCM with a 32-byte key.
/// Returns a tuple of (nonce, ciphertext_with_tag)
pub fn encrypt(key: &[u8; 32], plaintext: &[u8]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let mut nonce_bytes = [0u8; 12];
    thread_rng().fill_bytes(&mut nonce_bytes);
    
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("AES key initialization error: {}", e))?;
    
    let nonce = Nonce::from(nonce_bytes);
    
    let ciphertext = cipher.encrypt(&nonce, plaintext)
        .map_err(|e| format!("Encryption error: {}", e))?;
    
    Ok((nonce_bytes.to_vec(), ciphertext))
}

/// Decrypts ciphertext bytes using AES-256-GCM with a 32-byte key and a nonce.
pub fn decrypt(key: &[u8; 32], nonce_bytes: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, String> {
    if nonce_bytes.len() != 12 {
        return Err("Invalid nonce length. Expected 12 bytes.".to_string());
    }
    
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| format!("AES key initialization error: {}", e))?;
    
    let nonce = Nonce::try_from(nonce_bytes).map_err(|e| format!("Invalid nonce: {}", e))?;
    
    let plaintext = cipher.decrypt(&nonce, ciphertext)
        .map_err(|e| format!("Decryption error (possibly incorrect master password): {}", e))?;
    
    Ok(plaintext)
}

/// Encrypts bytes using Windows DPAPI (CryptProtectData).
/// This binds the encrypted output to the current Windows user account and hardware.
#[cfg(target_os = "windows")]
pub fn dpapi_encrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    let data_in = DATA_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut data_out = DATA_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    
    let success = unsafe {
        CryptProtectData(
            &data_in,
            ptr::null(), // no description
            ptr::null(), // no extra entropy
            ptr::null_mut(),
            ptr::null_mut(),
            1, // CRYPTPROTECT_UI_FORBIDDEN to prevent popping up any UI dialogs
            &mut data_out,
        )
    };
    
    if success == 0 {
        return Err("Windows DPAPI encryption failed".to_string());
    }
    
    let result = unsafe {
        slice::from_raw_parts(data_out.pbData, data_out.cbData as usize).to_vec()
    };
    
    unsafe {
        LocalFree(data_out.pbData as *mut std::ffi::c_void);
    }
    
    Ok(result)
}

#[cfg(not(target_os = "windows"))]
pub fn dpapi_encrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    Ok(data.to_vec())
}

/// Decrypts bytes using Windows DPAPI (CryptUnprotectData).
/// This will fail if the file is moved to another computer or accessed by a different Windows user account.
#[cfg(target_os = "windows")]
pub fn dpapi_decrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    let data_in = DATA_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut data_out = DATA_BLOB {
        cbData: 0,
        pbData: ptr::null_mut(),
    };
    
    let success = unsafe {
        CryptUnprotectData(
            &data_in,
            ptr::null_mut(),
            ptr::null(),
            ptr::null_mut(),
            ptr::null_mut(),
            1, // CRYPTPROTECT_UI_FORBIDDEN
            &mut data_out,
        )
    };
    
    if success == 0 {
        return Err("Windows DPAPI decryption failed. Are you on the same machine and Windows user account?".to_string());
    }
    
    let result = unsafe {
        slice::from_raw_parts(data_out.pbData, data_out.cbData as usize).to_vec()
    };
    
    unsafe {
        LocalFree(data_out.pbData as *mut std::ffi::c_void);
    }
    
    Ok(result)
}

#[cfg(not(target_os = "windows"))]
pub fn dpapi_decrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    Ok(data.to_vec())
}
