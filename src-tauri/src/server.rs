use std::thread;
use std::time::Duration;
use tiny_http::{Server, Response, Header, Method};
use serde_json::json;
use tauri::Manager;
use tauri::Emitter;
use crate::SessionState;
use crate::db::{
    get_items_internal_extension, 
    unlock_db_extension, 
    save_items_extension, 
    import_items_json_extension
};

pub fn get_config_path(app_handle: &tauri::AppHandle) -> std::path::PathBuf {
    if let Ok(app_dir) = app_handle.path().app_data_dir() {
        if !app_dir.exists() {
            let _ = std::fs::create_dir_all(&app_dir);
        }
        app_dir.join("appearance.json")
    } else {
        std::path::PathBuf::from("appearance.json")
    }
}

fn secure_compare(a: &str, b: &str) -> bool {
    let a_bytes = a.as_bytes();
    let b_bytes = b.as_bytes();
    if a_bytes.len() != b_bytes.len() {
        return false;
    }
    let mut result = 0;
    for i in 0..a_bytes.len() {
        result |= a_bytes[i] ^ b_bytes[i];
    }
    result == 0
}

pub fn start_server(app_handle: tauri::AppHandle) {
    thread::spawn(move || {
        let server = match Server::http("127.0.0.1:28228") {
            Ok(s) => s,
            Err(e) => {
                eprintln!("Failed to start API server: {}", e);
                return;
            }
        };

        for mut request in server.incoming_requests() {
            // Handle CORS preflight request
            if request.method() == &Method::Options {
                let response = Response::empty(204)
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET, POST, OPTIONS"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Headers"[..], &b"Authorization, Content-Type"[..]).unwrap());
                let _ = request.respond(response);
                continue;
            }

            // Verify Origin header to prevent cross-origin scripting / malware probing from web pages
            let headers = request.headers();
            let mut origin_allowed = true;
            for header in headers {
                let field_name = format!("{}", header.field.as_str()).to_lowercase();
                if field_name == "origin" {
                    let val = header.value.as_str();
                    if !val.starts_with("chrome-extension://") 
                        && !val.starts_with("moz-extension://") 
                        && !val.starts_with("tauri://")
                        && !val.starts_with("http://tauri.localhost")
                        && !val.starts_with("https://tauri.localhost")
                    {
                        origin_allowed = false;
                    }
                }
            }

            if !origin_allowed {
                let res = Response::from_string("{\"error\":\"Forbidden Origin\"}")
                    .with_status_code(403)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
                continue;
            }

            // Authenticate request using header
            let mut auth_token = None;
            for header in headers {
                if format!("{}", header.field.as_str()).to_lowercase() == "authorization" {
                    let val = header.value.as_str();
                    if val.starts_with("Bearer ") {
                        auth_token = Some(val[7..].trim().to_string());
                    }
                }
            }

            // Validate token
            let state = app_handle.state::<SessionState>();
            let session = match state.lock() {
                Ok(s) => s,
                Err(_) => {
                    let res = Response::from_string("{\"error\":\"Internal state error\"}")
                        .with_status_code(500)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                    continue;
                }
            };

            let expected_token = session.extension_token.clone();
            let is_unlocked = session.extension_master_key.is_some();
            let pin_enabled = session.pin_enabled;
            let pin_len = session.pin_len;

            // Release session lock immediately to avoid blockages
            drop(session);

            let url = request.url();
            let is_appearance_route = url.starts_with("/appearance") || url.starts_with("/save-appearance");

            if !is_appearance_route && (auth_token.is_none() || expected_token.is_none() || !secure_compare(&auth_token.unwrap(), &expected_token.unwrap())) {
                let res = Response::from_string("{\"error\":\"Unauthorized\"}")
                    .with_status_code(401)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
                continue;
            }
            
            if url.starts_with("/status") {
                let body = json!({
                    "unlocked": is_unlocked,
                    "pin_enabled": pin_enabled,
                    "pin_len": pin_len
                }).to_string();
                let res = Response::from_string(body)
                    .with_status_code(200)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
            }
            else if url.starts_with("/appearance") && request.method() == &Method::Get {
                let path = get_config_path(&app_handle);
                let body = if path.exists() {
                    std::fs::read_to_string(path).unwrap_or_else(|_| "{}".to_string())
                } else {
                    "{}".to_string()
                };
                let res = Response::from_string(body)
                    .with_status_code(200)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store, no-cache, must-revalidate"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Pragma"[..], &b"no-cache"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
            }
            else if url.starts_with("/save-appearance") && request.method() == &Method::Post {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);
                
                let path = get_config_path(&app_handle);
                let success = std::fs::write(path, &body).is_ok();
                
                let res_body = json!({ "success": success }).to_string();
                let res = Response::from_string(res_body)
                    .with_status_code(200)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"no-store, no-cache, must-revalidate"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Pragma"[..], &b"no-cache"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
            }
            else if url.starts_with("/unlock-pin") && request.method() == &Method::Post {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);

                // Parse JSON body to extract "pin"
                let parsed: serde_json::Value = match serde_json::from_str(&body) {
                    Ok(v) => v,
                    Err(_) => {
                        let res = Response::from_string("{\"error\":\"Invalid JSON\"}")
                            .with_status_code(400)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                        continue;
                    }
                };

                let pin = match parsed.get("pin").and_then(|p| p.as_str()) {
                    Some(p) => p.to_string(),
                    None => {
                        let res = Response::from_string("{\"error\":\"Missing pin parameter\"}")
                            .with_status_code(400)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                        continue;
                    }
                };

                // Emit event to the Tauri React frontend to unlock using the PIN
                let _ = app_handle.emit("extension-try-unlock-pin", pin);

                // Wait up to 1.5 seconds for the extension vault to unlock
                let mut success = false;
                for _ in 0..15 {
                    thread::sleep(Duration::from_millis(100));
                    if let Ok(session) = state.lock() {
                        if session.extension_master_key.is_some() {
                            success = true;
                            break;
                        }
                    }
                }

                if success {
                    let body_res = json!({ "unlocked": true }).to_string();
                    let res = Response::from_string(body_res)
                        .with_status_code(200)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                } else {
                    let res = Response::from_string("{\"error\":\"Incorrect PIN or unlock failed\"}")
                        .with_status_code(401)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                }
            }
            else if url.starts_with("/lock-extension") && request.method() == &Method::Post {
                if let Ok(mut session) = state.lock() {
                    if let Some(ref mut key) = session.extension_master_key {
                        for byte in key.iter_mut() {
                            unsafe { std::ptr::write_volatile(byte, 0); }
                        }
                    }
                    session.extension_master_key = None;
                }
                let res = Response::from_string("{\"locked\":true}")
                    .with_status_code(200)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
            }
            else if url.starts_with("/api/invoke") && request.method() == &Method::Post {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);

                let parsed: serde_json::Value = match serde_json::from_str(&body) {
                    Ok(v) => v,
                    Err(_) => {
                        let res = Response::from_string("{\"error\":\"Invalid JSON\"}")
                            .with_status_code(400)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                        continue;
                    }
                };

                let cmd = match parsed.get("cmd").and_then(|c| c.as_str()) {
                    Some(c) => c,
                    None => {
                        let res = Response::from_string("{\"error\":\"Missing cmd parameter\"}")
                            .with_status_code(400)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                        continue;
                    }
                };

                let args = parsed.get("args");

                // Route transparent proxy commands
                if cmd == "check_db_exists" {
                    let result = crate::db::check_db_exists(app_handle.clone());
                    let body_res = json!({ "result": result }).to_string();
                    let res = Response::from_string(body_res)
                        .with_status_code(200)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                }
                else if cmd == "is_unlocked" {
                    let body_res = json!({ "result": is_unlocked }).to_string();
                    let res = Response::from_string(body_res)
                        .with_status_code(200)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                }
                else if cmd == "unlock_db_extension" {
                    let password = args.and_then(|a| a.get("masterPassword")).and_then(|p| p.as_str()).unwrap_or_default().to_string();
                    let state_ref = app_handle.state::<SessionState>();
                    match unlock_db_extension(app_handle.clone(), state_ref, password) {
                        Ok(_) => {
                            let body_res = json!({ "result": true }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(200)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                        Err(e) => {
                            let body_res = json!({ "error": e }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(400)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                    }
                }
                else if cmd == "get_items" {
                    match get_items_internal_extension(&app_handle) {
                        Ok(items) => {
                            let body_res = json!({ "result": items }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(200)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                        Err(e) => {
                            let body_res = json!({ "error": e }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(400)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                    }
                }
                else if cmd == "save_items" {
                    let items_val = args.and_then(|a| a.get("items"));
                    if let Some(v) = items_val {
                        match serde_json::from_value::<Vec<crate::db::PasswordItem>>(v.clone()) {
                            Ok(items_list) => {
                                match save_items_extension(&app_handle, items_list) {
                                    Ok(_) => {
                                        let body_res = json!({ "result": null }).to_string();
                                        let res = Response::from_string(body_res)
                                            .with_status_code(200)
                                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                                        let _ = request.respond(res);
                                    }
                                    Err(e) => {
                                        let body_res = json!({ "error": e }).to_string();
                                        let res = Response::from_string(body_res)
                                            .with_status_code(400)
                                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                                        let _ = request.respond(res);
                                    }
                                }
                            }
                            Err(e) => {
                                eprintln!("Serde deserialization error in save_items: {:?}", e);
                                let body_res = json!({ "error": format!("Deserialization error: {}", e) }).to_string();
                                let res = Response::from_string(body_res)
                                    .with_status_code(400)
                                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                                let _ = request.respond(res);
                            }
                        }
                    } else {
                        let res = Response::from_string("{\"error\":\"Invalid items parameter\"}")
                            .with_status_code(400)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                    }
                }
                else if cmd == "generate_secure_password" {
                    let length = args.and_then(|a| a.get("length")).and_then(|l| l.as_u64()).unwrap_or(16) as usize;
                    let upper = args.and_then(|a| a.get("upper")).and_then(|u| u.as_bool()).unwrap_or(true);
                    let lower = args.and_then(|a| a.get("lower")).and_then(|l| l.as_bool()).unwrap_or(true);
                    let digits = args.and_then(|a| a.get("digits")).and_then(|d| d.as_bool()).unwrap_or(true);
                    let symbols = args.and_then(|a| a.get("symbols")).and_then(|s| s.as_bool()).unwrap_or(true);
                    match crate::db::generate_secure_password(length, upper, lower, digits, symbols) {
                        Ok(p) => {
                            let body_res = json!({ "result": p }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(200)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                        Err(e) => {
                            let body_res = json!({ "error": e }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(400)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                    }
                }
                else if cmd == "import_items_json_extension" {
                    let json_str = args.and_then(|a| a.get("jsonStr")).and_then(|j| j.as_str()).unwrap_or_default().to_string();
                    match import_items_json_extension(app_handle.clone(), json_str) {
                        Ok(count) => {
                            let body_res = json!({ "result": count }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(200)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                        Err(e) => {
                            let body_res = json!({ "error": e }).to_string();
                            let res = Response::from_string(body_res)
                                .with_status_code(400)
                                .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                                .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                            let _ = request.respond(res);
                        }
                    }
                }
                else if cmd == "lock_db_extension" {
                    let state_ref = app_handle.state::<SessionState>();
                    let _ = crate::db::lock_db_extension(state_ref);
                    let body_res = json!({ "result": null }).to_string();
                    let res = Response::from_string(body_res)
                        .with_status_code(200)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                }
                else {
                    let res = Response::from_string("{\"error\":\"Unsupported command\"}")
                        .with_status_code(400)
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                }
            }
            else if url.starts_with("/credentials") {
                // Check if unlocked
                if !is_unlocked {
                    let res = Response::from_string("{\"error\":\"Locked\"}")
                        .with_status_code(423) // Locked status code
                        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                        .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                    let _ = request.respond(res);
                    continue;
                }

                // Parse domain query param
                let mut target_domain = String::new();
                if let Some(idx) = url.find("domain=") {
                    let raw = &url[idx + 7..];
                    if let Some(clean) = raw.split('&').next() {
                        // URL decode simple helper (replace %20, etc.)
                        target_domain = clean.replace("%20", " ")
                            .replace("%2F", "/")
                            .replace("%3A", ":")
                            .replace("%3F", "?")
                            .replace("%3D", "=")
                            .replace("%26", "&");
                    }
                }

                // Retrieve and filter items
                match get_items_internal_extension(&app_handle) {
                    Ok(items) => {
                        let matching: Vec<_> = items.into_iter()
                            .filter(|it| it.deleted_at.is_none() && it.category == "login")
                            .filter(|it| {
                                if target_domain.is_empty() || target_domain == "all" {
                                    true
                                } else if let Some(ref url_str) = it.url {
                                    domain_matches(url_str, &target_domain)
                                } else {
                                    false
                                }
                            })
                            .map(|it| {
                                json!({
                                    "id": it.id,
                                    "title": it.title,
                                    "username": it.username.unwrap_or_default(),
                                    "password": it.password.unwrap_or_default(),
                                    "two_factor_secret": it.two_factor_secret.unwrap_or_default(),
                                    "url": it.url.unwrap_or_default(),
                                })
                            })
                            .collect();

                        let body = json!({ "credentials": matching }).to_string();
                        let res = Response::from_string(body)
                            .with_status_code(200)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                    }
                    Err(e) => {
                        let body = json!({ "error": format!("Failed to read database: {}", e) }).to_string();
                        let res = Response::from_string(body)
                            .with_status_code(500)
                            .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                            .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                        let _ = request.respond(res);
                    }
                }
            } else {
                let res = Response::from_string("{\"error\":\"Not Found\"}")
                    .with_status_code(404)
                    .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap());
                let _ = request.respond(res);
            }
        }
    });
}

const EQUIVALENT_DOMAINS: &[&[&str]] = &[
    &["google.com", "gmail.com", "accounts.google.com", "google.co.uk", "google.es", "google.com.mx"],
    &["microsoft.com", "live.com", "outlook.com", "hotmail.com", "login.live.com", "microsoftonline.com"],
    &["apple.com", "icloud.com", "id.apple.com"],
    &["facebook.com", "fb.com", "instagram.com", "messenger.com"],
    &["yahoo.com", "login.yahoo.com", "my.yahoo.com"],
    &["amazon.com", "amazon.co.uk", "amazon.de", "amazon.es", "amazon.fr", "amazon.it", "amazon.co.jp"],
];

fn clean_domain(domain_or_url: &str) -> String {
    let lower = domain_or_url.to_lowercase();
    let mut clean = lower
        .replace("https://", "")
        .replace("http://", "");
    if let Some(idx) = clean.find('/') {
        clean = clean[..idx].to_string();
    }
    if let Some(idx) = clean.find(':') {
        clean = clean[..idx].to_string();
    }
    if clean.starts_with("www.") {
        clean = clean["www.".len()..].to_string();
    }
    clean
}

fn domain_matches(url: &str, target_domain: &str) -> bool {
    let clean_url = clean_domain(url);
    let clean_target = clean_domain(target_domain);

    if clean_url.is_empty() || clean_target.is_empty() {
        return false;
    }

    // Direct match or subdomain match
    if clean_url == clean_target 
        || clean_url.ends_with(&format!(".{}", clean_target)) 
        || clean_target.ends_with(&format!(".{}", clean_url)) 
    {
        return true;
    }

    // Check equivalence groups
    for group in EQUIVALENT_DOMAINS {
        let has_url = group.iter().any(|d| clean_url == *d || clean_url.ends_with(&format!(".{}", d)));
        let has_target = group.iter().any(|d| clean_target == *d || clean_target.ends_with(&format!(".{}", d)));
        if has_url && has_target {
            return true;
        }
    }

    false
}
