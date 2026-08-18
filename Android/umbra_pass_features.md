# 🔐 Umbra Pass — Catálogo Completo de Funciones

> Documentación exhaustiva de todas las funcionalidades de **Umbra Pass v0.1.0**, gestor de contraseñas cifrado local construido con Tauri + React + TypeScript.

---

## 🏗️ Arquitectura & Tecnología

| Componente | Tecnología |
|-----------|-----------|
| Frontend | React 19 + TypeScript + Vite |
| Backend nativo | Rust (Tauri v2) |
| Cifrado | AES-256-GCM vía Web Crypto API |
| Derivación de claves | PBKDF2 (100,000 iteraciones, SHA-256) |
| Empaquetado | NSIS (.exe) + WiX (.msi) para Windows x64 |
| Base de datos | Archivo cifrado local (sin servidores ni nube) |

---

## 📋 Funciones Numeradas

---

### 🔑 AUTENTICACIÓN & ACCESO

#### 1. Contraseña Maestra
- **Qué hace**: Es la única llave para desbloquear toda la bóveda. Se usa para derivar la clave AES-256 que cifra y descifra todos los datos.
- **Cómo funciona**: Al crear la bóveda, el usuario define una contraseña maestra. Se deriva una clave criptográfica con PBKDF2 (100,000 iteraciones + salt aleatorio). La contraseña nunca se almacena en texto plano.
- **Ubicación**: Pantalla de login / registro inicial.

#### 2. Desbloqueo por PIN Rápido
- **Qué hace**: Permite desbloquear la bóveda con un PIN numérico corto (4-8 dígitos) en lugar de escribir la contraseña maestra completa cada vez.
- **Cómo funciona**: La contraseña maestra se cifra con AES-256-GCM usando una clave derivada del PIN (PBKDF2, 100,000 iteraciones). El ciphertext, nonce y salt se almacenan en `localStorage`. Al ingresar el PIN, se descifra la contraseña maestra y se usa para desbloquear la bóveda.
- **Ubicación**: Pantalla de login (toggle "Usar PIN") + Configuración > Seguridad.

#### 3. Desbloqueo Biométrico (Windows Hello / YubiKey)
- **Qué hace**: Permite desbloquear la bóveda usando huella dactilar, reconocimiento facial o PIN de Windows Hello.
- **Cómo funciona**: Toggle en Configuración > Seguridad que habilita la autenticación biométrica del sistema operativo como método alternativo de desbloqueo.
- **Ubicación**: Configuración > Seguridad y Privacidad.

#### 4. Clave de Recuperación de Emergencia
- **Qué hace**: Genera una clave larga y única que permite restaurar el acceso a la bóveda si el usuario olvida su contraseña maestra.
- **Cómo funciona**: Se genera una clave criptográfica aleatoria al crear la bóveda. El usuario puede descargarla como archivo `.txt` con instrucciones claras. Si olvida su contraseña maestra, puede usar esta clave para resetear el acceso.
- **Ubicación**: Se muestra al crear la bóveda + Pantalla de login ("¿Olvidaste tu contraseña?").

#### 5. Bloqueo Automático por Inactividad (Auto-Lock)
- **Qué hace**: Bloquea la bóveda automáticamente después de un periodo de inactividad configurable.
- **Cómo funciona**: Timer configurable (1, 5, 15, 30 minutos o nunca). Cuando expira sin interacción del usuario, la bóveda se bloquea y requiere re-autenticación.
- **Ubicación**: Configuración > Seguridad y Privacidad.

#### 6. Cambio de Contraseña Maestra
- **Qué hace**: Permite cambiar la contraseña maestra ingresando la actual y definiendo una nueva.
- **Cómo funciona**: Verifica la contraseña actual contra la bóveda, luego re-cifra toda la base de datos con la nueva clave derivada.
- **Ubicación**: Configuración > Seguridad y Privacidad.

#### 7. Reset de Fábrica (Factory Reset)
- **Qué hace**: Elimina absolutamente todos los datos de la bóveda de forma irreversible.
- **Cómo funciona**: Requiere ingresar la contraseña maestra + escribir una frase de confirmación exacta. Destruye la base de datos cifrada, todos los datos en `localStorage` y reinicia la aplicación al estado inicial.
- **Ubicación**: Configuración > Datos y Respaldo.

---

### 📂 CATEGORÍAS DE ENTRADAS

#### 8. Inicios de Sesión (Logins)
- **Qué hace**: Almacena credenciales de sitios web y aplicaciones.
- **Campos**: Título, nombre de usuario, contraseña, URL del sitio, notas, secreto 2FA (TOTP), códigos de respaldo, etiquetas.
- **Ubicación**: Sidebar > Inicios de Sesión.

#### 9. Tarjetas de Crédito / Débito
- **Qué hace**: Almacena datos de tarjetas bancarias de forma cifrada.
- **Campos**: Título, nombre del titular, número de tarjeta, fecha de expiración (MM/AA), CVV/CVC, notas.
- **Ubicación**: Sidebar > Tarjetas.

#### 10. Notas Seguras
- **Qué hace**: Almacena texto libre cifrado (información sensible, documentos, instrucciones privadas).
- **Campos**: Título, contenido de la nota (textarea extensible), etiquetas.
- **Ubicación**: Sidebar > Notas Seguras.

#### 11. Passkeys / Claves de Acceso
- **Qué hace**: Almacena credenciales de autenticación sin contraseña (WebAuthn/FIDO2).
- **Campos**: Título, Credential ID, clave privada, User Handle, Relying Party (dominio), notas.
- **Ubicación**: Sidebar > Passkeys.

#### 12. API Keys / Tokens SSH
- **Qué hace**: Almacena claves de API, tokens de acceso y credenciales SSH para desarrolladores.
- **Campos**: Título, identificador de la API, clave secreta/token, fecha de expiración, notas, etiquetas.
- **Ubicación**: Sidebar > API Keys.

#### 13. Billeteras Crypto & Frases Semilla
- **Qué hace**: Almacena información de billeteras de criptomonedas incluyendo frases semilla BIP-39, claves privadas y direcciones públicas.
- **Campos**:
  - **Red/Blockchain**: Selector dropdown (Bitcoin, Ethereum, Solana, Polygon, Avalanche, Cardano, Polkadot, Cosmos, Tron, Arbitrum, Optimism, BSC, Otro).
  - **Dirección Pública**: Con botón de copiado + generador de código QR.
  - **Frase Semilla (BIP-39)**: Campo protegido para 12-24 palabras con contador de palabras en tiempo real y toggle de visibilidad (ojo).
  - **Clave Privada**: Campo oculto con toggle de visibilidad.
  - **Ruta de Derivación**: Campo para rutas BIP-44 (ej: `m/44'/60'/0'/0/0`).
- **Ubicación**: Sidebar > Billeteras Crypto & Semillas.

---

### 🔒 FUNCIONES DE SEGURIDAD AVANZADA

#### 14. Generador de Contraseñas Aleatorias
- **Qué hace**: Genera contraseñas criptográficamente seguras con opciones personalizables.
- **Cómo funciona**: Usa `Math.random()` con charset configurable. Dos modos:
  - **Aleatorio**: Caracteres individuales con toggle de mayúsculas, minúsculas, números y símbolos. Longitud configurable con slider (4-128 caracteres).
  - **Frase Memorizable (Passphrase)**: Concatena palabras en español separadas por guiones. Cantidad configurable (3-10 palabras).
- **Ubicación**: Pestaña dedicada "Generador" + generador inline dentro del formulario de edición.

#### 15. Generador Inline (Dentro del Formulario)
- **Qué hace**: Genera contraseñas directamente dentro del formulario de creación/edición de una entrada, sin salir del modal.
- **Cómo funciona**: Botón de varita mágica junto al campo de contraseña que despliega un mini-generador con las mismas opciones (tipo, longitud, charset) y botón "Usar esta contraseña" que la inserta directamente.
- **Ubicación**: Modal de creación/edición > campo contraseña.

#### 16. Autenticador TOTP Integrado (2FA)
- **Qué hace**: Genera códigos de verificación de 6 dígitos (TOTP RFC 6238) para autenticación de dos factores, eliminando la necesidad de apps externas como Google Authenticator.
- **Cómo funciona**: Decodifica el secreto Base32, calcula HMAC-SHA1 usando la Web Crypto API con el paso de tiempo actual (30 segundos), y extrae un código de 6 dígitos. Incluye barra de progreso circular que muestra los segundos restantes antes de la rotación.
- **Ubicación**: Vista de detalle de cualquier entrada con `two_factor_secret` configurado.

#### 17. Códigos de Respaldo 2FA
- **Qué hace**: Almacena los códigos de recuperación de un solo uso proporcionados por servicios con 2FA habilitado.
- **Cómo funciona**: Lista de códigos con estado usado/no usado. Al marcar un código como usado, se tachea visualmente. Permite agregar nuevos códigos manualmente.
- **Ubicación**: Vista de detalle > sección "Códigos de Respaldo".

#### 18. Historial de Contraseñas
- **Qué hace**: Mantiene un registro automático de todas las contraseñas anteriores de una entrada.
- **Cómo funciona**: Cada vez que se modifica la contraseña de una entrada, la versión anterior se guarda con su fecha de modificación. El usuario puede ver y copiar contraseñas antiguas.
- **Ubicación**: Vista de detalle > sección "Historial de Contraseñas".

#### 19. Detector de Phishing por Dominio
- **Qué hace**: Analiza las URLs almacenadas para detectar dominios sospechosos que podrían ser intentos de phishing.
- **Cómo funciona**: Importa `detectPhishingDomain` desde `duressDecoys.ts` que compara dominios contra patrones conocidos de suplantación.
- **Ubicación**: Automático al visualizar entradas con URL.

#### 20. Honeytokens (Entradas Trampa)
- **Qué hace**: Marca entradas específicas como "trampas" que disparan una alerta de seguridad si alguien intenta acceder a ellas, indicando un acceso no autorizado a la bóveda.
- **Cómo funciona**: Toggle en el formulario de edición. Al acceder a una entrada marcada como honeytoken, se muestra un modal de alerta con título y timestamp del acceso sospechoso.
- **Ubicación**: Formulario de edición > toggle "Honeytoken/Trampa".

#### 21. Modo Coacción / Bóveda Señuelo (Doble Fondo)
- **Qué hace**: Si alguien te obliga a desbloquear tu bóveda bajo coacción, puedes ingresar una contraseña o PIN especial que abre una bóveda falsa con datos ficticios convincentes.
- **Cómo funciona**: El usuario configura una contraseña y/o PIN de coacción en Configuración. Si se ingresan estos credenciales en la pantalla de login, se carga automáticamente un conjunto de 28 entradas ficticias predefinidas (de `duressDecoys.ts`) que simulan ser una bóveda real.
- **Ubicación**: Configuración > Seguridad y Privacidad > Modo Coacción.

#### 22. Protección Anti-Captura de Pantalla
- **Qué hace**: Impide que herramientas de captura de pantalla, grabación y transmisión (OBS, Discord, etc.) capturen el contenido de la ventana de Umbra Pass.
- **Cómo funciona**: Toggle que activa protección a nivel del sistema operativo vía Tauri para que la ventana aparezca negra en capturas y streams.
- **Ubicación**: Configuración > Seguridad y Privacidad.

#### 23. Auditoría de Salud de la Bóveda (Security Health)
- **Qué hace**: Analiza todas las entradas de la bóveda y genera un informe de seguridad con puntuación de 0 a 100.
- **Cómo funciona** (módulo `securityHealth.ts`):
  - **Contraseñas reutilizadas**: Detecta contraseñas idénticas usadas en múltiples entradas.
  - **Contraseñas débiles**: Evalúa entropía (longitud, diversidad de caracteres, patrones comunes) y marca las que puntúan < 60/100.
  - **Tarjetas por expirar**: Detecta tarjetas de crédito que expiran en los próximos 60 días o ya expiradas.
  - **API Keys por expirar**: Detecta tokens/claves API que expiran en los próximos 60 días.
  - **Puntuación global**: Calcula un score ponderado penalizando reutilización (35%), debilidad (35%) y expiración (20%).
- **Ubicación**: Sidebar > Salud y Seguridad.

#### 24. Verificador de Brechas de Datos (HaveIBeenPwned k-Anonymity)
- **Qué hace**: Verifica si una contraseña ha aparecido en filtraciones de datos conocidas, sin enviar la contraseña completa a ningún servidor.
- **Cómo funciona**: Calcula el hash SHA-1 de la contraseña, envía solo los primeros 5 caracteres del hash a la API de HaveIBeenPwned (`https://api.pwnedpasswords.com/range/{prefix}`), y compara el sufijo localmente contra la respuesta. Si la API no está disponible, usa un diccionario offline de las contraseñas más filtradas. Muestra banners rojos/verdes con el conteo exacto de apariciones en brechas.
- **Ubicación**: Sidebar > Salud y Seguridad > sección "Verificador de Brechas".

#### 25. Registro de Accesos (Access Logs)
- **Qué hace**: Registra cada acción realizada sobre una entrada (vista, copiado, edición) con timestamp exacto.
- **Cómo funciona**: Array de objetos `{ action, timestamp }` almacenado dentro de cada `PasswordItem`. Se añade automáticamente al visualizar o copiar campos sensibles.
- **Ubicación**: Vista de detalle > sección "Registro de Accesos".

---

### 📁 GESTIÓN DE BÓVEDAS

#### 26. Bóveda Personal (Default)
- **Qué hace**: Es la bóveda principal que viene por defecto con la aplicación. No se puede eliminar.
- **Ubicación**: Sidebar > sección Bóvedas > "Personal".

#### 27. Bóvedas Personalizadas (Custom Vaults)
- **Qué hace**: Permite crear bóvedas adicionales para organizar entradas por contexto (Trabajo, Familia, Proyectos, etc.).
- **Cómo funciona**: Modal de creación con:
  - **Nombre** personalizado.
  - **Ícono** seleccionable entre 9 opciones SVG (Usuario, Trabajo, Finanzas, Privado, Carpeta, Claves, Hogar, Favorito, Web).
  - **Color** seleccionable entre 10 colores preset.
- **Ubicación**: Sidebar > sección Bóvedas > botón "+".

#### 28. Edición y Eliminación de Bóvedas
- **Qué hace**: Permite renombrar, cambiar ícono/color o eliminar bóvedas personalizadas.
- **Cómo funciona**: La eliminación requiere ingresar la contraseña maestra y mueve todas las entradas de esa bóveda a la bóveda Personal antes de borrarla.
- **Ubicación**: Clic derecho o menú contextual en la bóveda del sidebar.

#### 29. Papelera de Reciclaje
- **Qué hace**: Las entradas eliminadas se mueven a la papelera en lugar de borrarse permanentemente.
- **Cómo funciona**: Las entradas eliminadas reciben un campo `deleted_at` con la fecha de eliminación. Desde la papelera se pueden restaurar o eliminar permanentemente. La papelera siempre aparece al final de la sección de Bóvedas en el sidebar.
- **Ubicación**: Sidebar > Bóvedas > Papelera (al final).

#### 30. Filtrado por Bóveda
- **Qué hace**: Filtra la lista de entradas para mostrar solo las de una bóveda específica.
- **Cómo funciona**: Click en una bóveda del sidebar establece `selectedVaultFilter`.
- **Ubicación**: Sidebar > cualquier bóveda.

---

### 🔍 BÚSQUEDA & ORGANIZACIÓN

#### 31. Búsqueda Fuzzy Inteligente
- **Qué hace**: Encuentra entradas incluso con errores tipográficos o búsquedas parciales.
- **Cómo funciona** (módulo `communityFeatures.ts`):
  - **Coincidencia exacta**: Busca la cadena dentro del texto.
  - **Subsecuencia**: Verifica si las letras de la query aparecen en orden dentro del texto.
  - **Levenshtein**: Para queries de 4+ caracteres, tolera hasta 2 errores de edición (inserciones, eliminaciones, sustituciones).
  - Busca en: título, nombre de usuario, URL, notas y etiquetas.
- **Ubicación**: Barra de búsqueda en el panel central.

#### 32. Spotlight / Búsqueda Rápida Global (Ctrl+K)
- **Qué hace**: Abre un modal de búsqueda rápida superpuesto (estilo macOS Spotlight) accesible desde cualquier lugar de la app con `Ctrl+K`.
- **Cómo funciona**: Modal con input de búsqueda que filtra todas las entradas en tiempo real. Click en un resultado lo selecciona y cierra el modal.
- **Ubicación**: Atajo de teclado `Ctrl+K` desde cualquier vista.

#### 33. Filtrado por Categoría
- **Qué hace**: Filtra las entradas por tipo (Todos, Inicios de Sesión, Tarjetas, Notas, Passkeys, API Keys, Crypto).
- **Ubicación**: Sidebar > menú de categorías.

#### 34. Filtrado por Etiquetas (Tags)
- **Qué hace**: Filtra entradas que contengan una etiqueta específica.
- **Cómo funciona**: Las entradas pueden tener un array de etiquetas de texto libre. Click en una etiqueta en la vista de detalle filtra por esa etiqueta.
- **Ubicación**: Vista de detalle > etiquetas clicables.

#### 35. Favoritos
- **Qué hace**: Marca entradas como favoritas para acceso rápido.
- **Cómo funciona**: Toggle `is_favorite` en cada entrada. Las entradas favoritas aparecen con ícono de estrella.
- **Ubicación**: Sidebar > Favoritos + ícono estrella en cada entrada.

#### 36. Entradas Fijadas (Pinned)
- **Qué hace**: Fija entradas importantes que siempre aparecen arriba de la lista.
- **Cómo funciona**: Toggle `is_pinned` que ordena las entradas fijadas antes que las normales.
- **Ubicación**: Menú contextual de cada entrada.

#### 37. Modo de Selección Masiva (Bulk Mode)
- **Qué hace**: Permite seleccionar múltiples entradas simultáneamente para operaciones en lote (eliminar, mover de bóveda, etc.).
- **Cómo funciona**: Activa checkboxes en cada fila de la lista de entradas. Barra de acciones en la parte superior con las operaciones disponibles.
- **Ubicación**: Panel central > botón de selección múltiple.

---

### 📤 IMPORTACIÓN & EXPORTACIÓN

#### 38. Importación Multi-Formato
- **Qué hace**: Importa contraseñas desde otros gestores de contraseñas.
- **Formatos soportados** (módulo `importerExporter.ts`):
  - CSV (Bitwarden, Chrome, Firefox, LastPass, Dashlane, etc.)
  - JSON (Bitwarden, Umbra Pass)
  - 1PUX (1Password)
  - 1PIF (1Password legacy)
  - XML (KeePass)
  - PGP (archivos cifrados con passphrase)
- **Ubicación**: Configuración > Datos y Respaldo > Importar.

#### 39. Exportación Multi-Formato
- **Qué hace**: Exporta toda la bóveda o entradas seleccionadas a diferentes formatos.
- **Formatos de exportación**:
  - JSON (estructurado)
  - CSV (compatible con hojas de cálculo)
  - TXT (texto plano legible)
  - XML (KeePass compatible)
  - 1PUX (1Password compatible)
  - 1PIF (1Password legacy)
  - ZIP (archivo comprimido)
  - PGP (cifrado con passphrase AES-256-GCM)
- **Ubicación**: Configuración > Datos y Respaldo > Exportar.

#### 40. Exportación Cifrada con PGP
- **Qué hace**: Exporta la bóveda cifrada con una passphrase personalizada usando AES-256-GCM.
- **Cómo funciona**: El usuario define una passphrase, se deriva una clave con PBKDF2, y el archivo JSON exportado se cifra completamente. Solo puede importarse ingresando la misma passphrase.
- **Ubicación**: Modal de exportación > formato PGP.

---

### 🎨 PERSONALIZACIÓN & APARIENCIA

#### 41. Temas Predefinidos (8 temas)
- **Qué hace**: Cambia la paleta de colores completa de la interfaz.
- **Temas disponibles**:
  1. **Umbra Oscuro** (Defecto) — Negro zinc monocromático
  2. **Neutron** — Azul profundo con acento violeta
  3. **Terminal B&N** — Negro puro AMOLED (#000000)
  4. **Caffeine** — Tonos cálidos de café/espresso
  5. **Kanagawa** — Inspirado en arte japonés (azul mar + púrpura dragón)
  6. **Gruvbox** — Retro cálido con naranjas y amarillos
  7. **Dracula** — Neon cyber con rosa y púrpura
  8. **Claude Code** — Terminal oscuro con acento terracota
- **Ubicación**: Configuración > Apariencia y Estilo.

#### 42. Creador de Temas Personalizados
- **Qué hace**: Permite crear temas propios definiendo cada color individualmente.
- **Cómo funciona**: Formulario con color pickers para: fondo primario, fondo secundario, fondo terciario, texto primario, texto secundario, texto muted, borde, borde focus, y acento. Los temas se guardan en `localStorage`.
- **Ubicación**: Configuración > Apariencia y Estilo > "Crear Tema".

#### 43. Selector de Tipografía (25 fuentes)
- **Qué hace**: Cambia la fuente de toda la interfaz entre 25 tipografías de Google Fonts.
- **Fuentes disponibles**: Manrope, Inter, Plus Jakarta Sans, Space Grotesk, Sora, DM Sans, Outfit, Poppins, Nunito, Raleway, Montserrat, Quicksand, Rubik, Work Sans, Urbanist, Albert Sans, Figtree, Lexend, Red Hat Display, Bricolage Grotesque, Gabarito, Instrument Sans, Karla, Nunito Sans, Wix Madefor Display.
- **Ubicación**: Configuración > Apariencia y Estilo > selector de fuente.

#### 44. Fondo de Pantalla Personalizado
- **Qué hace**: Permite establecer una imagen como fondo de la aplicación.
- **Cómo funciona**: El usuario sube una imagen que se convierte a base64 y se almacena en `localStorage`. Controles adicionales:
  - **Opacidad**: Slider para controlar la transparencia del fondo (0-100%).
  - **Blur**: Slider para controlar el desenfoque gaussiano del fondo (0-20px).
- **Ubicación**: Configuración > Apariencia y Estilo > "Fondo de Pantalla".

#### 45. Ocultar Nombre de la App (Brand Header)
- **Qué hace**: Toggle para ocultar o mostrar el texto "Umbra Pass" en la esquina superior izquierda del sidebar.
- **Cómo funciona**: Variable `hideBrandHeader` persistida en `localStorage`.
- **Ubicación**: Configuración > Apariencia y Estilo.

---

### 🌍 INTERNACIONALIZACIÓN

#### 46. Soporte Multi-Idioma (4 idiomas)
- **Qué hace**: Toda la interfaz está traducida a 4 idiomas con detección automática del idioma del sistema.
- **Idiomas soportados**:
  1. 🇪🇸 Español (ES) — idioma por defecto
  2. 🇺🇸 Inglés (EN)
  3. 🇯🇵 Japonés (JA)
  4. 🇨🇳 Chino Simplificado (ZH)
- **Cómo funciona**: Módulo `translations.ts` con ~200+ claves de traducción por idioma. Auto-detección vía `navigator.language`. Selector manual disponible en la pantalla de login y en Configuración.
- **Ubicación**: Pantalla de login (esquina superior derecha) + Configuración > Idioma.

---

### 💰 GESTIÓN FINANCIERA

#### 47. Rastreo de Suscripciones SaaS
- **Qué hace**: Convierte cualquier entrada de login en un rastreador de suscripción para monitorear costos recurrentes.
- **Campos adicionales cuando se activa**:
  - **Costo** de la suscripción (numérico).
  - **Ciclo** de facturación (mensual / anual).
  - **Fecha de renovación** (date picker).
- **Ubicación**: Formulario de edición > toggle "Suscripción SaaS".

#### 48. Panel de Analíticas de Suscripciones
- **Qué hace**: Muestra un resumen consolidado de todas las suscripciones activas con costos totales mensuales y anuales.
- **Ubicación**: Modal de analíticas SaaS.

---

### 📎 ADJUNTOS & MULTIMEDIA

#### 49. Archivos Adjuntos Cifrados
- **Qué hace**: Permite adjuntar archivos a cualquier entrada (documentos, imágenes, PDFs, etc.).
- **Cómo funciona**: Los archivos se convierten a base64 y se almacenan cifrados dentro de la entrada. Incluye nombre del archivo, tamaño (formateado con `formatFileSize`) y tipo MIME.
- **Ubicación**: Formulario de edición > sección "Adjuntos".

---

### 📱 CÓDIGOS QR

#### 50. Generador de Códigos QR
- **Qué hace**: Genera códigos QR escaneables para direcciones de billeteras crypto.
- **Cómo funciona** (módulo `communityFeatures.ts`): Motor QR 100% puro TypeScript que implementa:
  - Codificación en Byte Mode (ISO/IEC 18004)
  - Corrección de errores Reed-Solomon
  - Patrones de búsqueda, alineación y temporización
  - Versiones 2-4 (capacidad hasta 100 bytes)
  - Salida en SVG inline como data URL
- **Ubicación**: Vista de detalle de billeteras crypto > botón QR junto a la dirección pública.

---

### 🛡️ KIT DE EMERGENCIA

#### 51. Kit de Emergencia
- **Qué hace**: Modal informativo que reúne toda la información necesaria para acceder a la bóveda en caso de emergencia.
- **Ubicación**: Sidebar > opción "Kit de Emergencia".

---

### 🧩 COMPONENTES UI PERSONALIZADOS

#### 52. Custom Select Dropdown
- **Qué hace**: Reemplaza todos los `<select>` nativos del navegador con un dropdown personalizado glassmorphic que respeta el sistema de diseño.
- **Cómo funciona**: Componente `CustomSelect` con apertura/cierre animado, scroll al ítem activo, íconos opcionales, separadores de grupo, y cierre al click fuera.
- **Ubicación**: Se usa en selectores de idioma, fuente, red crypto, ciclo de suscripción, etc.

#### 53. Toggle Switch Personalizado
- **Qué hace**: Reemplaza todos los checkboxes nativos con interruptores tipo switch animados.
- **Diseño**: Bolita blanca siempre, pista que cambia de gris translúcido (OFF) a color de acento (ON, ej: índigo `#6366f1` o rojo `#ef4444`). Transición suave con cubic-bezier.
- **Ubicación**: Todos los toggles de la app (6 instancias).

#### 54. Modales de Confirmación
- **Qué hace**: Sistema de diálogos de confirmación reutilizable con opciones de peligro (rojo) o normal.
- **Campos**: Título, mensaje, texto de confirmar/cancelar, flag de peligro.
- **Ubicación**: Se usa para eliminar entradas, reset de fábrica, etc.

#### 55. Notificaciones Toast
- **Qué hace**: Muestra notificaciones temporales no intrusivas en la esquina inferior derecha.
- **Tipos**: Success (borde verde), Error (borde rojo), Default (borde de acento).
- **Ubicación**: Esquina inferior derecha, se auto-oculta tras unos segundos.

---

### ⌨️ ATAJOS DE TECLADO

#### 56. Ctrl+K — Spotlight / Búsqueda Rápida
- **Qué hace**: Abre el modal de búsqueda rápida global desde cualquier vista.

---

### 🖥️ INTERFAZ & LAYOUT

#### 57. Layout de 3 Paneles
- **Qué hace**: Interfaz dividida en:
  1. **Sidebar izquierdo** (220px): Categorías, bóvedas, navegación.
  2. **Panel central** (320px): Lista de entradas con búsqueda.
  3. **Panel derecho** (flexible): Vista de detalle / edición / configuración / generador.

#### 58. Favicon Automático por Dominio
- **Qué hace**: Muestra el favicon real del sitio web junto a cada entrada de login.
- **Cómo funciona**: Extrae el dominio de la URL y carga `https://www.google.com/s2/favicons?domain={domain}&sz=64`. Si falla, muestra las iniciales del título.

#### 59. Indicador de Fortaleza de Contraseña
- **Qué hace**: Barra visual que muestra la fortaleza de la contraseña en tiempo real.
- **Niveles**: Débil (rojo), Moderada (amarillo), Fuerte (verde).
- **Ubicación**: Formulario de edición > debajo del campo de contraseña.

#### 60. Botón de Copiar con Feedback Visual
- **Qué hace**: Botones de 1-click para copiar campos sensibles al portapapeles con animación de confirmación.
- **Cómo funciona**: Usa `navigator.clipboard.writeText()`. El ícono cambia de "copiar" a "check" durante 2 segundos.
- **Ubicación**: Vista de detalle > junto a cada campo copiable.

#### 61. Toggle de Visibilidad de Contraseña
- **Qué hace**: Botón de ojo para mostrar/ocultar contraseñas, claves privadas y frases semilla.
- **Ubicación**: Campos de contraseña en formulario y vista de detalle.

#### 62. Fechas Formateadas Legibles
- **Qué hace**: Formatea todas las fechas en formato legible en español (ej: "21 jul. 2026, 08:30").
- **Cómo funciona**: Función `formatDateForProton()` que convierte ISO strings a formato localizado.

---

### 📊 DATOS & METADATOS

#### 63. Timestamps Automáticos
- **Qué hace**: Cada entrada registra automáticamente `created_at` (fecha de creación) y `updated_at` (última modificación).

#### 64. Asignación a Bóveda
- **Qué hace**: Cada entrada puede asignarse a una bóveda específica vía el campo `vault_id`.

#### 65. Etiquetas Personalizadas (Tags)
- **Qué hace**: Sistema de etiquetas de texto libre para organización transversal entre categorías y bóvedas.

---

### 🔧 CONFIGURACIÓN

#### 66. Sub-pestañas de Configuración
La configuración se divide en 4 sub-pestañas:
1. **Idioma** — Selector de idioma de la interfaz.
2. **Seguridad y Privacidad** — PIN, biométrico, cambio de contraseña maestra, anti-captura, modo coacción, auto-lock.
3. **Apariencia y Estilo** — Temas, fuentes, fondo de pantalla, ocultar nombre.
4. **Datos y Respaldo** — Importar, exportar, reset de fábrica.

---

> **Total: 66 funciones documentadas**
>
> Última actualización: 21 de julio de 2026
