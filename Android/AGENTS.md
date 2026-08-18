# Umbra Pass — AGENTS.md

**Local encrypted password manager.** Tauri v2 (Rust) + React 19 + TypeScript + Vite + Firefox/Chrome MV3 extension.

## Commands

| Action | Command |
|--------|---------|
| Frontend dev | `npm run dev` (Vite on :1420) |
| Full Tauri dev | `npm run tauri dev` |
| Build Tauri app | `npx tauri build` |
| Build frontend | `npm run build` (= `tsc && vite build`) |
| Package extension | `powershell -File build_and_zip.ps1` (builds frontend, copies to `extension/`, creates `umbra_pass.xpi`) |

No tests, no linter, no formatter configured.

## Architecture

- **Backend (Rust)**: `src-tauri/src/` — `crypto.rs` (AES-256-GCM + Argon2id 128MB/3iter), `db.rs` (vault CRUD), `server.rs` (local HTTP on :28228 for extension), `lib.rs` (Tauri setup, tray, close-to-tray)
- **Frontend**: Single monolithic `src/App.tsx` (~4000+ lines). No state management library. No router. No API client beyond `@tauri-apps/api/core`.
- **Extension**: MV3, talks to local Tauri server at `127.0.0.1:28228` via Bearer token. Content script (`extension/content.js`) handles autofill dropdown + save-password banner.
- **Visual components**: `src/Ferrofluid.tsx`, `FaultyTerminal.tsx`, `Iridescence.tsx`, `Prism.tsx`, `SideRays.tsx`, `Galaxy.tsx`, `Dither.tsx`, `LiquidChrome.tsx` — decorative WebGL/Canvas backgrounds.
- **i18n**: `src/translations.ts` — ES (default), EN, JA, ZH.
- **Database**: Encrypted vault file in `<AppData>/Roaming/com.umbrapass.app/passwords.db`, DPAPI-bound to Windows user. Auto-backups kept in `backups/` (last 5).
- **Crypto**: Vault key derived via Argon2id from master password. Items encrypted with AES-256-GCM. File encrypted with Windows DPAPI (machine+user bound).
- **RAM obfuscation**: Sensitive fields XOR'd with session key in frontend (`encryptRAM`/`decryptRAM`).

## Key conventions

- Entire frontend is one App.tsx file — any new feature adds to it
- No opencode.json, .cursorrules, or other agent config exists in repo
- CSP is `null` in Tauri config (allows inline styles)
- Window close hides to tray (doesn't quit)
- Tray icon has 3 menu items: Show, Lock, Quit (i18n-aware)
- TOTP uses Web Crypto API (HMAC-SHA1), no library
- Extension build pipeline copies `dist/` → `extension/assets/` and packages as `.xpi`

## Tauri commands (invoke targets)

Defined in `src-tauri/src/db.rs` and `lib.rs`. Called from frontend via `@tauri-apps/api/core` `invoke()`:
`check_db_exists`, `create_db`, `unlock_db`, `unlock_db_extension`, `get_items`, `lock_db`, `lock_db_extension`, `save_items`, `is_unlocked`, `change_master_password`, `recover_db`, `reset_master_password_with_key`, `generate_secure_password`, `import_items_json`, `import_items_json_extension`, `delete_db`, `set_screen_capture_protection`, `set_extension_token`, `set_extension_pin_status`, `update_tray_menu`, `save_appearance`, `load_appearance`
