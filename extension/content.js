// content.js for Umbra Pass Extension

let activeDropdown = null;
let activeInput = null;
let timerInterval = null;

const fallbackSvg = `
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display: block;">
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"></path>
  </svg>
`;

const logoSvg = `
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display: inline-block; vertical-align: middle;">
    <path d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12c0 3.73 2.04 6.977 5.08 8.68"></path>
    <line x1="12" y1="7" x2="12" y2="14"></line>
    <circle cx="12" cy="17.5" r="1.5" fill="currentColor"></circle>
  </svg>
`;

const LOCALIZED_TEXTS = {
  es: {
    autofilled: "Código 2FA autocompletado",
    error2FA: "Error al generar código 2FA",
    filledAndCopied: "¡Campos rellenados y código 2FA copiado!",
    filled: "Campos rellenados",
    no2FASaved: "No hay códigos 2FA guardados para este dominio.",
    noLoginSaved: "No hay inicios de sesión guardados para este dominio.",
    no2FAConfigured: "Este inicio de sesión no tiene 2FA configurado"
  },
  en: {
    autofilled: "2FA code autofilled",
    error2FA: "Error generating 2FA code",
    filledAndCopied: "Fields filled and 2FA code copied!",
    filled: "Fields filled",
    no2FASaved: "No 2FA codes saved for this domain.",
    noLoginSaved: "No logins saved for this domain.",
    no2FAConfigured: "This login does not have 2FA configured"
  },
  ja: {
    autofilled: "2FAコードが自動入力されました",
    error2FA: "2FAコードの生成エラー",
    filledAndCopied: "入力完了＆2FAコードをコピーしました",
    filled: "入力完了",
    no2FASaved: "このドメイン用に保存された2FAコードはありません。",
    noLoginSaved: "このドメイン用に保存されたログイン情報はありません。",
    no2FAConfigured: "このログインには2FAが設定されていません"
  },
  zh: {
    autofilled: "2FA 验证码已自动填充",
    error2FA: "生成 2FA 验证码失败",
    filledAndCopied: "已填充并复制 2FA 验证码",
    filled: "已填充字段",
    no2FASaved: "该域名下未保存 2FA 验证码。",
    noLoginSaved: "该域名下未保存登录信息。",
    no2FAConfigured: "此登录未配置 2FA"
  }
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "fillCredentials") {
    const fields = findInputs();
    if (fields) {
      if (message.username && fields.usernameInput) {
        fillField(fields.usernameInput, message.username);
      }
      if (message.password && fields.passwordInput) {
        fillField(fields.passwordInput, message.password);
      }
      sendResponse({ success: true });
    } else {
      sendResponse({ success: false, error: "No input fields found" });
    }
  }
});

let pendingInput = null;

function triggerSuggestion(target) {
  if (!target || activeInput === target || pendingInput === target) return;
  pendingInput = target;

  console.log("[Umbra Pass Debug] Querying credentials for domain:", window.location.hostname);
  chrome.runtime.sendMessage({ action: "getCredentials", domain: window.location.hostname }, (response) => {
    pendingInput = null;

    if (chrome.runtime.lastError) {
      console.error("[Umbra Pass Debug] Extension message error:", chrome.runtime.lastError);
      return;
    }
    console.log("[Umbra Pass Debug] Background returned response:", response);

    if (response && !response.error) {
      // Build styling based on the active theme
      const colors = getThemeColors(response.appearance || {});
      const styles = getStylesForTheme(colors);
      createDropdown(target, response.credentials || [], styles, colors, response.language || "es", !!response.hasAliasProvider);
    } else {
      console.log("[Umbra Pass Debug] No valid credentials or response for domain:", response?.error);
    }
  });
}

function getAllInputs(root = document) {
  let inputs = [];
  try {
    const list = root.querySelectorAll ? Array.from(root.querySelectorAll("*")) : [];
    for (const el of list) {
      if (el.tagName === "INPUT") {
        inputs.push(el);
      }
      if (el.shadowRoot) {
        inputs = inputs.concat(getAllInputs(el.shadowRoot));
      }
    }
  } catch (e) {}
  return inputs;
}

function getActualInput(e) {
  if (!e) return null;
  const path = e.composedPath ? e.composedPath() : [e.target];
  for (const el of path) {
    if (el && el.tagName === "INPUT") return el;
    if (el && el.shadowRoot) {
      const inner = el.shadowRoot.querySelector("input");
      if (inner) return inner;
    }
    if (el && el.querySelector) {
      const inner = el.querySelector("input");
      if (inner) return inner;
    }
  }
  return null;
}

// Focus tracking with Shadow DOM composedPath
document.addEventListener("focusin", (e) => {
  const actualInput = getActualInput(e);
  if (actualInput && isAuthField(actualInput)) {
    if (activeInput !== actualInput) {
      triggerSuggestion(actualInput);
    }
  }
}, true);

// Click tracking
document.addEventListener("click", (e) => {
  const actualInput = getActualInput(e);
  if (activeDropdown && !activeDropdown.contains(e.target) && actualInput !== activeInput) {
    removeDropdown();
  }
  if (actualInput && isAuthField(actualInput)) {
    if (activeInput !== actualInput || !activeDropdown) {
      triggerSuggestion(actualInput);
    }
  }
}, true);

window.addEventListener("scroll", repositionDropdown, true);
window.addEventListener("resize", repositionDropdown);

function is2FAField(input) {
  const name = (input.name || "").toLowerCase();
  const id = (input.id || "").toLowerCase();
  const placeholder = (input.placeholder || "").toLowerCase();
  const autocomplete = (input.getAttribute("autocomplete") || "").toLowerCase();
  
  if (name.includes("zip") || name.includes("post") || name.includes("promo") || name.includes("country")) return false;
  if (id.includes("zip") || id.includes("post") || id.includes("promo") || id.includes("country")) return false;

  return name.includes("otp") || id.includes("otp") || placeholder.includes("otp")
    || name.includes("2fa") || id.includes("2fa") || placeholder.includes("2fa")
    || name.includes("totp") || id.includes("totp") || placeholder.includes("totp")
    || name.includes("mfa") || id.includes("mfa") || placeholder.includes("mfa")
    || name.includes("verification") || id.includes("verification") || placeholder.includes("verification")
    || name.includes("security_code") || id.includes("security_code") || placeholder.includes("security_code")
    || name === "code" || id === "code" || placeholder === "code"
    || autocomplete.includes("one-time-code");
}

function isSearchInput(input) {
  if (!input) return false;
  const type = (input.type || "").toLowerCase();
  const role = (input.getAttribute("role") || "").toLowerCase();
  const name = (input.name || "").toLowerCase();
  const id = (input.id || "").toLowerCase();
  const placeholder = (input.placeholder || "").toLowerCase();
  const ariaLabel = (input.getAttribute("aria-label") || "").toLowerCase();
  const className = (input.className || "").toString().toLowerCase();

  if (type === "search" || role === "search" || role === "searchbox") return true;

  const searchKeywords = ["search", "query", "filter", "find", "busqueda", "buscar", "filtrar"];
  const isExactSearchName = name === "q" || id === "q" || name === "s" || id === "s";
  if (isExactSearchName) return true;

  return searchKeywords.some(kw => name.includes(kw) || id.includes(kw) || placeholder.includes(kw) || ariaLabel.includes(kw) || className.includes(kw));
}

function isAuthField(input) {
  if (!input || input.tagName !== "INPUT") return false;

  const type = (input.type || "text").toLowerCase();
  if (["hidden", "submit", "button", "checkbox", "radio", "file", "color", "range", "date", "image", "reset"].includes(type)) {
    return false;
  }

  // 1. Immediately reject search & filter inputs
  if (isSearchInput(input)) {
    return false;
  }

  // 2. Password inputs are always auth fields
  if (type === "password") return true;

  // 3. 2FA / OTP / Verification inputs are always auth fields
  if (is2FAField(input)) return true;

  // 4. Inputs inside a form containing a password field or 2FA field
  if (input.form) {
    const formInputs = Array.from(input.form.querySelectorAll("input"));
    const hasPasswordField = formInputs.some(i => i.type === "password" || is2FAField(i));
    if (hasPasswordField) return true;
  }

  // 5. Inputs with explicit auth autocomplete attributes
  const autocomplete = (input.getAttribute("autocomplete") || "").toLowerCase();
  if (["username", "email", "current-password", "new-password", "one-time-code", "webauthn"].includes(autocomplete)) {
    return true;
  }

  const name = (input.name || "").toLowerCase();
  const id = (input.id || "").toLowerCase();
  const placeholder = (input.placeholder || "").toLowerCase();
  const ariaLabel = (input.getAttribute("aria-label") || "").toLowerCase();

  const authKeywords = ["user", "login", "signin", "sign-in", "log-in", "email", "account", "pass", "clave", "usuario", "correo", "2fa", "mfa", "otp"];
  const hasAuthAttribute = authKeywords.some(kw => name.includes(kw) || id.includes(kw) || placeholder.includes(kw) || ariaLabel.includes(kw));
  if (hasAuthAttribute) return true;

  // 6. Check if current page URL indicates an authentication flow
  const pageUrl = window.location.href.toLowerCase();
  const authUrlKeywords = ["login", "signin", "sign-in", "log-in", "auth", "account", "register", "signup", "sign-up", "password", "passcode", "session", "sso", "oauth", "2fa", "mfa", "verify", "verification"];
  return authUrlKeywords.some(kw => pageUrl.includes(kw));
}

function findInputs() {
  const allInputs = getAllInputs(document);
  const passwordInputs = allInputs.filter(i => i.type === "password");
  if (passwordInputs.length === 0) return null;
  const passwordInput = passwordInputs.find(i => i.offsetWidth > 0 || i.offsetHeight > 0) || passwordInputs[0];
  const textLike = allInputs.filter(i => i !== passwordInput && (i.type === "text" || i.type === "email" || !i.type || i.type === "username"));
  const usernameInput = textLike.find(i => i.form === passwordInput.form) || textLike[0] || null;

  return { usernameInput, passwordInput };
}

function findInputsForInput(focusedInput) {
  let passwordInput = null;
  let usernameInput = null;

  const allInputs = getAllInputs(document);

  if (focusedInput.type === "password") {
    passwordInput = focusedInput;
    const textLike = allInputs.filter(i => i !== passwordInput && (i.type === "text" || i.type === "email" || !i.type || i.type === "username"));
    usernameInput = textLike.find(i => i.form === passwordInput.form) || textLike[0] || null;
  } else {
    usernameInput = focusedInput;
    const allPasswords = allInputs.filter(i => i.type === "password");
    passwordInput = allPasswords.find(i => i.form === usernameInput.form) || allPasswords[0] || null;
  }
  return { usernameInput, passwordInput };
}

function fillField(input, value) {
  if (!input) return;
  try { input.focus(); } catch(e) {}

  const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  if (nativeInputValueSetter) {
    nativeInputValueSetter.call(input, value);
  } else {
    input.value = value;
  }

  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true }));
  input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, composed: true }));

  const parentHost = input.getRootNode ? input.getRootNode().host : null;
  if (parentHost) {
    if (nativeInputValueSetter) {
      try { nativeInputValueSetter.call(parentHost, value); } catch(e) {}
    }
    parentHost.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    parentHost.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }

  try { input.blur(); } catch(e) {}
}

function submitForm(fields) {
  const passwordInput = fields.passwordInput;
  if (!passwordInput) return;
  
  const form = passwordInput.form;
  if (form) {
    // Search for standard submit button
    const submitBtn = form.querySelector('button[type="submit"], input[type="submit"]');
    if (submitBtn) {
      submitBtn.click();
      return;
    }
    
    // Modern requestSubmit (triggers handlers/validation)
    if (typeof form.requestSubmit === 'function') {
      try {
        form.requestSubmit();
        return;
      } catch (e) {
        console.warn("requestSubmit failed, falling back to form.submit():", e);
      }
    }
    
    // Fallback to direct submit
    try {
      form.submit();
      return;
    } catch (e) {
      console.warn("form.submit() failed:", e);
    }
  }
  
  // Fallback: Send enter key on password input
  const enterEvent = new KeyboardEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true
  });
  passwordInput.dispatchEvent(enterEvent);
}

function extractDomain(urlStr) {
  if (!urlStr) return "";
  try {
    let raw = urlStr.trim().toLowerCase();
    if (!raw.startsWith("http://") && !raw.startsWith("https://")) {
      raw = "https://" + raw;
    }
    const url = new URL(raw);
    let host = url.hostname;
    if (host.startsWith("www.")) {
      host = host.substring(4);
    }
    return host;
  } catch {
    return "";
  }
}

function getThemeColors(appearance) {
  const activeId = appearance.activeThemeId || "mono-dark";
  const custom = appearance.customThemes || [];
  
  // Custom theme match
  const customTheme = custom.find(t => t.id === activeId);
  if (customTheme && customTheme.colors) {
    return customTheme.colors;
  }

  // Predefined themes match
  const predefined = {
    "mono-light": {
      bgPrimary: "#ffffff",
      bgSecondary: "#fafafa",
      bgTertiary: "#f4f4f5",
      textPrimary: "#09090b",
      textSecondary: "#27272a",
      textMuted: "#52525b",
      borderColor: "#e4e4e7",
      accent: "#09090b"
    },
    "mono-dark": {
      bgPrimary: "#09090b",
      bgSecondary: "#18181b",
      bgTertiary: "#27272a",
      textPrimary: "#ffffff",
      textSecondary: "#a1a1aa",
      textMuted: "#71717a",
      borderColor: "#27272a",
      accent: "#ffffff"
    },
    "neutron": {
      bgPrimary: "#0f0f15",
      bgSecondary: "#161622",
      bgTertiary: "#212130",
      textPrimary: "#f3f3f6",
      textSecondary: "#9c9cb4",
      textMuted: "#686880",
      borderColor: "#212130",
      accent: "#8b5cf6"
    },
    "terminal-bw": {
      bgPrimary: "#000000",
      bgSecondary: "#000000",
      bgTertiary: "#0a0a0a",
      textPrimary: "#ffffff",
      textSecondary: "#cccccc",
      textMuted: "#666666",
      borderColor: "#222222",
      accent: "#ffffff"
    },
    "caffeine": {
      bgPrimary: "#151211",
      bgSecondary: "#1e1917",
      bgTertiary: "#2a221f",
      textPrimary: "#f4ede8",
      textSecondary: "#c8b7ae",
      textMuted: "#8c776d",
      borderColor: "#2e2522",
      accent: "#d88f63"
    },
    "kanagawa": {
      bgPrimary: "#1f1f28",
      bgSecondary: "#2a2a37",
      bgTertiary: "#363646",
      textPrimary: "#dcd7ba",
      textSecondary: "#a6a69c",
      textMuted: "#727169",
      borderColor: "#2d3139",
      accent: "#7e9cd8"
    }
  };

  return predefined[activeId] || predefined["mono-dark"];
}

function getStylesForTheme(colors) {
  const isDark = colors.bgPrimary !== "#ffffff";
  const themeAccent = colors.accent || "#8b5cf6";
  const textPri = colors.textPrimary || "#ffffff";
  const textSec = colors.textSecondary || "#9ca3af";
  const border = colors.borderColor || (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)");

  return {
    container: `
      position: absolute !important;
      z-index: 2147483647 !important;
      background: ${isDark ? "rgba(13, 14, 18, 0.90)" : "rgba(255, 255, 255, 0.92)"} !important;
      backdrop-filter: blur(20px) !important;
      -webkit-backdrop-filter: blur(20px) !important;
      border: 1px solid ${border} !important;
      border-radius: 12px !important;
      box-shadow: ${isDark ? "0 16px 40px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.05)" : "0 16px 40px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(0, 0, 0, 0.02)"} !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
      color: ${textPri} !important;
      padding: 6px !important;
      box-sizing: border-box !important;
      max-height: 280px !important;
      overflow-y: auto !important;
      margin-top: 6px !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 2px !important;
      user-select: none !important;
      width: max-content !important;
      min-width: 260px !important;
      max-width: 320px !important;
    `,
    header: `
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      padding: 6px 10px 8px 10px !important;
      border-bottom: 1px solid ${isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.06)"} !important;
      margin-bottom: 4px !important;
    `,
    logoText: `
      font-size: 10px !important;
      font-weight: 700 !important;
      color: ${themeAccent} !important;
      text-transform: uppercase !important;
      letter-spacing: 1px !important;
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
    `,
    closeBtn: `
      background: transparent !important;
      border: none !important;
      color: ${isDark ? "#6b7280" : "#9ca3af"} !important;
      cursor: pointer !important;
      font-size: 11px !important;
      padding: 2px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      transition: color 0.15s ease !important;
    `,
    item: `
      display: flex !important;
      align-items: center !important;
      gap: 12px !important;
      padding: 8px 10px !important;
      border-radius: 8px !important;
      cursor: pointer !important;
      transition: all 0.2s ease !important;
      background: transparent !important;
      border: 1px solid transparent !important;
      margin: 2px 2px !important;
    `,
    itemIcon: `
      width: 32px !important;
      height: 32px !important;
      border-radius: 8px !important;
      background: ${isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)"} !important;
      border: 1px solid ${isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.06)"} !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      color: ${themeAccent} !important;
      flex-shrink: 0 !important;
      overflow: hidden !important;
    `,
    itemIconImg: `
      width: 20px !important;
      height: 20px !important;
      border-radius: 4px !important;
      display: block !important;
    `,
    itemDetails: `
      display: flex !important;
      flex-direction: column !important;
      min-width: 0 !important;
      flex: 1 !important;
    `,
    itemTitle: `
      font-size: 12.5px !important;
      font-weight: 600 !important;
      color: ${textPri} !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      text-align: left !important;
    `,
    itemUser: `
      font-size: 10.5px !important;
      color: ${textSec} !important;
      margin-top: 2px !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      text-align: left !important;
    `,
    item2FA: `
      display: flex !important;
      flex-direction: column !important;
      padding: 10px 12px !important;
      border-radius: 10px !important;
      cursor: pointer !important;
      transition: all 0.2s ease !important;
      background: ${isDark ? "rgba(255, 255, 255, 0.01)" : "rgba(0, 0, 0, 0.01)"} !important;
      border: 1px solid ${border} !important;
      margin: 4px 6px !important;
      gap: 6px !important;
    `,
    item2FAHeader: `
      display: flex !important;
      align-items: center !important;
      gap: 8px !important;
      width: 100% !important;
    `,
    item2FAText: `
      display: flex !important;
      flex-direction: column !important;
      min-width: 0 !important;
      flex: 1 !important;
      text-align: left !important;
    `,
    item2FACodeContainer: `
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      background: ${isDark ? "rgba(0, 0, 0, 0.2)" : "rgba(0, 0, 0, 0.05)"} !important;
      padding: 6px 10px !important;
      border-radius: 6px !important;
      border: 1px solid ${isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)"} !important;
    `,
    item2FACode: `
      font-size: 18px !important;
      font-weight: 700 !important;
      font-family: monospace !important;
      color: ${textPri} !important;
    `,
    item2FATimer: `
      font-size: 11px !important;
      font-weight: 600 !important;
      font-family: monospace !important;
      color: ${textSec} !important;
    `,
    footer: `
      font-size: 9px !important;
      color: ${isDark ? "#6b7280" : "#9ca3af"} !important;
      text-align: center !important;
      padding: 6px 0 4px 0 !important;
      border-top: 1px solid ${isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)"} !important;
      margin-top: 4px !important;
      letter-spacing: 0.5px !important;
    `
  };
}

function createDropdown(input, credentials, styles, colors, language, hasAliasProvider) {
  removeDropdown();
  activeInput = input;

  const isDark = colors.bgPrimary !== "#ffffff";
  const themeAccent = colors.accent || "#8b5cf6";
  const border = colors.borderColor || (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)");
  const is2FA = is2FAField(input);

  const texts = LOCALIZED_TEXTS[language] || LOCALIZED_TEXTS.es;

  const getTimerText = (seconds) => {
    switch (language) {
      case "en":
        return `Expires in ${seconds}s`;
      case "ja":
        return `残り ${seconds}秒`;
      case "zh":
        return `剩余 ${seconds}秒`;
      case "es":
      default:
        return `Expira en ${seconds}s`;
    }
  };

  const dropdown = document.createElement("div");
  dropdown.setAttribute("style", styles.container);

  const header = document.createElement("div");
  header.setAttribute("style", styles.header);

  const logo = document.createElement("span");
  logo.setAttribute("style", styles.logoText);
  logo.innerHTML = `${logoSvg} Umbra Pass`;
  logo.querySelector("svg").style.color = themeAccent;

  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("style", styles.closeBtn);
  close.innerHTML = "✕";
  close.addEventListener("click", removeDropdown);
  close.addEventListener("mouseenter", () => { close.style.color = isDark ? "#ffffff" : "#09090b"; });
  close.addEventListener("mouseleave", () => { close.style.color = isDark ? "#6b7280" : "#9ca3af"; });

  header.appendChild(logo);
  header.appendChild(close);
  dropdown.appendChild(header);

  // If in a 2FA field, only show items with 2FA
  const itemsToRender = is2FA ? credentials.filter(c => c.two_factor_secret) : credentials;

  if (itemsToRender.length === 0) {
    const emptyRow = document.createElement("div");
    emptyRow.setAttribute("style", `
      font-size: 11px !important;
      color: ${isDark ? "#71717a" : "#a1a1aa"} !important;
      text-align: center !important;
      padding: 16px 8px !important;
      font-family: sans-serif !important;
    `);
    emptyRow.textContent = is2FA ? texts.no2FASaved : texts.noLoginSaved;
    dropdown.appendChild(emptyRow);

    if (!is2FA) {
      renderPasswordOption(dropdown, input, styles, colors, language, isDark, themeAccent);
    }
    if (hasAliasProvider && !is2FA) {
      renderAliasOption(dropdown, input, styles, colors, language, isDark, themeAccent);
    }
  } else if (is2FA) {
    // Render custom 2FA layout with active timer
    const activeTimers = [];

    itemsToRender.forEach(item => {
      const row = document.createElement("div");
      row.setAttribute("style", styles.item2FA);

      const headerRow = document.createElement("div");
      headerRow.setAttribute("style", styles.item2FAHeader);

      const iconDiv = document.createElement("div");
      iconDiv.setAttribute("style", styles.itemIcon);

      if (item.favicon) {
        iconDiv.innerHTML = `<img src="${item.favicon}" style="${styles.itemIconImg}" />`;
      } else {
        iconDiv.innerHTML = fallbackSvg;
      }

      const details = document.createElement("div");
      details.setAttribute("style", styles.item2FAText);

      const title = document.createElement("span");
      title.setAttribute("style", styles.itemTitle);
      title.textContent = item.title;

      const user = document.createElement("span");
      user.setAttribute("style", styles.itemUser);
      user.textContent = item.username || "(Sin usuario)";

      details.appendChild(title);
      details.appendChild(user);

      headerRow.appendChild(iconDiv);
      headerRow.appendChild(details);
      row.appendChild(headerRow);

      const codeContainer = document.createElement("div");
      codeContainer.setAttribute("style", styles.item2FACodeContainer);

      const codeSpan = document.createElement("span");
      codeSpan.setAttribute("style", styles.item2FACode);
      codeSpan.textContent = "------";

      const timerSpan = document.createElement("span");
      timerSpan.setAttribute("style", styles.item2FATimer);
      timerSpan.textContent = "Expira --s";

      codeContainer.appendChild(codeSpan);
      codeContainer.appendChild(timerSpan);
      row.appendChild(codeContainer);

      // Hover dynamic colors
      row.addEventListener("mouseenter", () => {
        row.style.borderColor = themeAccent;
        row.style.background = isDark ? "rgba(255, 255, 255, 0.03)" : "rgba(0, 0, 0, 0.02)";
      });
      row.style.transition = "border-color 0.2s ease, background 0.2s ease";
      row.addEventListener("mouseleave", () => {
        row.style.borderColor = border;
        row.style.background = isDark ? "rgba(255, 255, 255, 0.01)" : "rgba(0, 0, 0, 0.01)";
      });

      // Recurrent execution helper for timer
      const updateRow = async () => {
        const epoch = Math.round(new Date().getTime() / 1000.0);
        const remaining = 30 - (epoch % 30);
        timerSpan.textContent = getTimerText(remaining);
        timerSpan.style.color = remaining <= 5 ? "#ef4444" : colors.textSecondary;

        const code = await generateTOTP(item.two_factor_secret);
        const spacedCode = code ? code.substring(0, 3) + " " + code.substring(3, 6) : "------";
        codeSpan.textContent = spacedCode;
      };

      updateRow();
      activeTimers.push(updateRow);

      row.addEventListener("click", async () => {
        const code = await generateTOTP(item.two_factor_secret);
        if (code) {
          fillField(input, code);
          showToastNotification(texts.autofilled);
        } else {
          showToastNotification(texts.error2FA);
        }
        removeDropdown();
      });

      dropdown.appendChild(row);
    });

    timerInterval = setInterval(() => {
      activeTimers.forEach(fn => fn());
    }, 1000);
  } else {
    // Render standard credential dropdown items
    credentials.forEach(item => {
      const row = document.createElement("div");
      row.setAttribute("style", styles.item);

      const iconDiv = document.createElement("div");
      iconDiv.setAttribute("style", styles.itemIcon);

      if (item.favicon) {
        iconDiv.innerHTML = `<img src="${item.favicon}" style="${styles.itemIconImg}" />`;
      } else {
        iconDiv.innerHTML = fallbackSvg;
      }

      const details = document.createElement("div");
      details.setAttribute("style", styles.itemDetails);

      const title = document.createElement("span");
      title.setAttribute("style", styles.itemTitle);
      title.textContent = item.title;

      const user = document.createElement("span");
      user.setAttribute("style", styles.itemUser);
      user.textContent = item.username || "(Sin usuario)";

      details.appendChild(title);
      details.appendChild(user);

      row.appendChild(iconDiv);
      row.appendChild(details);

      row.addEventListener("mouseenter", () => {
        row.style.background = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.04)";
        row.style.borderColor = themeAccent;
        const innerImg = iconDiv.querySelector("img");
        if (!innerImg) {
          iconDiv.style.color = themeAccent;
          iconDiv.style.background = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)";
        }
      });
      row.addEventListener("mouseleave", () => {
        row.style.background = "transparent";
        row.style.borderColor = "transparent";
        const innerImg = iconDiv.querySelector("img");
        if (!innerImg) {
          iconDiv.style.color = themeAccent;
          iconDiv.style.background = isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(0, 0, 0, 0.04)";
        }
      });

      row.addEventListener("click", async () => {
        const fields = findInputsForInput(input);
        if (fields) {
          if (item.username && fields.usernameInput) {
            fillField(fields.usernameInput, item.username);
          }
          if (item.password && fields.passwordInput) {
            fillField(fields.passwordInput, item.password);
          }
          
          // Generate 2FA and copy to clipboard automatically
          if (item.two_factor_secret) {
            const otp = await generateTOTP(item.two_factor_secret);
            if (otp) {
              navigator.clipboard.writeText(otp).then(() => {
                showToastNotification(texts.filledAndCopied);
              }).catch(() => {
                showToastNotification(texts.filled);
              });
            }
          } else {
            showToastNotification(texts.filled);
          }

          // Auto-submit form with a tiny delay to allow frameworks to capture state changes
          setTimeout(() => {
            submitForm(fields);
          }, 150);
        }
        removeDropdown();
      });

      dropdown.appendChild(row);
    });

    if (!is2FA) {
      renderPasswordOption(dropdown, input, styles, colors, language, isDark, themeAccent);
      if (hasAliasProvider) {
        renderAliasOption(dropdown, input, styles, colors, language, isDark, themeAccent);
      }
    }
  }

  document.body.appendChild(dropdown);
  activeDropdown = dropdown;

  repositionDropdown();
}

function renderPasswordOption(dropdown, input, styles, colors, language, isDark, themeAccent) {
  const pwdRow = document.createElement("div");
  pwdRow.setAttribute("style", styles.item);
  pwdRow.style.borderTop = isDark ? "1px solid rgba(255, 255, 255, 0.05)" : "1px solid rgba(0, 0, 0, 0.05)";

  const iconDiv = document.createElement("div");
  iconDiv.setAttribute("style", styles.itemIcon);
  iconDiv.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="${themeAccent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>`;

  const details = document.createElement("div");
  details.setAttribute("style", styles.itemDetails);

  const title = document.createElement("span");
  title.setAttribute("style", styles.itemTitle);
  title.style.color = themeAccent;
  title.textContent = language === "es" ? "Generar contraseña segura" : "Generate secure password";

  const sub = document.createElement("span");
  sub.setAttribute("style", styles.itemUser);
  sub.textContent = language === "es" ? "Crea una clave aleatoria fuerte" : "Create a strong random password";

  details.appendChild(title);
  details.appendChild(sub);

  pwdRow.appendChild(iconDiv);
  pwdRow.appendChild(details);

  pwdRow.addEventListener("mouseenter", () => {
    pwdRow.style.background = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.04)";
    pwdRow.style.borderColor = themeAccent;
  });
  pwdRow.addEventListener("mouseleave", () => {
    pwdRow.style.background = "transparent";
    pwdRow.style.borderColor = "transparent";
  });

  pwdRow.addEventListener("click", () => {
    showToastNotification(language === "es" ? "Generando contraseña segura..." : "Generating secure password...");
    chrome.runtime.sendMessage({ action: "generatePassword" }, (res) => {
      if (res && res.success && res.password) {
        const fields = findInputsForInput(input);
        const targetField = (fields && fields.passwordInput) ? fields.passwordInput : input;
        fillField(targetField, res.password);
        showToastNotification(language === "es" ? "¡Contraseña segura generada!" : "Secure password generated!");
      } else {
        showToastNotification(language === "es" ? "Error al generar contraseña" : "Failed to generate password");
      }
    });
    removeDropdown();
  });

  dropdown.appendChild(pwdRow);
}

function renderAliasOption(dropdown, input, styles, colors, language, isDark, themeAccent) {
  const aliasRow = document.createElement("div");
  aliasRow.setAttribute("style", styles.item);
  aliasRow.style.borderTop = isDark ? "1px solid rgba(255, 255, 255, 0.05)" : "1px solid rgba(0, 0, 0, 0.05)";
  
  const aliasIconDiv = document.createElement("div");
  aliasIconDiv.setAttribute("style", styles.itemIcon);
  aliasIconDiv.innerHTML = `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" stroke="${themeAccent}" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" style="width:16px;height:16px;"><circle cx="45.09" cy="43.43" r="7.48" /><circle cx="19.3" cy="43.7" r="7.48" /><line x1="7.19" y1="28.67" x2="56.81" y2="28.67" /><polygon points="47.55 28.67 15.07 28.67 25.42 12.82 38.68 12.82 47.55 28.67" /><path d="M26.66,43.7l.94-.42a11,11,0,0,1,9.07,0l.94.42" /></svg>`;
  
  const aliasDetails = document.createElement("div");
  aliasDetails.setAttribute("style", styles.itemDetails);
  
  const aliasTitle = document.createElement("span");
  aliasTitle.setAttribute("style", styles.itemTitle);
  aliasTitle.style.color = themeAccent;
  aliasTitle.textContent = language === "es" ? "Generar alias de correo" : "Generate email alias";
  
  const aliasSub = document.createElement("span");
  aliasSub.setAttribute("style", styles.itemUser);
  aliasSub.textContent = language === "es" ? "Crea una dirección enmascarada" : "Create a masked email address";
  
  aliasDetails.appendChild(aliasTitle);
  aliasDetails.appendChild(aliasSub);
  
  aliasRow.appendChild(aliasIconDiv);
  aliasRow.appendChild(aliasDetails);
  
  aliasRow.addEventListener("mouseenter", () => {
    aliasRow.style.background = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.04)";
    aliasRow.style.borderColor = themeAccent;
  });
  aliasRow.addEventListener("mouseleave", () => {
    aliasRow.style.background = "transparent";
    aliasRow.style.borderColor = "transparent";
  });
  
  aliasRow.addEventListener("click", () => {
    showToastNotification(language === "es" ? "Generando alias de correo..." : "Generating email alias...");
    chrome.runtime.sendMessage({
      action: "generateEmailAlias",
      domain: window.location.hostname
    }, (res) => {
      if (res && res.success && res.email) {
        const fields = findInputsForInput(input);
        if (fields) {
          if (fields.usernameInput) fillField(fields.usernameInput, res.email);
          if (fields.passwordInput) fillField(fields.passwordInput, res.password);
          showToastNotification(language === "es" ? "¡Alias de correo y clave generados!" : "Email alias and password generated!");
        }
      } else {
        showToastNotification(language === "es" ? "Error al generar alias: " + (res?.error || "") : "Failed to generate alias");
      }
    });
    removeDropdown();
  });
  
  dropdown.appendChild(aliasRow);
}

function removeDropdown() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  if (activeDropdown) {
    activeDropdown.remove();
    activeDropdown = null;
  }
  activeInput = null;
  pendingInput = null;
}

function repositionDropdown() {
  if (!activeDropdown || !activeInput) return;
  const rect = activeInput.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    removeDropdown();
    return;
  }
  activeDropdown.style.top = `${rect.bottom + window.scrollY + 6}px`;
  activeDropdown.style.left = `${rect.left + window.scrollX}px`;
}

function showToastNotification(message) {
  const existing = document.getElementById("umbra-toast-notification");
  if (existing) existing.remove();

  const toast = document.createElement("div");
  toast.id = "umbra-toast-notification";
  toast.setAttribute("style", `
    position: fixed !important;
    bottom: 20px !important;
    right: 20px !important;
    z-index: 2147483647 !important;
    background: rgba(18, 18, 22, 0.95) !important;
    backdrop-filter: blur(8px) !important;
    border: 1px solid rgba(255, 255, 255, 0.1) !important;
    border-radius: 8px !important;
    padding: 10px 16px !important;
    color: #ffffff !important;
    font-size: 12px !important;
    font-weight: 600 !important;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3) !important;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
    transition: opacity 0.3s ease !important;
  `);
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  }, 2500);
}

async function generateTOTP(secret) {
  try {
    const base32chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let cleanString = secret.replace(/=+$/, "").toUpperCase().replace(/\s/g, "");
    if (!cleanString) return "";
    
    let bits = "";
    for (let i = 0; i < cleanString.length; i++) {
      const val = base32chars.indexOf(cleanString.charAt(i));
      if (val === -1) return "";
      bits += val.toString(2).padStart(5, "0");
    }
    const bytes = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) {
      bytes.push(parseInt(bits.substring(i, i + 8), 2));
    }
    const secretBytes = new Uint8Array(bytes);

    const epoch = Math.round(new Date().getTime() / 1000.0);
    const timeStep = Math.floor(epoch / 30);
    
    const timeBytes = new Uint8Array(8);
    let temp = timeStep;
    for (let i = 7; i >= 0; i--) {
      timeBytes[i] = temp & 0xff;
      temp = Math.floor(temp / 256);
    }

    const cryptoKey = await window.crypto.subtle.importKey(
      "raw",
      secretBytes,
      { name: "HMAC", hash: { name: "SHA-1" } },
      false,
      ["sign"]
    );

    const signature = await window.crypto.subtle.sign(
      "HMAC",
      cryptoKey,
      timeBytes
    );
    const hmacBytes = new Uint8Array(signature);

    const offset = hmacBytes[hmacBytes.length - 1] & 0x0f;
    const codeBinary =
      ((hmacBytes[offset] & 0x7f) << 24) |
      ((hmacBytes[offset + 1] & 0xff) << 16) |
      ((hmacBytes[offset + 2] & 0xff) << 8) |
      (hmacBytes[offset + 3] & 0xff);

    const otp = (codeBinary % 1000000).toString().padStart(6, "0");
    return otp;
  } catch (err) {
    console.error("TOTP generation error:", err);
    return "";
  }
}

let activeSaveBanner = null;

function showSavePasswordBanner(username, password, appearance) {
  if (document.getElementById("umbra-save-password-banner")) return;

  const colors = getThemeColors(appearance || {});
  const isDark = colors.bgPrimary !== "#ffffff";
  const themeAccent = colors.accent || (isDark ? "#ffffff" : "#09090b");
  const textPri = colors.textPrimary || (isDark ? "#ffffff" : "#09090b");
  const textSec = colors.textSecondary || (isDark ? "#a1a1aa" : "#71717a");
  const border = colors.borderColor || (isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)");
  const styles = getStylesForTheme(colors);

  const domain = window.location.hostname;
  const lang = navigator.language && navigator.language.startsWith("es") ? "es" : "en";

  const banner = document.createElement("div");
  banner.id = "umbra-save-password-banner";

  banner.setAttribute("style", `
    ${styles.container}
    position: fixed !important;
    top: 18px !important;
    right: 18px !important;
    z-index: 2147483647 !important;
    width: 310px !important;
    max-width: 340px !important;
    margin-top: 0 !important;
    padding: 10px !important;
    animation: umbraSlideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1) !important;
  `);

  const keyframesStyle = document.createElement("style");
  keyframesStyle.textContent = `
    @keyframes umbraSlideDown {
      from { transform: translateY(-16px) scale(0.96); opacity: 0; }
      to { transform: translateY(0) scale(1); opacity: 1; }
    }
  `;
  banner.appendChild(keyframesStyle);

  const header = document.createElement("div");
  header.setAttribute("style", styles.header);

  const logo = document.createElement("span");
  logo.setAttribute("style", styles.logoText);
  logo.innerHTML = `${logoSvg} Umbra Pass`;
  if (logo.querySelector("svg")) logo.querySelector("svg").style.color = themeAccent;

  const badgeSpan = document.createElement("span");
  badgeSpan.setAttribute("style", `
    font-size: 10px !important;
    font-weight: 600 !important;
    color: ${themeAccent} !important;
    background: ${isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.05)"} !important;
    border: 1px solid ${border} !important;
    padding: 2px 7px !important;
    border-radius: 10px !important;
    margin-left: auto !important;
    margin-right: 8px !important;
  `);
  badgeSpan.textContent = lang === "es" ? "¿Guardar inicio de sesión?" : "Save login?";

  const dismissBanner = () => {
    chrome.runtime.sendMessage({ action: "clearPendingSaveCredential", domain: domain });
    if (banner.parentNode) banner.remove();
  };

  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("style", styles.closeBtn);
  close.innerHTML = "✕";
  close.addEventListener("click", dismissBanner);
  close.addEventListener("mouseenter", () => { close.style.color = isDark ? "#ffffff" : "#09090b"; });
  close.addEventListener("mouseleave", () => { close.style.color = isDark ? "#6b7280" : "#9ca3af"; });

  header.appendChild(logo);
  header.appendChild(badgeSpan);
  header.appendChild(close);
  banner.appendChild(header);

  const itemCard = document.createElement("div");
  itemCard.setAttribute("style", `
    ${styles.item}
    background: ${isDark ? "rgba(255, 255, 255, 0.03)" : "rgba(0, 0, 0, 0.02)"} !important;
    border: 1px solid ${border} !important;
    margin: 6px 2px 10px 2px !important;
    padding: 10px 12px !important;
    cursor: default !important;
  `);

  const iconDiv = document.createElement("div");
  iconDiv.setAttribute("style", styles.itemIcon);
  iconDiv.innerHTML = fallbackSvg;

  const details = document.createElement("div");
  details.setAttribute("style", styles.itemDetails);

  const title = document.createElement("span");
  title.setAttribute("style", styles.itemTitle);
  title.textContent = domain;

  const user = document.createElement("span");
  user.setAttribute("style", styles.itemUser);
  user.textContent = username || (lang === "es" ? "(Sin usuario)" : "(No username)");

  details.appendChild(title);
  details.appendChild(user);

  itemCard.appendChild(iconDiv);
  itemCard.appendChild(details);
  banner.appendChild(itemCard);

  const btnContainer = document.createElement("div");
  btnContainer.setAttribute("style", "display: flex !important; gap: 8px !important; justify-content: flex-end !important; padding: 2px 2px 4px 2px !important;");

  const neverBtn = document.createElement("button");
  neverBtn.type = "button";
  neverBtn.setAttribute("style", `
    background: ${isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.05)"} !important;
    border: 1px solid ${border} !important;
    color: ${textSec} !important;
    padding: 6px 12px !important;
    border-radius: 8px !important;
    font-size: 11.5px !important;
    font-weight: 600 !important;
    cursor: pointer !important;
    transition: all 0.2s ease !important;
    font-family: inherit !important;
  `);
  neverBtn.textContent = lang === "es" ? "Descartar" : "Ignore";
  neverBtn.onmouseenter = () => {
    neverBtn.style.background = isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.08)";
    neverBtn.style.color = textPri;
  };
  neverBtn.onmouseleave = () => {
    neverBtn.style.background = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.05)";
    neverBtn.style.color = textSec;
  };
  neverBtn.onclick = dismissBanner;

  const isWhiteAccent = themeAccent.toLowerCase() === "#ffffff" || themeAccent.toLowerCase() === "#fff";
  const saveBtnTextColor = isWhiteAccent ? "#09090b" : "#ffffff";

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.setAttribute("style", `
    background: ${themeAccent} !important;
    border: 1px solid ${themeAccent} !important;
    color: ${saveBtnTextColor} !important;
    padding: 6px 14px !important;
    border-radius: 8px !important;
    font-size: 11.5px !important;
    font-weight: 600 !important;
    cursor: pointer !important;
    box-shadow: 0 4px 12px ${isWhiteAccent ? "rgba(255,255,255,0.2)" : themeAccent + "44"} !important;
    transition: all 0.2s ease !important;
    font-family: inherit !important;
  `);
  saveBtn.textContent = lang === "es" ? "Guardar" : "Save";
  saveBtn.onmouseenter = () => {
    saveBtn.style.transform = "translateY(-1px)";
    saveBtn.style.opacity = "0.9";
  };
  saveBtn.onmouseleave = () => {
    saveBtn.style.transform = "translateY(0)";
    saveBtn.style.opacity = "1";
  };
  saveBtn.onclick = () => {
    chrome.runtime.sendMessage({
      action: "saveCredential",
      domain: domain,
      username: username,
      password: password
    }, (res) => {
      if (res && res.success) {
        showToastNotification(lang === "es" ? "¡Inicio de sesión guardado en Umbra Pass!" : "Login saved in Umbra Pass!");
      } else {
        showToastNotification(lang === "es" ? "Error al guardar inicio de sesión" : "Failed to save login");
      }
    });
    dismissBanner();
  };

  btnContainer.appendChild(neverBtn);
  btnContainer.appendChild(saveBtn);
  banner.appendChild(btnContainer);

  const footer = document.createElement("div");
  footer.setAttribute("style", styles.footer);
  footer.textContent = "UMBRA PASS ENCRYPTION V1.0";
  banner.appendChild(footer);

  document.body.appendChild(banner);
  activeSaveBanner = banner;

  setTimeout(() => {
    if (activeSaveBanner === banner) dismissBanner();
  }, 18000);
}

function checkAndPromptSave(targetContainer) {
  const root = targetContainer || document;
  let passwordInput = root.querySelector ? root.querySelector('input[type="password"]') : null;
  let usernameInput = root.querySelector ? root.querySelector('input[type="email"], input[type="text"], input[name*="user"], input[name*="login"], input[name*="email"]') : null;

  if (!passwordInput) {
    const pInputs = Array.from(document.querySelectorAll('input[type="password"]'));
    passwordInput = pInputs.find(i => i.value && i.value.length >= 3);
  }
  if (!usernameInput && passwordInput) {
    const allTextInputs = Array.from(document.querySelectorAll('input[type="email"], input[type="text"]'));
    usernameInput = allTextInputs.find(i => i.value && i !== passwordInput);
  }

  if (!passwordInput || !passwordInput.value) return;

  const passwordVal = passwordInput.value;
  const usernameVal = usernameInput ? usernameInput.value : "";
  const domain = window.location.hostname;

  if (passwordVal.length < 3) return;

  chrome.runtime.sendMessage({ action: "getCredentials", domain: domain }, (res) => {
    if (chrome.runtime.lastError || !res || res.error) return;
    const creds = res.credentials || [];
    const exists = creds.some(c => (c.username || "").toLowerCase() === usernameVal.toLowerCase() && c.password === passwordVal);
    if (!exists) {
      chrome.runtime.sendMessage({
        action: "setPendingSaveCredential",
        credential: { domain: domain, username: usernameVal, password: passwordVal }
      });
      setTimeout(() => {
        showSavePasswordBanner(usernameVal, passwordVal, res.appearance || {});
      }, 300);
    }
  });
}

function checkPendingSaveOnLoad() {
  const domain = window.location.hostname;
  chrome.runtime.sendMessage({ action: "getPendingSaveCredential", domain: domain }, (res) => {
    if (chrome.runtime.lastError || !res || !res.pending) return;
    const pending = res.pending;
    if (pending && pending.password) {
      setTimeout(() => {
        showSavePasswordBanner(pending.username, pending.password, res.appearance || {});
      }, 600);
    }
  });
}

checkPendingSaveOnLoad();

document.addEventListener("submit", (e) => {
  checkAndPromptSave(e.target);
}, true);

document.addEventListener("click", (e) => {
  const target = e.target;
  if (!target) return;
  const isSubmitBtn = target.type === "submit" || (target.tagName === "BUTTON" && /log\s*in|sign\s*in|submit|register|crear|iniciar|continuar|siguiente|guardar|acceder/i.test(target.textContent || ""));
  if (isSubmitBtn) {
    const form = target.closest("form") || document;
    checkAndPromptSave(form);
  }
}, true);

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") {
    const form = e.target.closest("form") || document;
    checkAndPromptSave(form);
  }
}, true);
