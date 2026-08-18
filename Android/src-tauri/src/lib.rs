mod crypto;
mod db;
mod server;

use std::sync::Mutex;
use tauri::{Emitter, Manager, WindowEvent};

#[cfg(desktop)]
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

pub struct AppSession {
    pub master_key: Option<[u8; 32]>,
    pub extension_token: Option<String>,
    pub pin_enabled: bool,
    pub pin_len: usize,
    pub extension_master_key: Option<[u8; 32]>,
}

pub type SessionState = Mutex<AppSession>;

#[tauri::command]
fn update_tray_menu(app: tauri::AppHandle, lang: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        let (show_text, lock_text, quit_text, tooltip_text) = match lang.as_str() {
            "en" => ("Open Umbra Pass", "Lock Vault", "Quit", "Umbra Pass — Password Manager"),
            "ja" => ("Umbra Pass を開く", "保管庫をロック", "終了", "Umbra Pass — パスワードマネージャー"),
            "zh" => ("打开 Umbra Pass", "锁定保管库", "退出", "Umbra Pass — 密码管理器"),
            _ => ("Abrir Umbra Pass", "Bloquear Bóveda", "Salir", "Umbra Pass — Gestor de Contraseñas"),
        };

        if let Some(tray) = app.tray_by_id("main") {
            let _ = tray.set_tooltip(Some(tooltip_text));
            
            let show_item = MenuItem::with_id(&app, "show", show_text, true, None::<&str>).map_err(|e| e.to_string())?;
            let lock_item = MenuItem::with_id(&app, "lock", lock_text, true, None::<&str>).map_err(|e| e.to_string())?;
            let quit_item = MenuItem::with_id(&app, "quit", quit_text, true, None::<&str>).map_err(|e| e.to_string())?;

            let menu = Menu::with_items(&app, &[&show_item, &lock_item, &quit_item]).map_err(|e| e.to_string())?;
            let _ = tray.set_menu(Some(menu));
        }
    }
    let _ = (app, lang);
    Ok(())
}

#[tauri::command]
fn set_extension_token(state: tauri::State<'_, SessionState>, token: String) -> Result<(), String> {
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.extension_token = Some(token);
    Ok(())
}

#[tauri::command]
fn set_extension_pin_status(state: tauri::State<'_, SessionState>, enabled: bool, pin_len: usize) -> Result<(), String> {
    let mut session = state.lock().map_err(|_| "Failed to lock session state".to_string())?;
    session.pin_enabled = enabled;
    session.pin_len = pin_len;
    Ok(())
}

#[tauri::command]
fn save_appearance(app: tauri::AppHandle, data: String) -> Result<(), String> {
    let path = server::get_config_path(&app);
    std::fs::write(path, data).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn load_appearance(app: tauri::AppHandle) -> Result<String, String> {
    let path = server::get_config_path(&app);
    if path.exists() {
        std::fs::read_to_string(path).map_err(|e| e.to_string())
    } else {
        Ok("{}".to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_biometric::init())
        .manage(Mutex::new(AppSession {
            master_key: None,
            extension_token: None,
            pin_enabled: false,
            pin_len: 6,
            extension_master_key: None,
        }))
        .invoke_handler(tauri::generate_handler![
            db::check_db_exists,
            db::create_db,
            db::unlock_db,
            db::unlock_db_extension,
            db::get_items,
            db::lock_db,
            db::lock_db_extension,
            db::save_items,
            db::is_unlocked,
            db::change_master_password,
            db::recover_db,
            db::reset_master_password_with_key,
            db::generate_secure_password,
            db::import_items_json,
            db::import_items_json_extension,
            db::delete_db,
            db::set_screen_capture_protection,
            set_extension_token,
            set_extension_pin_status,
            update_tray_menu,
            save_appearance,
            load_appearance
        ])
        .setup(|app| {
            // Start local companion server for browser extensions on desktop
            #[cfg(desktop)]
            server::start_server(app.handle().clone());

            #[cfg(desktop)]
            {
                // Build tray menu
                let show_item = MenuItem::with_id(app, "show", "Abrir Umbra Pass", true, None::<&str>)?;
                let lock_item = MenuItem::with_id(app, "lock", "Bloquear Bóveda", true, None::<&str>)?;
                let quit_item = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;

                let menu = Menu::with_items(app, &[&show_item, &lock_item, &quit_item])?;

                // Build the tray icon using the app's existing icon
                let _tray = TrayIconBuilder::with_id("main")
                    .icon(app.default_window_icon().unwrap().clone())
                    .tooltip("Umbra Pass — Gestor de Contraseñas")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "show" => {
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                        "lock" => {
                            let _ = app.emit("tray-lock", ());
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.set_focus();
                            }
                        }
                        "quit" => {
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        // Left click on tray icon -> show/focus window
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            let app = tray.app_handle();
                            if let Some(window) = app.get_webview_window("main") {
                                let _ = window.show();
                                let _ = window.unminimize();
                                let _ = window.set_focus();
                            }
                        }
                    })
                    .build(app)?;

                // Intercept close event: hide to tray instead of quitting
                if let Some(window) = app.get_webview_window("main") {
                    let window_clone = window.clone();
                    window.on_window_event(move |event| {
                        match event {
                            WindowEvent::CloseRequested { api, .. } => {
                                api.prevent_close();
                                let _ = window_clone.hide();
                                let _ = window_clone.emit("window-hidden", ());
                            }
                            WindowEvent::Focused(focused) => {
                                if !*focused {
                                    if let Ok(true) = window_clone.is_minimized() {
                                        let _ = window_clone.emit("window-minimized", ());
                                    }
                                }
                            }
                            _ => {}
                        }
                    });
                }
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
