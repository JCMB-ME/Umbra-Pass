# 🔐 Umbra Pass

<div align="center">
  <img src="Umbra logos/Umbra Pass Logo No Bg.png" alt="Umbra Pass Logo" width="160"/>
  <p><strong>Gestor de contraseñas local, ultraseguro y cifrado de extremo a extremo.</strong></p>
  <p><em>Construido con Tauri v2 (Rust) + React 19 + TypeScript + Vite + Extensión de Navegador (MV3).</em></p>
</div>

---

## 🌟 Características Principales

- 🔒 **Cifrado Local Fuerte**: AES-256-GCM + Argon2id (128MB / 3 iteraciones) + DPAPI (Windows). Sin servidores externos ni telemetría.
- 🛡️ **Protección en RAM**: Ofuscación XOR en memoria para campos sensibles (`encryptRAM`/`decryptRAM`).
- 🔑 **Autenticación Flexible**: Contraseña Maestra, PIN rápido, y clave de recuperación de emergencia.
- 🧩 **Extensión de Navegador (Firefox / Chrome MV3)**: Autorelleno inteligente de credenciales y banner de autoguardado en sitios web comunicándose localmente con la app de escritorio vía token seguro.
- ⚡ **Generador de Contraseñas Avanzado**: Reglas personalizadas, entropía calculada y presets de alta seguridad.
- 🚨 **Modo Coacción (Duress Mode)**: Bóveda señuelo con datos simulados en caso de emergencia bajo presión.
- 🎨 **Fondos Interactivos Dinámicos (WebGL / Canvas)**: Ferrofluid, LiquidChrome, FaultyTerminal, Galaxy, Prism, SideRays, Dither, Iridescence.
- 🌐 **Internacionalización (i18n)**: Soporte multilenguaje (Español, Inglés, Japonés, Chino).
- 💾 **Importación y Exportación**: Soporte para formatos JSON, CSV (Bitwarden, 1Password, KeePass, LastPass, etc.).

---

## 🏗️ Stack Tecnológico

| Capa | Tecnologías |
|---|---|
| **Desktop Framework** | [Tauri v2](https://v2.tauri.app/) (Rust) |
| **Frontend** | React 19, TypeScript, Vite, TailwindCSS / CSS3 |
| **Criptografía** | Rust `aes-gcm`, `argon2`, Windows DPAPI, Web Crypto API |
| **Extensión** | WebExtensions Manifest V3 (Chrome / Firefox) |
| **Shaders & Gráficos** | OGL, WebGL Canvas Shaders |

---

## 🚀 Comenzando

### Prerrequisitos

- **Node.js**: `v18+` (npm / pnpm / yarn)
- **Rust & Cargo**: Versión estable más reciente ([rustup](https://rustup.rs/))
- **Herramientas de C++ / Build Tools** (para Tauri en Windows / Linux)

### Instalación

```bash
# Clonar el repositorio
git clone https://github.com/JCMB-ME/Umbra-Pass.git
cd Umbra-Pass

# Instalar dependencias
npm install
```

### Ejecutar en Desarrollo

```bash
# Frontend únicamente (Vite en http://localhost:1420)
npm run dev

# Aplicación completa Tauri de escritorio
npm run tauri dev
```

### Construcción para Producción

```bash
# Compilar frontend
npm run build

# Compilar instalable de escritorio (.exe / .msi / .deb / .AppImage)
npm run tauri build

# Empaquetar extensión de navegador (.xpi)
powershell -File build_and_zip.ps1
```

---

## 🔒 Arquitectura de Seguridad

1. **Almacenamiento Local**: La base de datos cifrada reside en el almacenamiento del usuario (`AppData/Roaming/com.umbrapass.app/passwords.db`), protegida por DPAPI a nivel de usuario del sistema operativo y cifrado AES-256-GCM.
2. **Cero Conocimiento**: Ni desarrolladores ni terceros tienen acceso a tus claves o contraseñas.
3. **Comunicación Local Extensión <-> App**: Se establece mediante un servidor HTTP local en `127.0.0.1:28228` autenticado con Bearer tokens generados dinámicamente.

---

## 📄 Licencia

Este proyecto está bajo la Licencia MIT.
