import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { invoke as originalInvokeTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./App.css";
import Ferrofluid from "./Ferrofluid";
import FaultyTerminal from "./FaultyTerminal";
import Iridescence from "./Iridescence";
import Galaxy from "./Galaxy";
import Dither from "./Dither";
import LiquidChrome from "./LiquidChrome";

const isExtension = typeof window !== "undefined" && !(window as any).__TAURI_INTERNALS__;

const extensionInvoke = async <T,>(cmd: string, args?: any): Promise<T> => {
  return new Promise((resolve, reject) => {
    const winChrome = (window as any).chrome;
    if (typeof winChrome !== "undefined" && winChrome.storage && winChrome.storage.local) {
      winChrome.storage.local.get(["umbrakey_extension_token"], async (data: any) => {
        const token = data.umbrakey_extension_token || "";
        try {
          const res = await fetch("http://127.0.0.1:28228/api/invoke", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${token}`
            },
            body: JSON.stringify({ cmd, args })
          });
          if (res.status === 200) {
            const json = await res.json();
            resolve(json.result as T);
          } else {
            const errJson = await res.json().catch(() => ({ error: "Ocurrió un error al ejecutar el comando." }));
            reject(new Error(errJson.error || "Execution failed"));
          }
        } catch (err: any) {
          reject(new Error("Servidor Umbra desconectado: " + err.message));
        }
      });
    } else {
      reject(new Error("Storage no disponible"));
    }
  });
};

const originalInvoke = async <T,>(cmd: string, args?: any): Promise<T> => {
  if (isExtension) {
    let targetCmd = cmd;
    if (cmd === "unlock_db") {
      targetCmd = "unlock_db_extension";
    } else if (cmd === "lock_db") {
      targetCmd = "lock_db_extension";
    } else if (cmd === "import_items_json") {
      targetCmd = "import_items_json_extension";
    }
    return extensionInvoke<T>(targetCmd, args);
  }
  return originalInvokeTauri<T>(cmd, args);
};

// In-memory session key for transient RAM encryption of sensitive fields
const SESSION_KEY = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));

export const encryptRAM = (val: string | undefined | null): string => {
  if (!val) return "";
  const bytes = new TextEncoder().encode(val);
  const enc = bytes.map((b, i) => b ^ SESSION_KEY[i % SESSION_KEY.length]);
  return "RAM_ENC:" + btoa(String.fromCharCode(...enc));
};

export const decryptRAM = (val: string | undefined | null): string => {
  if (!val) return "";
  try {
    const bin = atob(val);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i) ^ SESSION_KEY[i % SESSION_KEY.length];
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
};

export const dec = (val: string | undefined | null): string => {
  if (!val) return "";
  if (val.startsWith("RAM_ENC:")) {
    return decryptRAM(val.substring(8));
  }
  return val;
};

import { Language, LANGUAGES, TRANSLATIONS } from "./translations";
import { exportVault, parseImportFile } from "./importerExporter";
import { DECOY_28_ITEMS, detectPhishingDomain } from "./duressDecoys";
import { fuzzySearchMatch, formatFileSize, generateQrSvgDataUrl } from "./communityFeatures";
import { auditVaultHealth, checkPwnedPassword } from "./securityHealth";

const StaticMediaPreview: React.FC<{ src: string; alt?: string; style?: React.CSSProperties }> = ({ src, alt, style }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [useFallbackImg, setUseFallbackImg] = useState<boolean>(false);

  useEffect(() => {
    const isGif = src.toLowerCase().includes(".gif") || src.startsWith("data:image/gif");
    if (!isGif) {
      setUseFallbackImg(true);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let isMounted = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!isMounted) return;
      canvas.width = img.naturalWidth || 200;
      canvas.height = img.naturalHeight || 120;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.onerror = () => {
      if (isMounted) setUseFallbackImg(true);
    };
    img.src = src;

    return () => {
      isMounted = false;
    };
  }, [src]);

  if (useFallbackImg) {
    return (
      <img
        src={src}
        alt={alt || "Media Preview"}
        style={{ width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none", ...style }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      style={{ width: "100%", height: "100%", objectFit: "cover", pointerEvents: "none", ...style }}
    />
  );
};

const DeferredShaderPreview = ({ children, fallbackStyle }: { children: React.ReactNode; fallbackStyle?: string }) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 120);
    return () => clearTimeout(timer);
  }, []);

  if (!ready) {
    return <div style={{ width: "100%", height: "100%", background: fallbackStyle || "var(--bg-tertiary)" }} />;
  }

  return <>{children}</>;
};



export interface AttachmentEntry {
  id: string;
  name: string;
  size: number;
  type: string;
  data_base64: string;
}

export interface AccessLogEntry {
  timestamp: string;
  action: string;
}

// Interface for Password History entries
interface PasswordHistoryEntry {
  password: string;
  updated_at: string;
}

// Interface for 2FA Backup Code entries
interface BackupCodeEntry {
  code: string;
  used: boolean;
}

// Interface for Password items
export interface PasswordItem {
  id: string;
  title: string;
  category: string; // 'login' | 'card' | 'note' | 'passkey' | 'api'
  username?: string;
  password?: string;
  url?: string;
  notes?: string;
  two_factor_secret?: string;
  custom_icon?: string;
  vault_id?: string;
  deleted_at?: string;
  passkey_credential_id?: string;
  passkey_private_key?: string;
  passkey_user_handle?: string;
  passkey_relying_party?: string;
  password_history?: PasswordHistoryEntry[];
  backup_codes?: BackupCodeEntry[];
  is_subscription?: boolean;
  subscription_cost?: number;
  subscription_cycle?: string; // 'monthly' | 'yearly'
  subscription_renewal_date?: string;
  is_alias_email?: boolean;
  alias_id?: string;
  alias_provider?: string;
  alias_status?: string;
  is_pinned?: boolean;
  is_favorite?: boolean;
  custom_order?: number;
  is_honeytoken?: boolean;
  tags?: string[];
  attachments?: AttachmentEntry[];
  access_logs?: AccessLogEntry[];
  crypto_network?: string;
  crypto_seed_phrase?: string;
  crypto_private_key?: string;
  crypto_public_address?: string;
  crypto_derivation_path?: string;
  created_at: string;
  updated_at: string;
}

export const obfuscateItem = (item: PasswordItem): PasswordItem => {
  return {
    ...item,
    password: item.password ? encryptRAM(dec(item.password)) : item.password,
    notes: item.notes ? encryptRAM(dec(item.notes)) : item.notes,
    two_factor_secret: item.two_factor_secret ? encryptRAM(dec(item.two_factor_secret)) : item.two_factor_secret,
    passkey_private_key: item.passkey_private_key ? encryptRAM(dec(item.passkey_private_key)) : item.passkey_private_key,
    crypto_seed_phrase: item.crypto_seed_phrase ? encryptRAM(dec(item.crypto_seed_phrase)) : item.crypto_seed_phrase,
    crypto_private_key: item.crypto_private_key ? encryptRAM(dec(item.crypto_private_key)) : item.crypto_private_key,
    password_history: item.password_history?.map(h => ({
      ...h,
      password: h.password ? encryptRAM(dec(h.password)) : h.password
    })),
    backup_codes: item.backup_codes?.map(b => ({
      ...b,
      code: b.code ? encryptRAM(dec(b.code)) : b.code
    }))
  };
};

export const deobfuscateItem = (item: PasswordItem): PasswordItem => {
  return {
    ...item,
    password: item.password ? dec(item.password) : item.password,
    notes: item.notes ? dec(item.notes) : item.notes,
    two_factor_secret: item.two_factor_secret ? dec(item.two_factor_secret) : item.two_factor_secret,
    passkey_private_key: item.passkey_private_key ? dec(item.passkey_private_key) : item.passkey_private_key,
    crypto_seed_phrase: item.crypto_seed_phrase ? dec(item.crypto_seed_phrase) : item.crypto_seed_phrase,
    crypto_private_key: item.crypto_private_key ? dec(item.crypto_private_key) : item.crypto_private_key,
    password_history: item.password_history?.map(h => ({
      ...h,
      password: h.password ? dec(h.password) : h.password
    })),
    backup_codes: item.backup_codes?.map(b => ({
      ...b,
      code: b.code ? dec(b.code) : b.code
    }))
  };
};

// Shadow wrapper to transparently intercept database read/writes for RAM obfuscation
const invoke = async <T,>(cmd: string, args?: any): Promise<T> => {
  if (cmd === "save_items" && args && Array.isArray(args.items)) {
    const cleanItems = args.items.map((it: any) => deobfuscateItem(it as PasswordItem));
    return originalInvoke<T>(cmd, { ...args, items: cleanItems });
  }
  const res = await originalInvoke<any>(cmd, args);
  if ((cmd === "get_items" || cmd === "unlock_db" || cmd === "recover_db") && Array.isArray(res)) {
    return res.map(obfuscateItem) as unknown as T;
  }
  return res as T;
};

interface Vault {
  id: string;
  name: string;
  icon: string;
  color: string;
  created_at: string;
}

interface ConfirmModalState {
  isOpen: boolean;
  title?: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  isDanger?: boolean;
  onConfirm: () => void;
}

interface Theme {
  id: string;
  name: string;
  isDark: boolean;
  colors: {
    bgPrimary: string;
    bgSecondary: string;
    bgTertiary: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    borderColor: string;
    borderFocus: string;
    accent: string;
    accentGradient?: string;
    btnText?: string;
  };
}

const PREDEFINED_THEMES: Theme[] = [
  {
    id: "mono-light",
    name: "Umbra Claro (Minimalist)",
    isDark: false,
    colors: {
      bgPrimary: "#ffffff",
      bgSecondary: "#fafafa",
      bgTertiary: "#f4f4f5",
      textPrimary: "#09090b",
      textSecondary: "#27272a",
      textMuted: "#52525b",
      borderColor: "#e4e4e7",
      borderFocus: "#09090b",
      accent: "#09090b",
      accentGradient: "linear-gradient(135deg, #09090b 0%, #27272a 100%)",
      btnText: "#ffffff"
    }
  },
  {
    id: "mono-dark",
    name: "Umbra Oscuro (Defecto)",
    isDark: true,
    colors: {
      bgPrimary: "#09090b",
      bgSecondary: "#18181b",
      bgTertiary: "#27272a",
      textPrimary: "#ffffff",
      textSecondary: "#a1a1aa",
      textMuted: "#71717a",
      borderColor: "#27272a",
      borderFocus: "#ffffff",
      accent: "#ffffff",
      accentGradient: "linear-gradient(135deg, #ffffff 0%, #a1a1aa 100%)",
      btnText: "#09090b"
    }
  },
  {
    id: "neutron",
    name: "Neutron",
    isDark: true,
    colors: {
      bgPrimary: "#0f0f15",
      bgSecondary: "#161622",
      bgTertiary: "#212130",
      textPrimary: "#f3f3f6",
      textSecondary: "#9c9cb4",
      textMuted: "#686880",
      borderColor: "#212130",
      borderFocus: "#a970ff",
      accent: "#8b5cf6",
      accentGradient: "linear-gradient(135deg, #a970ff 0%, #8b5cf6 100%)",
      btnText: "#ffffff"
    }
  },
  {
    id: "terminal-bw",
    name: "Terminal B&N (Negro Puro)",
    isDark: true,
    colors: {
      bgPrimary: "#000000",
      bgSecondary: "#000000",
      bgTertiary: "#0a0a0a",
      textPrimary: "#ffffff",
      textSecondary: "#cccccc",
      textMuted: "#666666",
      borderColor: "#222222",
      borderFocus: "#ffffff",
      accent: "#ffffff",
      accentGradient: "linear-gradient(135deg, #ffffff 0%, #888888 100%)",
      btnText: "#09090b"
    }
  },
  {
    id: "caffeine",
    name: "Caffeine (Warm Espresso)",
    isDark: true,
    colors: {
      bgPrimary: "#151211",
      bgSecondary: "#1e1917",
      bgTertiary: "#2a221f",
      textPrimary: "#f4ede8",
      textSecondary: "#c8b7ae",
      textMuted: "#8c776d",
      borderColor: "#2e2522",
      borderFocus: "#d88f63",
      accent: "#d88f63",
      accentGradient: "linear-gradient(135deg, #d88f63 0%, #b26c3f 100%)",
      btnText: "#09090b"
    }
  },
  {
    id: "kanagawa",
    name: "Kanagawa (Sea & Dragon)",
    isDark: true,
    colors: {
      bgPrimary: "#1f1f28",
      bgSecondary: "#2a2a37",
      bgTertiary: "#363646",
      textPrimary: "#dcd7ba",
      textSecondary: "#a6a69c",
      textMuted: "#727169",
      borderColor: "#2d3139",
      borderFocus: "#7e9cd8",
      accent: "#7e9cd8",
      accentGradient: "linear-gradient(135deg, #7e9cd8 0%, #957fb8 100%)",
      btnText: "#ffffff"
    }
  },
  {
    id: "gruvbox",
    name: "Gruvbox (Warm Retro)",
    isDark: true,
    colors: {
      bgPrimary: "#282828",
      bgSecondary: "#3c3836",
      bgTertiary: "#504945",
      textPrimary: "#fbf1c7",
      textSecondary: "#bdae93",
      textMuted: "#928374",
      borderColor: "#504945",
      borderFocus: "#fe8019",
      accent: "#fabd2f",
      accentGradient: "linear-gradient(135deg, #fabd2f 0%, #fe8019 100%)",
      btnText: "#09090b"
    }
  },
  {
    id: "dracula",
    name: "Dracula (Cyber Neon)",
    isDark: true,
    colors: {
      bgPrimary: "#282a36",
      bgSecondary: "#1e1f29",
      bgTertiary: "#44475a",
      textPrimary: "#f8f8f2",
      textSecondary: "#6272a4",
      textMuted: "#44475a",
      borderColor: "#44475a",
      borderFocus: "#bd93f9",
      accent: "#ff79c6",
      accentGradient: "linear-gradient(135deg, #bd93f9 0%, #ff79c6 100%)",
      btnText: "#ffffff"
    }
  },
  {
    id: "claude-code",
    name: "Claude Code (Terminal)",
    isDark: true,
    colors: {
      bgPrimary: "#0b0b0d",
      bgSecondary: "#161619",
      bgTertiary: "#222226",
      textPrimary: "#f3ebe1",
      textSecondary: "#b5a89a",
      textMuted: "#706960",
      borderColor: "#2c2c30",
      borderFocus: "#cc785c",
      accent: "#cc785c",
      accentGradient: "linear-gradient(135deg, #cc785c 0%, #e57b54 100%)",
      btnText: "#ffffff"
    }
  }
];

const FONT_OPTIONS = [
  { name: "Manrope", family: "Manrope" },
  { name: "Inter", family: "Inter" },
  { name: "Plus Jakarta Sans", family: "Plus+Jakarta+Sans" },
  { name: "Space Grotesk", family: "Space+Grotesk" },
  { name: "Sora", family: "Sora" },
  { name: "DM Sans", family: "DM+Sans" },
  { name: "Outfit", family: "Outfit" },
  { name: "Poppins", family: "Poppins" },
  { name: "Nunito", family: "Nunito" },
  { name: "Raleway", family: "Raleway" },
  { name: "Montserrat", family: "Montserrat" },
  { name: "Quicksand", family: "Quicksand" },
  { name: "Rubik", family: "Rubik" },
  { name: "Work Sans", family: "Work+Sans" },
  { name: "Urbanist", family: "Urbanist" },
  { name: "Albert Sans", family: "Albert+Sans" },
  { name: "Figtree", family: "Figtree" },
  { name: "Lexend", family: "Lexend" },
  { name: "Red Hat Display", family: "Red+Hat+Display" },
  { name: "Bricolage Grotesque", family: "Bricolage+Grotesque" },
  { name: "Gabarito", family: "Gabarito" },
  { name: "Instrument Sans", family: "Instrument+Sans" },
  { name: "Karla", family: "Karla" },
  { name: "Nunito Sans", family: "Nunito+Sans" },
  { name: "Wix Madefor Display", family: "Wix+Madefor+Display" }
];

// Custom Dropdown Component
interface SelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  style?: React.CSSProperties;
}

const CustomSelect = ({ options, value, onChange, width = "220px", style }: {
  options: SelectOption[];
  value: string;
  onChange: (val: string) => void;
  width?: string;
  style?: React.CSSProperties;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = options.find(o => o.value === value && !o.disabled);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    if (isOpen && listRef.current) {
      const activeEl = listRef.current.querySelector(".cselect-option.active");
      if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen]);

  return (
    <div className={`cselect ${isOpen ? "open" : ""}`} ref={ref} style={{ width, ...style }}>
      <div className="cselect-trigger" onClick={() => setIsOpen(!isOpen)}>
        <span className="cselect-value" style={selected?.style}>
          {selected?.icon && (
            <span className="cselect-icon-wrapper">
              {selected.icon}
            </span>
          )}
          <span>{selected?.label || "Seleccionar..."}</span>
        </span>
        <svg className="cselect-arrow" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
      </div>
      {isOpen && (
        <div className="cselect-dropdown" ref={listRef}>
          {options.map((opt, i) => (
            opt.disabled ? (
              <div key={i} className="cselect-divider">{opt.label}</div>
            ) : (
              <div
                key={opt.value}
                className={`cselect-option ${opt.value === value ? "active" : ""}`}
                style={{ display: "flex", alignItems: "center", gap: "8px", ...opt.style }}
                onClick={() => {
                  onChange(opt.value);
                  setIsOpen(false);
                }}
              >
                {opt.icon && (
                  <span className="cselect-icon-wrapper">
                    {opt.icon}
                  </span>
                )}
                <span style={{ flex: 1 }}>{opt.label}</span>
                {opt.value === value && (
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
                )}
              </div>
            )
          ))}
        </div>
      )}
    </div>
  );
};

// Custom Tailored SVG Icons
const IconPalette = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.92 0 1.7-.6 1.95-1.55.25-.95-.14-1.95-.95-2.45-.62-.38-.97-1.12-.83-1.85.14-.73.74-1.28 1.48-1.28H16c3.31 0 6-2.69 6-6 0-4.97-4.48-9-10-9z"/></svg>
);
const IconLock = ({ style, className }: { style?: React.CSSProperties; className?: string } = {}) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: "1em", height: "1em", flexShrink: 0, ...style }} className={className}><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></svg>
);
const IconUnlock = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" /></svg>
);
const IconSearch = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
);

const IconPlus = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14" /><path d="M12 5v14" /></svg>
);
const IconCopy = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></svg>
);
const IconCheck = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
);
const IconEye = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" /></svg>
);
const IconEyeOff = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" /><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" /><path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" /><line x1="2" x2="22" y1="2" y2="22" /></svg>
);
const IconTrash = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></svg>
);
const IconEdit = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
);
const IconSettings = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
);
const IconShield = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /></svg>
);
const IconCard = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="14" x="2" y="5" rx="2" /><line x1="2" x2="22" y1="10" y2="10" /></svg>
);
const IconNote = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z" /><polyline points="14 2 14 8 20 8" /></svg>
);
const IconGlobe = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="2" x2="22" y1="12" y2="12" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></svg>
);
const IconMail = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" /><polyline points="22,6 12,13 2,6" /></svg>
);
const IconMask = () => (
  <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="45.09" cy="43.43" r="7.48" />
    <circle cx="19.3" cy="43.7" r="7.48" />
    <line x1="7.19" y1="28.67" x2="56.81" y2="28.67" />
    <polygon points="47.55 28.67 15.07 28.67 25.42 12.82 38.68 12.82 47.55 28.67" />
    <path d="M26.66,43.7l.94-.42a11,11,0,0,1,9.07,0l.94.42" />
  </svg>
);
const IconUser = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>
);
const IconLogOut = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" x2="9" y1="12" y2="12" /></svg>
);
const IconDownload = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" x2="12" y1="15" y2="3" /></svg>
);
const IconUpload = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" x2="12" y1="3" y2="15" /></svg>
);
const IconKey = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4" /></svg>
);
const IconBriefcase = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="14" x="2" y="7" rx="2" ry="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>
);
const IconActivity = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
);
const IconCheckCircle = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
);
const IconAlertCircle = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>
);
const IconWallet = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-3"/><path d="M18 12h.01"/><rect width="8" height="6" x="14" y="9" rx="1"/></svg>
);
const IconQrCode = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/></svg>
);
const IconFolder = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2z"/></svg>
);
const IconHome = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
);
const IconStar = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
);
const IconPin = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="17" x2="12" y2="22" /><path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z" /></svg>
);
const IconCode = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></svg>
);
const IconShieldAlert = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
);
const IconInfo = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
);
const IconLightbulb = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1.3.5 2.6 1.5 3.5.8.8 1.3 1.5 1.5 2.5" /><path d="M9 18h6" /><path d="M10 22h4" /></svg>
);
const IconClose = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
);

const VAULT_ICONS = [
  { id: "user", label: "Usuario", icon: <IconUser /> },
  { id: "briefcase", label: "Trabajo", icon: <IconBriefcase /> },
  { id: "card", label: "Finanzas", icon: <IconCard /> },
  { id: "lock", label: "Privado", icon: <IconLock /> },
  { id: "folder", label: "Carpeta", icon: <IconFolder /> },
  { id: "key", label: "Claves", icon: <IconKey /> },
  { id: "home", label: "Hogar", icon: <IconHome /> },
  { id: "star", label: "Favorito", icon: <IconStar /> },
  { id: "globe", label: "Web", icon: <IconGlobe /> }
];

const VAULT_PRESET_COLORS = [
  "#8b5cf6",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#ec4899",
  "#06b6d4",
  "#6366f1",
  "#14b8a6",
  "#f97316"
];

const renderVaultIcon = (iconName: string | undefined) => {
  switch (iconName) {
    case "user": return <IconUser />;
    case "briefcase": return <IconBriefcase />;
    case "card": return <IconCard />;
    case "lock": return <IconLock />;
    case "folder": return <IconFolder />;
    case "key": return <IconKey />;
    case "home": return <IconHome />;
    case "star": return <IconStar />;
    case "globe": return <IconGlobe />;
    default: return <IconFolder />;
  }
};

function getDomain(url: string | undefined): string {
  if (!url) return "";
  let hostname = url.trim();
  if (!/^https?:\/\//i.test(hostname)) {
    hostname = 'https://' + hostname;
  }
  try {
    const parsed = new URL(hostname);
    return parsed.hostname.replace('www.', '');
  } catch {
    return hostname.replace('https://', '').replace('http://', '').replace('www.', '').split('/')[0];
  }
}

function formatDateForProton(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    const day = d.getDate();
    const months = ["ene.", "feb.", "mar.", "abr.", "may.", "jun.", "jul.", "ago.", "sep.", "oct.", "nov.", "dic."];
    const month = months[d.getMonth()];
    const year = d.getFullYear();
    const hours = d.getHours().toString().padStart(2, '0');
    const minutes = d.getMinutes().toString().padStart(2, '0');
    return `${day} ${month} ${year}, ${hours}:${minutes}`;
  } catch {
    return dateStr;
  }
}

async function generateTOTP(secretStr: string): Promise<string> {
  try {
    const base32chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let cleanString = secretStr.replace(/=+$/, "").toUpperCase().replace(/\s/g, "");
    if (!cleanString) return "";
    
    let bits = "";
    for (let i = 0; i < cleanString.length; i++) {
      const val = base32chars.indexOf(cleanString.charAt(i));
      if (val === -1) return "Inválido";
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

    let otp = (codeBinary % 1000000).toString();
    return otp.padStart(6, "0");
  } catch (err) {
    console.error("TOTP generation error:", err);
    return "Error";
  }
}

// PIN Cryptographic Helpers using Web Crypto API
async function derivePinKey(pin: string, salt: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(pin),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
  return await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(salt),
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptMasterPasswordWithPin(masterPass: string, pin: string): Promise<{ ciphertext: string; nonce: string; salt: string }> {
  const enc = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const nonce = window.crypto.getRandomValues(new Uint8Array(12));
  const saltStr = Array.from(salt).map(b => b.toString(16).padStart(2, '0')).join('');
  const nonceStr = Array.from(nonce).map(b => b.toString(16).padStart(2, '0')).join('');

  const key = await derivePinKey(pin, saltStr);
  const encryptedBuf = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    enc.encode(masterPass)
  );

  const ciphertextStr = btoa(String.fromCharCode(...new Uint8Array(encryptedBuf)));
  return { ciphertext: ciphertextStr, nonce: nonceStr, salt: saltStr };
}

async function decryptMasterPasswordWithPin(pin: string, ciphertext: string, nonceHex: string, saltHex: string): Promise<string> {
  const nonce = new Uint8Array(nonceHex.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16)));
  const key = await derivePinKey(pin, saltHex);
  const encryptedBytes = Uint8Array.from(atob(ciphertext), c => c.charCodeAt(0));

  const decryptedBuf = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce },
    key,
    encryptedBytes
  );

  return new TextDecoder().decode(decryptedBuf);
}

function App() {
  // App Authentication and Initial States
  const [dbExists, setDbExists] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [extensionTokenSet, setExtensionTokenSet] = useState<boolean>(true);

  

  useEffect(() => {
    if (isExtension) {
      document.body.classList.add("is-extension-body");
      const winChrome = (window as any).chrome;
      if (winChrome && winChrome.storage) {
        winChrome.storage.local.get(["umbrakey_extension_token"], (data: any) => {
          if (!data.umbrakey_extension_token) {
            setExtensionTokenSet(false);
          }
        });
      }
    }
  }, []);
  
  // Input fields for auth
  const [masterPassword, setMasterPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [showAuthPass, setShowAuthPass] = useState<boolean>(false);
  const [showPinPass, setShowPinPass] = useState<boolean>(false);

  // Recovery System States
  const [generatedRecoveryKey, setGeneratedRecoveryKey] = useState<string | null>(null);
  const [showRecoveryScreen, setShowRecoveryScreen] = useState<boolean>(false);
  const [recoveryInputKey, setRecoveryInputKey] = useState<string>("");
  const [recoverySuccess, setRecoverySuccess] = useState<boolean>(false);
  const [newMasterPassword, setNewMasterPassword] = useState<string>("");
  const [newConfirmPassword, setNewConfirmPassword] = useState<string>("");

  // Inline Generator States
  const [showInlineGen, setShowInlineGen] = useState<boolean>(false);
  const [inlineLen, setInlineLen] = useState<number>(16);
  const [inlineUpper, setInlineUpper] = useState<boolean>(true);
  const [inlineLower, setInlineLower] = useState<boolean>(true);
  const [inlineDigits, setInlineDigits] = useState<boolean>(true);
  const [inlineSymbols, setInlineSymbols] = useState<boolean>(true);
  const [inlineType, setInlineType] = useState<"random" | "passphrase">("random");
  const [inlineWordsCount, setInlineWordsCount] = useState<number>(4);
  const [inlinePass, setInlinePass] = useState<string>("");

  // Resize window for extension popup
  useEffect(() => {
    if (isExtension) {
      document.body.style.width = "800px";
      document.body.style.height = "600px";
      document.body.style.margin = "0";
      document.body.style.overflow = "hidden";
      
      const htmlEl = document.documentElement;
      if (htmlEl) {
        htmlEl.style.width = "800px";
        htmlEl.style.height = "600px";
        htmlEl.style.margin = "0";
        htmlEl.style.overflow = "hidden";
      }
    }
  }, []);

  // Simple word list for memorizable passphrase generation
  const wordList = useMemo(() => [
    "mesa", "casa", "arbol", "nube", "cielo", "rojo", "verde", "perro", "gato", "libro", 
    "luz", "viento", "mar", "tierra", "flor", "puerta", "fuego", "agua", "piedra", "plata",
    "nieve", "sol", "luna", "rio", "monte", "valle", "bosque", "selva", "arena", "roca",
    "hoja", "raiz", "fruto", "trigo", "pan", "leche", "miel", "fruta", "nuez", "trigo",
    "hierro", "acero", "madera", "cristal", "papel", "cuero", "lana", "seda", "hilo", "nudo"
  ], []);

  const generateInlinePassword = useCallback(() => {
    if (inlineType === "passphrase") {
      const words: string[] = [];
      for (let i = 0; i < inlineWordsCount; i++) {
        const randomWord = wordList[Math.floor(Math.random() * wordList.length)];
        words.push(randomWord);
      }
      setInlinePass(words.join("-"));
    } else {
      let charset = "";
      if (inlineUpper) charset += "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      if (inlineLower) charset += "abcdefghijklmnopqrstuvwxyz";
      if (inlineDigits) charset += "0123456789";
      if (inlineSymbols) charset += "!@#$%^&*()_+-=[]{}|;:,.<>?";
      
      if (!charset) {
        setInlinePass("");
        return;
      }
      
      let result = "";
      for (let i = 0; i < inlineLen; i++) {
        result += charset.charAt(Math.floor(Math.random() * charset.length));
      }
      setInlinePass(result);
    }
  }, [inlineLen, inlineUpper, inlineLower, inlineDigits, inlineSymbols, inlineType, inlineWordsCount, wordList]);

  useEffect(() => {
    if (showInlineGen) {
      generateInlinePassword();
    }
  }, [inlineLen, inlineUpper, inlineLower, inlineDigits, inlineSymbols, inlineType, inlineWordsCount, showInlineGen, generateInlinePassword]);

  // Main Database State
  const [items, setItems] = useState<PasswordItem[]>([]);
  const [selectedItem, setSelectedItem] = useState<PasswordItem | null>(null);
  
  // Language & Internationalization State (Auto-detect System Language with fallback)
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem("umbrakey_language");
    if (saved && ["es", "en", "ja", "zh"].includes(saved)) {
      return saved as Language;
    }
    const sysLang = (navigator.language || (navigator.languages && navigator.languages[0]) || "").toLowerCase();
    if (sysLang.startsWith("es")) return "es";
    if (sysLang.startsWith("ja")) return "ja";
    if (sysLang.startsWith("zh")) return "zh";
    return "en";
  });
  const t = TRANSLATIONS[language] || TRANSLATIONS.es;

  // Sync System Tray menu language
  useEffect(() => {
    invoke("update_tray_menu", { lang: language }).catch(err => {
      console.error("Failed to update tray menu language:", err);
    });

    if (isExtension) {
      const winChrome = (window as any).chrome;
      if (winChrome && winChrome.storage && winChrome.storage.local) {
        winChrome.storage.local.set({ "umbrakey_language": language });
      }
    }
  }, [language]);

  const handleDownloadRecoveryKeyFile = async () => {
    if (!generatedRecoveryKey) return;
    const nowStr = new Date().toLocaleString();
    const content = `=====================================================
            UMBRA KEY - CLAVE DE RECUPERACIÓN DE EMERGENCIA
=====================================================

IMPORTANTE: Guarda este archivo en un lugar seguro (USB, disco externo o impreso).
Si olvidas tu Contraseña Maestra, esta clave es el ÚNICO medio para restaurar el acceso a tus contraseñas cifradas.

-----------------------------------------------------
CLAVE DE RECUPERACIÓN:
${generatedRecoveryKey}
-----------------------------------------------------

Fecha de Generación: ${nowStr}
Aplicación: Umbra Key - Gestor de Contraseñas Cifrado Local
=====================================================`;

    const fileName = `umbrakey_recovery_key_${new Date().toISOString().split('T')[0]}.txt`;

    if ("showSaveFilePicker" in window) {
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName: fileName,
          types: [{
            description: "Archivo de Texto (.txt)",
            accept: { "text/plain": [".txt"] },
          }],
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        showToast("Clave de recuperación guardada exitosamente");
        return;
      } catch (err: any) {
        if (err.name === "AbortError") {
          // User clicked Cancel in the Save As window
          return;
        }
      }
    }

    // Fallback if showSaveFilePicker is not supported
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", url);
    downloadAnchor.setAttribute("download", fileName);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    URL.revokeObjectURL(url);
    showToast("Clave de recuperación guardada");
  };

  const toggleHistoryVisibility = (idx: number) => {
    if (!selectedItem) return;
    const key = `${selectedItem.id}-${idx}`;
    setVisibleHistory(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  const renderAuthLanguageSwitcher = () => (
    <div style={{ position: "absolute", top: "20px", right: "20px", zIndex: 100 }}>
      <CustomSelect
        width="140px"
        value={language}
        onChange={(val) => {
          setLanguage(val as Language);
          localStorage.setItem("umbrakey_language", val);
          showToast(val === "es" ? "Idioma: Español" : val === "en" ? "Language: English" : val === "ja" ? "言語: 日本語" : "语言: 中文");
        }}
        options={LANGUAGES.map(l => ({
          value: l.id,
          label: l.name
        }))}
      />
    </div>
  );

  // Quick PIN States
  const [pinEnabled, setPinEnabled] = useState<boolean>(() => !!localStorage.getItem("umbrakey_pin_ciphertext"));
  const [pinInput, setPinInput] = useState<string>("");
  const [usePinMode, setUsePinMode] = useState<boolean>(() => !!localStorage.getItem("umbrakey_pin_ciphertext"));
  const [scrambledDigits, setScrambledDigits] = useState<number[]>([]);
  
  // Scramble PIN Pad digits using Fisher-Yates algorithm
  const scramblePinPad = useCallback(() => {
    const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = arr[i];
      arr[i] = arr[j];
      arr[j] = temp;
    }
    setScrambledDigits(arr);
  }, []);

  useEffect(() => {
    if (!isUnlocked && usePinMode) {
      scramblePinPad();
    }
  }, [isUnlocked, usePinMode, scramblePinPad]);

  const handlePinPadPress = useCallback((val: string | number) => {
    if (val === "backspace") {
      setPinInput(prev => prev.slice(0, -1));
    } else if (val === "clear") {
      setPinInput("");
    } else {
      setPinInput(prev => {
        if (prev.length < 6) {
          return prev + val.toString();
        }
        return prev;
      });
    }
  }, []);
  
  // PIN Modal for Setup / Change in Settings
  const [showPinSetupModal, setShowPinSetupModal] = useState<boolean>(false);
  const [pinSetupInput, setPinSetupInput] = useState<string>("");
  const [pinSetupConfirmInput, setPinSetupConfirmInput] = useState<string>("");
  const [pinSetupMasterInput, setPinSetupMasterInput] = useState<string>("");

  const isAttemptingPinRef = useRef<boolean>(false);

  const checkAndTriggerDuressUnlock = (inputToTry: string): boolean => {
    const isEnabled = localStorage.getItem("umbrakey_duress_enabled") === "true";
    const savedPass = (localStorage.getItem("umbrakey_duress_pass") || "").trim();
    const savedPin = (localStorage.getItem("umbrakey_duress_pin") || "").trim();

    const cleanInput = inputToTry.trim();

    if (isEnabled && cleanInput.length > 0 && ((savedPass.length > 0 && cleanInput === savedPass) || (savedPin.length > 0 && cleanInput === savedPin))) {
      setItems(DECOY_28_ITEMS);
      setIsUnlocked(true);
      setMasterPassword("");
      setPinInput("");
      lastActivityRef.current = Date.now();
      showToast("Acceso concedido");
      return true;
    }
    return false;
  };

  const checkAndTriggerDestructPIN = async (inputToTry: string): Promise<boolean> => {
    const isEnabled = localStorage.getItem("umbrakey_destruct_enabled") === "true";
    const savedPin = (localStorage.getItem("umbrakey_destruct_pin") || "").trim();

    const cleanInput = inputToTry.trim();

    if (isEnabled && savedPin.length > 0 && cleanInput === savedPin) {
      try {
        await invoke("delete_db");
        localStorage.clear();
        setDbExists(false);
        setIsUnlocked(false);
        setItems([]);
        setPinInput("");
        showToast(language === "es" ? "Bóveda destruida permanentemente" : "Vault permanently destroyed", "error");
      } catch (err: any) {
        showToast("Error: " + err, "error");
      }
      return true;
    }
    return false;
  };

  const verifyAndUnlockPin = useCallback(async (pinToTry: string) => {
    if (isAttemptingPinRef.current || !pinToTry || pinToTry.length < 4) return;

    // Duress PIN / Password Intercept (Double-Bottom Fake Vault with 28 Decoy Items)
    if (checkAndTriggerDuressUnlock(pinToTry)) {
      return;
    }

    // Destruction PIN Intercept
    if (await checkAndTriggerDestructPIN(pinToTry)) {
      return;
    }

    const ciphertext = localStorage.getItem("umbrakey_pin_ciphertext");
    const nonce = localStorage.getItem("umbrakey_pin_nonce");
    const salt = localStorage.getItem("umbrakey_pin_salt");

    if (!ciphertext || !nonce || !salt) {
      showToast("Configuración de PIN no encontrada", "error");
      setUsePinMode(false);
      return;
    }

    isAttemptingPinRef.current = true;
    try {
      const recoveredMaster = await decryptMasterPasswordWithPin(pinToTry, ciphertext, nonce, salt);
      await invoke("unlock_db", { masterPassword: recoveredMaster });
      const fetchedItems: PasswordItem[] = await invoke("get_items");
      setItems(fetchedItems);
      setIsUnlocked(true);
      setPinInput("");
      showToast("¡Bóveda desbloqueada!");
    } catch {
      const expectedLen = localStorage.getItem("umbrakey_pin_len") ? parseInt(localStorage.getItem("umbrakey_pin_len")!) : 6;
      if (pinToTry.length >= expectedLen) {
        showToast(t.pinIncorrect, "error");
        setPinInput("");
      }
    } finally {
      isAttemptingPinRef.current = false;
    }
  }, [t.pinIncorrect]);

  const handleUnlockWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput || pinInput.length < 4) {
      showToast("El PIN debe tener entre 4 y 6 dígitos", "error");
      return;
    }
    await verifyAndUnlockPin(pinInput);
  };

  // Auto-submit PIN on typing (Proton Pass style)
  useEffect(() => {
    if (isUnlocked || !pinEnabled || !usePinMode) return;
    
    // Check if entered pin matches the Destruction PIN length to auto-submit early!
    const destructEnabled = localStorage.getItem("umbrakey_destruct_enabled") === "true";
    const destructPin = (localStorage.getItem("umbrakey_destruct_pin") || "").trim();
    if (destructEnabled && destructPin.length > 0 && pinInput === destructPin) {
      verifyAndUnlockPin(pinInput);
      return;
    }

    const expectedLen = localStorage.getItem("umbrakey_pin_len") ? parseInt(localStorage.getItem("umbrakey_pin_len")!) : 6;
    if (pinInput.length > 0 && pinInput.length >= expectedLen) {
      verifyAndUnlockPin(pinInput);
    }
  }, [pinInput, isUnlocked, pinEnabled, usePinMode, verifyAndUnlockPin]);

  const handleSavePinSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinSetupInput.length < 4 || pinSetupInput.length > 6) {
      showToast("El PIN debe tener entre 4 y 6 dígitos", "error");
      return;
    }
    if (pinSetupInput !== pinSetupConfirmInput) {
      showToast("Los PIN no coinciden", "error");
      return;
    }
    try {
      await invoke("unlock_db", { masterPassword: pinSetupMasterInput });
      const { ciphertext, nonce, salt } = await encryptMasterPasswordWithPin(pinSetupMasterInput, pinSetupInput);
      localStorage.setItem("umbrakey_pin_ciphertext", ciphertext);
      localStorage.setItem("umbrakey_pin_nonce", nonce);
      localStorage.setItem("umbrakey_pin_salt", salt);
      localStorage.setItem("umbrakey_pin_len", pinSetupInput.length.toString());
      setPinEnabled(true);
      setUsePinMode(true);
      setShowPinSetupModal(false);
      setPinSetupInput("");
      setPinSetupConfirmInput("");
      setPinSetupMasterInput("");
      showToast("¡PIN de acceso rápido activado!");
    } catch {
      showToast("Contraseña maestra incorrecta", "error");
    }
  };

  const handleDisablePin = () => {
    localStorage.removeItem("umbrakey_pin_ciphertext");
    localStorage.removeItem("umbrakey_pin_nonce");
    localStorage.removeItem("umbrakey_pin_salt");
    localStorage.removeItem("umbrakey_pin_len");
    setPinEnabled(false);
    setUsePinMode(false);
    showToast("PIN de acceso desactivado");
  };

  // Vaults Management State (Proton Pass style)
  const [vaults, setVaults] = useState<Vault[]>(() => {
    try {
      const saved = localStorage.getItem("umbrakey_vaults");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map(v => v.id === "default" && (v.color === "#8b5cf6" || v.color === "#6366f1") ? { ...v, color: "" } : v);
        }
      }
    } catch {}
    return [{
      id: "default",
      name: "Personal",
      icon: "user",
      color: "",
      created_at: new Date().toISOString()
    }];
  });

  const [selectedVaultFilter, setSelectedVaultFilter] = useState<string>("all");
  const [showVaultModal, setShowVaultModal] = useState<boolean>(false);
  const [editingVault, setEditingVault] = useState<Partial<Vault> | null>(null);
  const [vaultNameInput, setVaultNameInput] = useState<string>("");
  const [vaultIconInput, setVaultIconInput] = useState<string>("user");
  const [vaultColorInput, setVaultColorInput] = useState<string>("");

  // High-Security Factory Reset Modal State
  const [showFactoryResetModal, setShowFactoryResetModal] = useState<boolean>(false);
  const [resetMasterPasswordInput, setResetMasterPasswordInput] = useState<string>("");
  const [resetConfirmPhraseInput, setResetConfirmPhraseInput] = useState<string>("");
  const [showResetMasterPass, setShowResetMasterPass] = useState<boolean>(false);

  const handleSaveVault = () => {
    if (!vaultNameInput.trim()) {
      showToast(t.vaultName + " missing", "error");
      return;
    }
    
    if (editingVault && editingVault.id) {
      const updated = vaults.map(v => v.id === editingVault.id ? {
        ...v,
        name: vaultNameInput.trim(),
        icon: vaultIconInput,
        color: vaultColorInput
      } : v);
      setVaults(updated);
      localStorage.setItem("umbrakey_vaults", JSON.stringify(updated));
      showToast("Bóveda actualizada!");
    } else {
      const newV: Vault = {
        id: "v_" + Date.now(),
        name: vaultNameInput.trim(),
        icon: vaultIconInput,
        color: vaultColorInput,
        created_at: new Date().toISOString()
      };
      const updated = [...vaults, newV];
      setVaults(updated);
      localStorage.setItem("umbrakey_vaults", JSON.stringify(updated));
      setSelectedVaultFilter(newV.id);
      showToast("¡Bóveda creada con éxito!");
    }
    setShowVaultModal(false);
    setEditingVault(null);
  };

  const handleDeleteVault = (vaultId: string) => {
    if (vaultId === "default") {
      showToast("No se puede eliminar la Bóveda Principal", "error");
      return;
    }
    const target = vaults.find(v => v.id === vaultId);
    setDeleteVaultModal({
      vaultId,
      vaultName: target?.name || "Bóveda",
      password: ""
    });
  };

  const confirmDeleteVaultAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteVaultModal || !deleteVaultModal.password) return;

    try {
      await invoke("unlock_db", { masterPassword: deleteVaultModal.password });

      const vaultId = deleteVaultModal.vaultId;
      const updatedItems = items.map(it => (it.vault_id === vaultId ? { ...it, vault_id: "default" } : it));
      await invoke("save_items", { items: updatedItems });
      setItems(updatedItems);

      const updatedVaults = vaults.filter(v => v.id !== vaultId);
      setVaults(updatedVaults);
      localStorage.setItem("umbrakey_vaults", JSON.stringify(updatedVaults));
      setSelectedVaultFilter("all");
      showToast(`¡Bóveda "${deleteVaultModal.vaultName}" eliminada correctamente!`);
      setDeleteVaultModal(null);
    } catch (err: any) {
      showToast("Contraseña Maestra incorrecta.", "error");
    }
  };

  // Navigation & Search States
  const [activeTab, setActiveTab] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  
  
  // Form editing states
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editItem, setEditItem] = useState<Partial<PasswordItem>>({});
  const [showPasswordInForm, setShowPasswordInForm] = useState<boolean>(false);
  const [showPasswordInDetails, setShowPasswordInDetails] = useState<boolean>(false);
  const [visibleHistory, setVisibleHistory] = useState<Record<string, boolean>>({});
  const [newTagInput, setNewTagInput] = useState<string>("");
  const [showVisualPinPad, setShowVisualPinPad] = useState<boolean>(() => localStorage.getItem("umbrakey_show_visual_pin_pad") !== "false");

  // Settings states
  const [settingsSubTab, setSettingsSubTab] = useState<"language" | "security" | "appearance" | "data" | "integrations">("language");
  const [aliasProvider, setAliasProvider] = useState<"addy" | "simplelogin" | "none">("none");
  const [aliasToken, setAliasToken] = useState<string>("");
  const [aliasHost, setAliasHost] = useState<string>("");
  const [showAliasTokenInSettings, setShowAliasTokenInSettings] = useState<boolean>(false);

  useEffect(() => {
    const configItem = items.find(it => it.id === "email_alias_config");
    if (configItem) {
      setAliasProvider((configItem.username as any) || "none");
      setAliasToken(dec(configItem.password || ""));
      setAliasHost(configItem.url || "");
    } else {
      setAliasProvider("none");
      setAliasToken("");
      setAliasHost("");
    }
  }, [items]);

  const [oldPasswordChange, setOldPasswordChange] = useState<string>("");
  const [newPasswordChange, setNewPasswordChange] = useState<string>("");
  const [confirmNewPasswordChange, setConfirmNewPasswordChange] = useState<string>("");
  
  // Clipboard copied indication cache
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Password Generator states
  const [genLength, setGenLength] = useState<number>(16);
  const [genUpper, setGenUpper] = useState<boolean>(true);
  const [genLower, setGenLower] = useState<boolean>(true);
  const [genDigits, setGenDigits] = useState<boolean>(true);
  const [genSymbols, setGenSymbols] = useState<boolean>(true);
  const [generatedPass, setGeneratedPass] = useState<string>("");
  const [genType, setGenType] = useState<"random" | "passphrase">("random");
  const [genWordsCount, setGenWordsCount] = useState<number>(4);

  // TOTP States and Dynamic Update Hook
  const [totpCode, setTotpCode] = useState<string>("");
  const [totpRemaining, setTotpRemaining] = useState<number>(30);

  useEffect(() => {
    let active = true;
    async function updateOtp() {
      if (!selectedItem || !selectedItem.two_factor_secret) {
        setTotpCode("");
        return;
      }
      const plainSecret = dec(selectedItem.two_factor_secret);
      if (!plainSecret || plainSecret.trim() === "") {
        setTotpCode("");
        return;
      }
      const code = await generateTOTP(plainSecret);
      if (active) {
        setTotpCode(code);
        setTotpRemaining(30 - (Math.floor(Date.now() / 1000) % 30));
      }
    }
    updateOtp();
    const interval = setInterval(updateOtp, 1000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [selectedItem]);

  // Toast System
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);

  // Themes and Personalization States
  const [activeThemeId, setActiveThemeId] = useState<string>("mono-dark");
  const [customThemes, setCustomThemes] = useState<Theme[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("umbrakey_custom_themes") || "[]");
    } catch {
      return [];
    }
  });



  // Personalization & Customization States
  const [uiDensity, setUiDensity] = useState<"compact" | "normal" | "spacious">(() => (localStorage.getItem("umbrakey_ui_density") as any) || "normal");
  const [glassIntensity, setGlassIntensity] = useState<number>(() => parseInt(localStorage.getItem("umbrakey_glass_intensity") || "70"));
  const [transparentPanels, setTransparentPanels] = useState<boolean>(() => localStorage.getItem("umbrakey_transparent_panels") !== "false");
  const [tagColors, setTagColors] = useState<Record<string, string>>(() => JSON.parse(localStorage.getItem("umbrakey_tag_colors") || "{}"));
  const [itemsListViewMode, setItemsListViewMode] = useState<"list" | "grid" | "dense">(() => (localStorage.getItem("umbrakey_view_mode") as any) || "list");

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => parseInt(localStorage.getItem("umbrakey_sidebar_width") || "240"));
  const [itemsPanelWidth, setItemsPanelWidth] = useState<number>(() => parseInt(localStorage.getItem("umbrakey_items_panel_width") || "320"));

  const [bgImage, setBgImage] = useState<string | null>(() => localStorage.getItem("umbrakey_bg_image"));
  const [bgType, setBgType] = useState<"none" | "image" | "ferrofluid" | "terminal" | "iridescence" | "prism" | "siderays" | "galaxy" | "dither" | "liquidchrome">(
    () => (localStorage.getItem("umbrakey_bg_type") as any) || "ferrofluid"
  );
  const [ferrofluidColors, setFerrofluidColors] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("umbrakey_ferrofluid_colors");
      return raw ? JSON.parse(raw) : ["#ffffff", "#ffffff", "#ffffff"];
    } catch {
      return ["#ffffff", "#ffffff", "#ffffff"];
    }
  });
  const [terminalTint, setTerminalTint] = useState<string>(() => localStorage.getItem("umbrakey_terminal_tint") || "#ffffff");
  const [iridescenceColor, setIridescenceColor] = useState<[number, number, number]>(() => {
    try {
      const raw = localStorage.getItem("umbrakey_iridescence_color");
      return raw ? JSON.parse(raw) : [1, 1, 1];
    } catch {
      return [1, 1, 1];
    }
  });
  const [prismHueShift, setPrismHueShift] = useState<number>(() => parseFloat(localStorage.getItem("umbrakey_prism_hueshift") || "0"));
  const [sideRaysColors, setSideRaysColors] = useState<{ c1: string; c2: string }>(() => {
    try {
      const raw = localStorage.getItem("umbrakey_siderays_colors");
      return raw ? JSON.parse(raw) : { c1: "#EAB308", c2: "#96c8ff" };
    } catch {
      return { c1: "#EAB308", c2: "#96c8ff" };
    }
  });
  const [ditherColor, setDitherColor] = useState<[number, number, number]>(() => {
    try {
      const raw = localStorage.getItem("umbrakey_dither_color");
      return raw ? JSON.parse(raw) : [0.9, 0.7, 0.2];
    } catch {
      return [0.9, 0.7, 0.2];
    }
  });
  const [liquidChromeColor, setLiquidChromeColor] = useState<[number, number, number]>(() => {
    try {
      const raw = localStorage.getItem("umbrakey_liquidchrome_color");
      return raw ? JSON.parse(raw) : [0.1, 0.1, 0.1];
    } catch {
      return [0.1, 0.1, 0.1];
    }
  });
  const [bgOpacity, setBgOpacity] = useState<number>(() => parseInt(localStorage.getItem("umbrakey_bg_opacity") || "40"));
  const [bgBlur, setBgBlur] = useState<number>(() => parseInt(localStorage.getItem("umbrakey_bg_blur") || "8"));

  const hexToRgba = (hex: string, alpha: number) => {
    let clean = hex.replace("#", "");
    if (clean.length === 3) {
      clean = clean.split("").map(c => c + c).join("");
    }
    if (clean.length === 6) {
      const r = parseInt(clean.substring(0, 2), 16);
      const g = parseInt(clean.substring(2, 4), 16);
      const b = parseInt(clean.substring(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return hex;
  };

  const allThemes = [...PREDEFINED_THEMES, ...customThemes];
  const activeTheme = allThemes.find(t => t.id === activeThemeId) || PREDEFINED_THEMES[0];

  const [activeFont, setActiveFont] = useState<string>(() => localStorage.getItem("umbrakey_active_font") || "Manrope");

  useEffect(() => {
    const fontOption = FONT_OPTIONS.find(f => f.name === activeFont);
    if (!fontOption) return;
    const linkId = "umbrakey-dynamic-font";
    let link = document.getElementById(linkId) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = linkId;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = `https://fonts.googleapis.com/css2?family=${fontOption.family}:wght@300;400;500;600;700;800&display=swap`;
  }, [activeFont]);

  const hasActiveBg = bgType !== "none";

  const renderAppBackground = () => {

    if (bgType.startsWith("bg_")) {
      const presetMap: Record<string, { src: string; isVideo?: boolean }> = {
        bg_ballon: { src: "./bg/Ballon.jpg" },
        bg_metro: { src: "./bg/Metro.gif" },
        bg_jap: { src: "./bg/jap.gif" },
        bg_cmd: { src: "./bg/cmd.gif" },
        bg_touchsomegrass: { src: "./bg/touchsomegrass.mp4", isVideo: true }
      };

      const preset = presetMap[bgType];
      if (preset) {
        if (preset.isVideo) {
          return (
            <video
              key={preset.src}
              ref={(el) => {
                if (el) {
                  el.play().catch(() => {});
                }
              }}
              autoPlay
              loop
              muted
              playsInline
              style={{
                position: "fixed",
                top: 0,
                left: 0,
                width: "100vw",
                height: "100vh",
                objectFit: "cover",
                pointerEvents: "none",
                zIndex: 0,
                opacity: bgOpacity / 100,
                filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none"
              }}
            >
              <source src={preset.src} type="video/mp4" />
            </video>
          );
        }
        return (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              backgroundImage: `url('${preset.src}')`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              pointerEvents: "none",
              zIndex: 0,
              opacity: bgOpacity / 100,
              filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none"
            }}
          />
        );
      }
    }

    if (bgType === "ferrofluid") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <Ferrofluid
            colors={ferrofluidColors}
            speed={0.5}
            scale={1}
            turbulence={1}
            fluidity={0.1}
            rimWidth={0.2}
            sharpness={3}
            shimmer={1}
            glow={2}
            flowDirection="down"
            opacity={1}
            mouseInteraction={true}
            mouseStrength={1}
            mouseRadius={0.3}
          />
        </div>
      );
    }
    if (bgType === "terminal") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <FaultyTerminal
            scale={1.5}
            gridMul={[2, 1]}
            digitSize={1.2}
            timeScale={1}
            pause={false}
            scanlineIntensity={1}
            glitchAmount={1}
            flickerAmount={1}
            noiseAmp={1}
            chromaticAberration={0}
            dither={0}
            curvature={0}
            tint={terminalTint}
            mouseReact={true}
            mouseStrength={0.5}
            pageLoadAnimation={false}
            brightness={1}
          />
        </div>
      );
    }
    if (bgType === "iridescence") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <Iridescence
            color={iridescenceColor}
            mouseReact={true}
            amplitude={0.1}
            speed={1.0}
          />
        </div>
      );
    }
    if (bgType === "galaxy") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <Galaxy 
            mouseRepulsion={false}
            mouseInteraction={false}
            density={1.5}
            glowIntensity={0.5}
            saturation={0.8}
            hueShift={240}
          />
        </div>
      );
    }
    if (bgType === "dither") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <Dither
            waveColor={ditherColor}
            disableAnimation={false}
            enableMouseInteraction={false}
            mouseRadius={0.3}
            colorNum={4}
            waveAmplitude={0.3}
            waveFrequency={3}
            waveSpeed={0.05}
          />
        </div>
      );
    }
    if (bgType === "liquidchrome") {
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 0,
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            overflow: "hidden"
          }}
        >
          <LiquidChrome
            baseColor={liquidChromeColor}
            speed={0.5}
            amplitude={0.6}
            interactive={false}
          />
        </div>
      );
    }
    if (bgType === "image" && bgImage) {
      const isVideo = bgImage.startsWith("data:video/") || bgImage.endsWith(".mp4") || bgImage.endsWith(".webm") || bgImage.endsWith(".mov") || bgImage.endsWith(".avi") || bgImage.endsWith(".mkv");
      if (isVideo) {
        return (
          <video
            src={bgImage}
            autoPlay
            loop
            muted
            playsInline
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              width: "100vw",
              height: "100vh",
              objectFit: "cover",
              opacity: bgOpacity / 100,
              filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
              pointerEvents: "none",
              zIndex: 0
            }}
          />
        );
      }
      return (
        <div 
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            backgroundImage: `url(${bgImage})`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            opacity: bgOpacity / 100,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : "none",
            pointerEvents: "none",
            zIndex: 0
          }}
        />
      );
    }
    return null;
  };

  // Dynamic text brightness & contrast scaling based on background opacity
  const textContrastRatio = hasActiveBg ? (bgOpacity / 100) : 0;
  
  const textPrimaryDynamic = hasActiveBg 
    ? "#ffffff" 
    : activeTheme.colors.textPrimary;

  const textSecondaryDynamic = hasActiveBg 
    ? hexToRgba("#ffffff", Math.min(1, 0.75 + textContrastRatio * 0.22))
    : activeTheme.colors.textSecondary;

  const textMutedDynamic = hasActiveBg 
    ? hexToRgba("#ffffff", Math.min(1, 0.60 + textContrastRatio * 0.28))
    : activeTheme.colors.textMuted;

  const cardBgDynamic = hasActiveBg
    ? `rgba(8, 9, 14, ${Math.min(0.78, 0.30 + textContrastRatio * 0.45)})`
    : activeTheme.colors.bgTertiary;

  const finalAccent = activeTheme.colors.accent;
  const finalAccentGradient = activeTheme.colors.accentGradient || `linear-gradient(135deg, ${activeTheme.colors.accent} 0%, ${activeTheme.colors.borderFocus} 100%)`;
  
  const btnTextValue = activeTheme.colors.btnText || (activeTheme.isDark ? "#09090b" : "#ffffff");
  const finalAccentGradientHover = btnTextValue === "#ffffff"
    ? `linear-gradient(135deg, #4f46e5 0%, #4338ca 100%)`
    : `linear-gradient(135deg, #ffffff 0%, #d4d4d8 100%)`;

  const finalGlassBgColor = activeTheme.isDark ? "18, 18, 20" : "240, 240, 240";
  const finalGlassBgOpacity = hasActiveBg ? (0.9 - (glassIntensity / 100) * 0.75) : 1;
  const finalGlassBlurRadius = (glassIntensity / 100) * 30;

  const hasBgImage = hasActiveBg;
  const panelSidebarBgValue = hasBgImage ? `rgba(${finalGlassBgColor}, ${finalGlassBgOpacity})` : activeTheme.colors.bgSecondary;
  const panelItemsBgValue = transparentPanels ? "transparent" : (hasBgImage ? `rgba(${finalGlassBgColor}, ${finalGlassBgOpacity})` : activeTheme.colors.bgTertiary);
  const panelDetailBgValue = transparentPanels ? "transparent" : (hasBgImage ? `rgba(${finalGlassBgColor}, ${finalGlassBgOpacity})` : activeTheme.colors.bgPrimary);
  
  const panelSidebarBlurValue = !hasBgImage ? "none" : `blur(${finalGlassBlurRadius}px)`;
  const panelItemsBlurValue = transparentPanels ? "none" : (!hasBgImage ? "none" : `blur(${finalGlassBlurRadius}px)`);
  const panelDetailBlurValue = transparentPanels ? "none" : (!hasBgImage ? "none" : `blur(${finalGlassBlurRadius}px)`);

  // Adaptive variables for hover, active states, and shadows based on theme mode
  const hoverBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.03)" : "rgba(0, 0, 0, 0.04)";
  const selectedBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.07)";
  const selectedBorderValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.12)";
  const activeMenuBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)";
  const activeMenuBorderValue = activeTheme.isDark ? "#ffffff" : "#09090b";
  const activeMenuIconValue = activeTheme.isDark ? "#ffffff" : "#09090b";
  const cardBoxShadowValue = activeTheme.isDark ? "0 4px 16px rgba(0, 0, 0, 0.25)" : "0 4px 12px rgba(0, 0, 0, 0.05)";
  const titleTextShadowValue = activeTheme.isDark ? "0 1px 4px rgba(0, 0, 0, 0.85)" : "none";

  const cardBgTintValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.02)" : "rgba(0, 0, 0, 0.02)";

  const authBgCenterValue = activeTheme.isDark ? "#18181b" : "#ffffff";
  const pinBtnBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.03)" : "rgba(0, 0, 0, 0.03)";
  const pinBtnHoverBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)";
  const pinBtnActiveBgValue = activeTheme.isDark ? "rgba(255, 255, 255, 0.15)" : "rgba(0, 0, 0, 0.1)";

  const themeStyles: React.CSSProperties = {
    "--auth-bg-center": authBgCenterValue,
    "--pin-btn-bg": pinBtnBgValue,
    "--pin-btn-hover-bg": pinBtnHoverBgValue,
    "--pin-btn-active-bg": pinBtnActiveBgValue,
    "--bg-primary": bgImage ? "transparent" : activeTheme.colors.bgPrimary,
    "--bg-secondary": bgImage ? `rgba(12, 13, 20, ${Math.min(0.85, 0.40 + textContrastRatio * 0.40)})` : activeTheme.colors.bgSecondary,
    "--bg-tertiary": cardBgDynamic,
    "--text-primary": textPrimaryDynamic,
    "--text-secondary": textSecondaryDynamic,
    "--text-muted": textMutedDynamic,
    "--border-color": bgImage ? `rgba(255, 255, 255, ${Math.min(0.35, 0.12 + textContrastRatio * 0.18)})` : activeTheme.colors.borderColor,
    "--border-focus": activeTheme.colors.borderFocus,
    "--accent-indigo": finalAccent,
    "--accent-purple": finalAccent,
    "--accent-gradient": finalAccentGradient,
    "--accent-gradient-hover": finalAccentGradientHover,
    "--btn-text": btnTextValue,
    "--glass-bg": `rgba(${finalGlassBgColor}, ${finalGlassBgOpacity})`,
    "--glass-blur": `blur(${finalGlassBlurRadius}px)`,
    "--panel-sidebar-bg": panelSidebarBgValue,
    "--panel-items-bg": panelItemsBgValue,
    "--panel-detail-bg": panelDetailBgValue,
    "--panel-sidebar-blur": panelSidebarBlurValue,
    "--panel-items-blur": panelItemsBlurValue,
    "--panel-detail-blur": panelDetailBlurValue,
    "--panel-blur": panelDetailBlurValue,
    "--hover-bg": hoverBgValue,
    "--selected-bg": selectedBgValue,
    "--selected-border": selectedBorderValue,
    "--active-menu-bg": activeMenuBgValue,
    "--active-menu-border": activeMenuBorderValue,
    "--active-menu-icon": activeMenuIconValue,
    "--card-box-shadow": cardBoxShadowValue,
    "--title-text-shadow": titleTextShadowValue,
    "--card-bg-tint": cardBgTintValue,
    "--font-main": `'${activeFont}', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`,
    "--font-display": `'${activeFont}', sans-serif`
  } as React.CSSProperties;

  // Auto-lock feature
  const [autoLockTimeout, setAutoLockTimeout] = useState<number>(() => {
    const saved = localStorage.getItem("umbrakey_autolock_time");
    return saved ? parseInt(saved) : 5; // default 5 minutes
  });
  const lastActivityRef = useRef<number>(Date.now());
  const clipboardTimerRef = useRef<any>(null);

  // Custom Theme-Matched Confirmation Dialog State
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);
  const [showSaasModal, setShowSaasModal] = useState<boolean>(false);

  // Community Features States
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [isBulkMode, setIsBulkMode] = useState<boolean>(false);
  const [showQrModal, setShowQrModal] = useState<string | null>(null);
  const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
  const [showSaaSAnalyticsModal, setShowSaaSAnalyticsModal] = useState<boolean>(false);
  const [showEmergencyKitModal, setShowEmergencyKitModal] = useState<boolean>(false);

  // Spotlight, Eye Toggle & Security Health States
  const [showSpotlightModal, setShowSpotlightModal] = useState<boolean>(false);
  const [spotlightQuery, setSpotlightQuery] = useState<string>("");
  const [showPasswordToggleEye, setShowPasswordToggleEye] = useState<boolean>(() => localStorage.getItem("umbrakey_show_password_toggle_eye") !== "false");
  const [hideBrandHeader, setHideBrandHeader] = useState<boolean>(() => localStorage.getItem("umbrakey_hide_brand_header") === "true");
  const [pwnedAuditResult, setPwnedAuditResult] = useState<{ pwd: string; hash: string; prefix: string; isPwned: boolean; count: number; loading: boolean } | null>(null);

  const syncAppearanceToBackend = async (override?: Record<string, any>) => {
    if (isExtension) return;
    try {
      const activeThemeVal = override?.activeThemeId !== undefined ? override.activeThemeId : activeThemeId;
      const customThemesVal = override?.customThemes !== undefined ? override.customThemes : customThemes;
      const bgTypeVal = override?.bgType !== undefined ? override.bgType : bgType;
      const ferrofluidColorsVal = override?.ferrofluidColors !== undefined ? override.ferrofluidColors : ferrofluidColors;
      const terminalTintVal = override?.terminalTint !== undefined ? override.terminalTint : terminalTint;
      const iridescenceColorVal = override?.iridescenceColor !== undefined ? override.iridescenceColor : iridescenceColor;
      const prismHueShiftVal = override?.prismHueShift !== undefined ? override.prismHueShift : prismHueShift;
      const sideRaysColorsVal = override?.sideRaysColors !== undefined ? override.sideRaysColors : sideRaysColors;
      const ditherColorVal = override?.ditherColor !== undefined ? override.ditherColor : ditherColor;
      const liquidChromeColorVal = override?.liquidChromeColor !== undefined ? override.liquidChromeColor : liquidChromeColor;
      const bgImageVal = override?.bgImage !== undefined ? override.bgImage : bgImage;
      const bgOpacityVal = override?.bgOpacity !== undefined ? override.bgOpacity : bgOpacity;
      const bgBlurVal = override?.bgBlur !== undefined ? override.bgBlur : bgBlur;
      const glassIntensityVal = override?.glassIntensity !== undefined ? override.glassIntensity : glassIntensity;
      const activeFontVal = override?.activeFont !== undefined ? override.activeFont : activeFont;
      const hideBrandHeaderVal = override?.hideBrandHeader !== undefined ? override.hideBrandHeader : hideBrandHeader;
      const showVisualPinPadVal = override?.showVisualPinPad !== undefined ? override.showVisualPinPad : showVisualPinPad;

      const appearanceData = {
        activeThemeId: activeThemeVal,
        customThemes: customThemesVal,
        bgType: bgTypeVal,
        ferrofluidColors: ferrofluidColorsVal,
        terminalTint: terminalTintVal,
        iridescenceColor: iridescenceColorVal,
        prismHueShift: prismHueShiftVal,
        sideRaysColors: sideRaysColorsVal,
        ditherColor: ditherColorVal,
        liquidChromeColor: liquidChromeColorVal,
        bgImage: bgImageVal,
        bgOpacity: bgOpacityVal,
        bgBlur: bgBlurVal,
        glassIntensity: glassIntensityVal,
        activeFont: activeFontVal,
        hideBrandHeader: hideBrandHeaderVal,
        showVisualPinPad: showVisualPinPadVal
      };

      await invoke("save_appearance", { data: JSON.stringify(appearanceData) });
    } catch (e) {
      console.warn("Failed to sync appearance to backend:", e);
    }
  };

  // Load desktop appearance settings on extension start
  useEffect(() => {
    if (isExtension) {
      document.documentElement.classList.add("is-extension-html");
      document.body.classList.add("is-extension-body");
    }

    async function loadSharedAppearance() {
      try {
        let data: any = {};
        if (isExtension) {
          const res = await fetch(`http://127.0.0.1:28228/appearance?t=${Date.now()}`, { cache: "no-store" });
          if (res.status === 200) {
            data = await res.json();
          }
        } else {
          const resStr = await invoke<string>("load_appearance");
          data = JSON.parse(resStr);
        }
          if (data.activeThemeId !== undefined) {
            setActiveThemeId(data.activeThemeId);
            localStorage.setItem("umbrakey_active_theme", data.activeThemeId);
          }
          if (data.customThemes !== undefined) {
            setCustomThemes(data.customThemes);
            localStorage.setItem("umbrakey_custom_themes", JSON.stringify(data.customThemes));
          }
          if (data.bgType !== undefined) {
            setBgType(data.bgType);
            localStorage.setItem("umbrakey_bg_type", data.bgType);
          }
          if (data.ferrofluidColors !== undefined) {
            setFerrofluidColors(data.ferrofluidColors);
            localStorage.setItem("umbrakey_ferrofluid_colors", JSON.stringify(data.ferrofluidColors));
          }
          if (data.terminalTint !== undefined) {
            setTerminalTint(data.terminalTint);
            localStorage.setItem("umbrakey_terminal_tint", data.terminalTint);
          }
          if (data.iridescenceColor !== undefined) {
            setIridescenceColor(data.iridescenceColor);
            localStorage.setItem("umbrakey_iridescence_color", JSON.stringify(data.iridescenceColor));
          }
          if (data.prismHueShift !== undefined) {
            setPrismHueShift(data.prismHueShift);
            localStorage.setItem("umbrakey_prism_hueshift", data.prismHueShift.toString());
          }
          if (data.sideRaysColors !== undefined) {
            setSideRaysColors(data.sideRaysColors);
            localStorage.setItem("umbrakey_siderays_colors", JSON.stringify(data.sideRaysColors));
          }
          if (data.ditherColor !== undefined) {
            setDitherColor(data.ditherColor);
            localStorage.setItem("umbrakey_dither_color", JSON.stringify(data.ditherColor));
          }
          if (data.liquidChromeColor !== undefined) {
            setLiquidChromeColor(data.liquidChromeColor);
            localStorage.setItem("umbrakey_liquidchrome_color", JSON.stringify(data.liquidChromeColor));
          }
          if (data.bgImage !== undefined) {
            setBgImage(data.bgImage);
            try {
              if (data.bgImage) {
                localStorage.setItem("umbrakey_bg_image", data.bgImage);
              } else {
                localStorage.removeItem("umbrakey_bg_image");
              }
            } catch (err) {
              console.warn("Could not write bgImage to localStorage (limit exceeded):", err);
            }
          }
          if (data.bgOpacity !== undefined) {
            setBgOpacity(data.bgOpacity);
            localStorage.setItem("umbrakey_bg_opacity", data.bgOpacity.toString());
          }
          if (data.bgBlur !== undefined) {
            setBgBlur(data.bgBlur);
            localStorage.setItem("umbrakey_bg_blur", data.bgBlur.toString());
          }
          if (data.glassIntensity !== undefined) {
            setGlassIntensity(data.glassIntensity);
            localStorage.setItem("umbrakey_glass_intensity", data.glassIntensity.toString());
          }
          if (data.activeFont !== undefined) {
            setActiveFont(data.activeFont);
            localStorage.setItem("umbrakey_active_font", data.activeFont);
          }
          if (data.hideBrandHeader !== undefined) {
            setHideBrandHeader(data.hideBrandHeader);
            localStorage.setItem("umbrakey_hide_brand_header", String(data.hideBrandHeader));
          }
          if (data.showVisualPinPad !== undefined) {
            setShowVisualPinPad(data.showVisualPinPad);
            localStorage.setItem("umbrakey_show_visual_pin_pad", String(data.showVisualPinPad));
          }
      } catch (e) {
        console.warn("Failed to load shared desktop appearance config", e);
      }
    }

    loadSharedAppearance();
  }, []);

  const [lockOnEsc, setLockOnEsc] = useState<boolean>(() => localStorage.getItem("umbrakey_lock_on_esc") !== "false");

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // Prevent page reload on Ctrl+R, Cmd+R, Ctrl+Shift+R, Cmd+Shift+R, F5
      if (
        ((e.ctrlKey || e.metaKey) && (e.key === "r" || e.key === "R" || e.code === "KeyR")) ||
        e.key === "F5" || e.code === "F5"
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (e.ctrlKey && e.shiftKey && (e.key === "U" || e.key === "u" || e.code === "KeyU")) {
        e.preventDefault();
        setShowSpotlightModal(prev => !prev);
        return;
      }

      if (isUnlocked && lockOnEsc && (e.key === "Escape" || e.code === "Escape")) {
        e.preventDefault();
        e.stopPropagation();
        handleLockDb();
        showToast(language === "es" ? "Bóveda bloqueada (Tecla Esc)" : "Vault locked (Esc key)");
        return;
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown, true);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown, true);
  }, [isUnlocked, lockOnEsc, language]);

  const getOrCreateRecoveryKey = (): string => {
    let savedKey = localStorage.getItem("umbrakey_recovery_key");
    if (!savedKey) {
      const raw = Array.from(crypto.getRandomValues(new Uint8Array(12)))
        .map(b => b.toString(16).padStart(2, "0").toUpperCase())
        .join("");
      savedKey = `UMBRA-${raw.substring(0, 4)}-${raw.substring(4, 8)}-${raw.substring(8, 12)}-${raw.substring(12, 16)}-${raw.substring(16, 20)}-${raw.substring(20, 24)}`;
      localStorage.setItem("umbrakey_recovery_key", savedKey);
    }
    return savedKey;
  };

  // Anti-Screen Capture & Honey-Token Security States
  const [screenCaptureProtection, setScreenCaptureProtection] = useState<boolean>(() => localStorage.getItem("umbrakey_screen_capture") !== "false");
  const [lockOnClose, setLockOnClose] = useState<boolean>(() => localStorage.getItem("umbrakey_lock_on_close") === "true");
  const [honeytokenAlertModal, setHoneytokenAlertModal] = useState<{ title: string; timestamp: string } | null>(null);

  // Duress Mode / Decoy Vault (Double Bottom) States
  const [duressPassword, setDuressPassword] = useState<string>(() => localStorage.getItem("umbrakey_duress_pass") || "");
  const [duressPin, setDuressPin] = useState<string>(() => localStorage.getItem("umbrakey_duress_pin") || "");
  const [duressEnabled, setDuressEnabled] = useState<boolean>(() => localStorage.getItem("umbrakey_duress_enabled") === "true");
  const [showDuressPassInSettings, setShowDuressPassInSettings] = useState<boolean>(false);
  const [showDuressPinInSettings, setShowDuressPinInSettings] = useState<boolean>(false);

  // Self-Destruction PIN States
  const [destructEnabled, setDestructEnabled] = useState<boolean>(() => localStorage.getItem("umbrakey_destruct_enabled") === "true");
  const [destructPin, setDestructPin] = useState<string>(() => localStorage.getItem("umbrakey_destruct_pin") || "");
  const [showDestructPinInSettings, setShowDestructPinInSettings] = useState<boolean>(false);

  useEffect(() => {
    invoke("set_screen_capture_protection", { enable: screenCaptureProtection }).catch(() => {});
    localStorage.setItem("umbrakey_screen_capture", String(screenCaptureProtection));
  }, [screenCaptureProtection]);

  const [extensionToken, setExtensionToken] = useState<string>(() => {
    let tok = localStorage.getItem("umbrakey_extension_token");
    if (!tok) {
      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
      const randomValues = new Uint8Array(32);
      window.crypto.getRandomValues(randomValues);
      tok = Array.from(randomValues, (byte) => chars.charAt(byte % chars.length)).join("");
      localStorage.setItem("umbrakey_extension_token", tok);
    }
    return tok;
  });

  const [showExtensionTokenInSettings, setShowExtensionTokenInSettings] = useState<boolean>(false);

  useEffect(() => {
    if (isUnlocked && extensionToken) {
      invoke("set_extension_token", { token: extensionToken }).catch(console.error);
    }
  }, [isUnlocked, extensionToken]);

  // Multi-Format Export & Import Modal States
  const [showExportModal, setShowExportModal] = useState<boolean>(false);
  const [exportFormat, setExportFormat] = useState<'json' | 'csv' | 'txt' | 'xml' | '1pux' | '1pif' | 'zip' | 'pgp'>('json');
  const [exportPassphrase, setExportPassphrase] = useState<string>("");
  const [exportMasterPassword, setExportMasterPassword] = useState<string>("");
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [importPgpModal, setImportPgpModal] = useState<{ file: File; passphrase: string } | null>(null);

  // Vault Deletion Master Password Modal State
  const [deleteVaultModal, setDeleteVaultModal] = useState<{ vaultId: string; vaultName: string; password: string } | null>(null);





  // Drag resizers logic
  const startResizeSidebar = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    const doDrag = (moveEvent: MouseEvent) => {
      const newWidth = Math.max(160, Math.min(400, startWidth + (moveEvent.clientX - startX)));
      setSidebarWidth(newWidth);
      localStorage.setItem("umbrakey_sidebar_width", newWidth.toString());
    };
    const stopDrag = () => {
      window.removeEventListener("mousemove", doDrag);
      window.removeEventListener("mouseup", stopDrag);
    };
    window.addEventListener("mousemove", doDrag);
    window.addEventListener("mouseup", stopDrag);
  };

  const startResizeItemsPanel = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = itemsPanelWidth;
    const doDrag = (moveEvent: MouseEvent) => {
      const newWidth = Math.max(240, Math.min(500, startWidth + (moveEvent.clientX - startX)));
      setItemsPanelWidth(newWidth);
      localStorage.setItem("umbrakey_items_panel_width", newWidth.toString());
    };
    const stopDrag = () => {
      window.removeEventListener("mousemove", doDrag);
      window.removeEventListener("mouseup", stopDrag);
    };
    window.addEventListener("mousemove", doDrag);
    window.addEventListener("mouseup", stopDrag);
  };



  const askConfirmation = (
    message: string,
    onConfirm: () => void,
    options?: { title?: string; confirmText?: string; isDanger?: boolean }
  ) => {
    setConfirmModal({
      isOpen: true,
      message,
      onConfirm: () => {
        onConfirm();
        setConfirmModal(null);
      },
      title: options?.title,
      confirmText: options?.confirmText,
      isDanger: options?.isDanger !== undefined ? options.isDanger : true
    });
  };

  // Show status notification helper
  const showToast = (message: string, type: "success" | "error" = "success") => {
    setToast({ message, type });
    setTimeout(() => {
      setToast(null);
    }, 3000);
  };

  useEffect(() => {
    if (window.location.hash === "#settings" || window.location.hash === "#/settings") {
      setActiveTab("settings");
    }
    
    let port: any = null;
    if (isExtension) {
      const winChrome = (window as any).chrome;
      if (winChrome && winChrome.runtime && winChrome.runtime.connect) {
        port = winChrome.runtime.connect({ name: "popup-connection" });
      }
    }

    async function checkInit() {
      if (isExtension && !extensionTokenSet) return;
      try {
        const exists = await invoke<boolean>("check_db_exists");
        setDbExists(exists);
        
        const unlocked = await invoke<boolean>("is_unlocked");
        setIsUnlocked(unlocked);
        if (unlocked) {
          const loadedItems = await invoke<PasswordItem[]>("get_items");
          setItems(loadedItems);
        }
      } catch (err: any) {
        showToast("Error al inicializar la base de datos: " + err, "error");
      }
    }
    checkInit();

    return () => {
      if (port) {
        port.disconnect();
      }
    };
  }, []);

  // 30-Day Auto Purge for Trash Items
  useEffect(() => {
    if (!isUnlocked || items.length === 0) return;
    const now = Date.now();
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    const validItems = items.filter(it => {
      if (it.deleted_at || it.vault_id === "trash") {
        const deletedTime = new Date(it.deleted_at || "").getTime();
        if (!isNaN(deletedTime) && (now - deletedTime > thirtyDaysMs)) {
          return false; // Purge item permanently after 30 days
        }
      }
      return true;
    });
    if (validItems.length !== items.length) {
      invoke("save_items", { items: validItems }).then(() => {
        setItems(validItems);
      }).catch(console.error);
    }
  }, [isUnlocked, items]);

  // Secure Inactivity Tracking for Auto-Lock
  useEffect(() => {
    if (!isUnlocked || autoLockTimeout <= 0) return;

    const handleActivity = () => {
      lastActivityRef.current = Date.now();
    };

    window.addEventListener("mousemove", handleActivity);
    window.addEventListener("keydown", handleActivity);
    window.addEventListener("mousedown", handleActivity);
    window.addEventListener("click", handleActivity);

    const interval = setInterval(async () => {
      const elapsedMinutes = (Date.now() - lastActivityRef.current) / 1000 / 60;
      if (elapsedMinutes >= autoLockTimeout) {
        handleLockDb(true);
        showToast("Sesión bloqueada por inactividad", "error");
      }
    }, 10000); // Check activity every 10 seconds

    return () => {
      window.removeEventListener("mousemove", handleActivity);
      window.removeEventListener("keydown", handleActivity);
      window.removeEventListener("mousedown", handleActivity);
      window.removeEventListener("click", handleActivity);
      clearInterval(interval);
    };
  }, [isUnlocked, autoLockTimeout]);

  // Lock on Exit (unload/pagehide/visibilitychange) for Browser Extension popup
  useEffect(() => {
    if (!isExtension || !isUnlocked || autoLockTimeout !== -1) return;

    const handleUnload = () => {
      const winChrome = (window as any).chrome;
      if (winChrome && winChrome.runtime && winChrome.runtime.sendMessage) {
        winChrome.runtime.sendMessage({ action: "lockExtension" });
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        handleUnload();
      }
    };

    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("beforeunload", handleUnload);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.removeEventListener("pagehide", handleUnload);
      window.removeEventListener("beforeunload", handleUnload);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isUnlocked, autoLockTimeout]);

  // System Tray "Bloquear Bóveda" and native window listeners
  useEffect(() => {
    let unlistenTray: (() => void) | undefined;
    let unlistenMinimize: (() => void) | undefined;
    let unlistenHidden: (() => void) | undefined;

    let unlistenExtensionPin: any = null;

    (async () => {
      if (isExtension) return;
      
      // Tray lock listener
      unlistenTray = await listen("tray-lock", async () => {
        handleLockDb(true);
      });

      // Native minimize listener
      unlistenMinimize = await listen("window-minimized", async () => {
        if (lockOnClose) {
          handleLockDb(true);
        }
      });

      // Native close-to-tray/hidden listener
      unlistenHidden = await listen("window-hidden", async () => {
        if (lockOnClose) {
          handleLockDb(true);
        }
      });

      // Extension PIN unlock listener
      unlistenExtensionPin = await listen("extension-try-unlock-pin", async (event: any) => {
        const pin = event.payload;
        try {
          const ciphertext = localStorage.getItem("umbrakey_pin_ciphertext");
          const nonce = localStorage.getItem("umbrakey_pin_nonce");
          const salt = localStorage.getItem("umbrakey_pin_salt");
          if (!ciphertext || !nonce || !salt) return;
          
          const recoveredMaster = await decryptMasterPasswordWithPin(pin, ciphertext, nonce, salt);
          await invoke("unlock_db_extension", { masterPassword: recoveredMaster });
          showToast("¡Extensión de navegador vinculada y desbloqueada!");
        } catch (err) {
          console.error("Extension PIN unlock failed:", err);
        }
      });
    })();

    return () => {
      if (unlistenTray) unlistenTray();
      if (unlistenMinimize) unlistenMinimize();
      if (unlistenHidden) unlistenHidden();
      if (unlistenExtensionPin) unlistenExtensionPin();
    };
  }, [lockOnClose]);

  // Sync PIN status to Rust extension session state
  useEffect(() => {
    const expectedLen = localStorage.getItem("umbrakey_pin_len") ? parseInt(localStorage.getItem("umbrakey_pin_len")!) : 6;
    invoke("set_extension_pin_status", { enabled: pinEnabled, pinLen: expectedLen }).catch(console.error);
  }, [pinEnabled]);

  // Master Password Strength Checker
  const masterPasswordStrength = useMemo(() => {
    if (!masterPassword) return 0;
    let score = 0;
    if (masterPassword.length >= 8) score++;
    if (/[A-Z]/.test(masterPassword) && /[a-z]/.test(masterPassword)) score++;
    if (/[0-9]/.test(masterPassword)) score++;
    if (/[^A-Za-z0-9]/.test(masterPassword)) score++;
    return score;
  }, [masterPassword]);

  const newMasterPasswordStrength = useMemo(() => {
    if (!newMasterPassword) return 0;
    let score = 0;
    if (newMasterPassword.length >= 8) score++;
    if (/[A-Z]/.test(newMasterPassword) && /[a-z]/.test(newMasterPassword)) score++;
    if (/[0-9]/.test(newMasterPassword)) score++;
    if (/[^A-Za-z0-9]/.test(newMasterPassword)) score++;
    return score;
  }, [newMasterPassword]);

  const strengthLabel = ["Muy Débil", "Débil", "Media", "Fuerte", "Excelente"];
  const strengthColors = ["weak", "weak", "medium", "strong", "strong"];

  // Authentication Handlers
  const handleCreateDb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (masterPassword.length < 8) {
      showToast("La contraseña maestra debe tener al menos 8 caracteres", "error");
      return;
    }
    if (masterPassword !== confirmPassword) {
      showToast("Las contraseñas no coinciden", "error");
      return;
    }

    try {
      const recKey = await invoke<string>("create_db", { masterPassword });
      setGeneratedRecoveryKey(recKey);
      setDbExists(true);
      setItems([]);
      setMasterPassword("");
      setConfirmPassword("");
      showToast("Bóveda creada exitosamente!");
    } catch (err: any) {
      showToast("Error al crear la base de datos: " + err, "error");
    }
  };

  const handleVerifyRecoveryKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryInputKey.trim()) return;

    try {
      const loadedItems = await invoke<PasswordItem[]>("recover_db", { recoveryKey: recoveryInputKey });
      setItems(loadedItems);
      setRecoverySuccess(true);
      showToast("Clave de recuperación aceptada!");
    } catch (err: any) {
      showToast("Clave de recuperación inválida o archivo dañado", "error");
    }
  };

  const handleResetMasterPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newMasterPassword.length < 8) {
      showToast("La contraseña debe tener al menos 8 caracteres", "error");
      return;
    }
    if (newMasterPassword !== newConfirmPassword) {
      showToast("Las contraseñas no coinciden", "error");
      return;
    }

    try {
      const newRecKey = await invoke<string>("reset_master_password_with_key", { newPassword: newMasterPassword });
      setGeneratedRecoveryKey(newRecKey);
      setNewMasterPassword("");
      setNewConfirmPassword("");
      setRecoverySuccess(false);
      setShowRecoveryScreen(false);
      setRecoveryInputKey("");
      showToast("Nueva contraseña establecida!");
    } catch (err: any) {
      showToast("Error al restablecer: " + err, "error");
    }
  };

  const handleCancelRecovery = () => {
    setShowRecoveryScreen(false);
    setRecoverySuccess(false);
    setRecoveryInputKey("");
    setNewMasterPassword("");
    setNewConfirmPassword("");
  };

  const handleUnlockDb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!masterPassword) return;

    // Duress Password Intercept (Double-Bottom Fake Vault with 28 Decoy Items)
    if (checkAndTriggerDuressUnlock(masterPassword)) {
      return;
    }

    // Destruction PIN Intercept
    if (await checkAndTriggerDestructPIN(masterPassword)) {
      return;
    }

    try {
      const loadedItems = await invoke<PasswordItem[]>("unlock_db", { masterPassword });
      if (isExtension) {
        // Under the extension environment, unlock_db returns true instead of the list of items.
        // We fetch the decrypted items list via get_items
        const extensionItems = await invoke<PasswordItem[]>("get_items");
        setItems(extensionItems);
      } else {
        setItems(loadedItems);
      }
      setIsUnlocked(true);
      setMasterPassword("");
      lastActivityRef.current = Date.now();
      showToast("Acceso concedido");

      // Check if Honey-Token was triggered while locked
      const honeyAlert = localStorage.getItem("umbrakey_honeytoken_alert");
      if (honeyAlert) {
        try {
          const parsed = JSON.parse(honeyAlert);
          setHoneytokenAlertModal(parsed);
        } catch {}
        localStorage.removeItem("umbrakey_honeytoken_alert");
      }
    } catch (err: any) {
      showToast("Contraseña incorrecta", "error");
    }
  };

  const handleLockDb = async (quiet = false) => {
    try {
      if (clipboardTimerRef.current) {
        clearTimeout(clipboardTimerRef.current);
      }
      try {
        await navigator.clipboard.writeText("");
      } catch {}
      await invoke("lock_db");
      setIsUnlocked(false);
      setItems([]);
      setSelectedItem(null);
      setSearchQuery("");
      setIsEditing(false);
      if (!quiet) {
        showToast("Aplicación bloqueada");
      }
    } catch (err: any) {
      if (!quiet) {
        showToast("Error al bloquear la aplicación: " + err, "error");
      }
    }
  };

  // CRUD Item Operations
  const handleAddNewItem = () => {
    const defaultCategory = activeTab === "all" || activeTab === "generator" || activeTab === "settings" ? "login" : activeTab;
    setEditItem({
      id: crypto.randomUUID(),
      title: "",
      category: defaultCategory,
      username: "",
      password: "",
      url: "",
      notes: "",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
    setShowPasswordInForm(false);
    setIsEditing(true);
  };

  const handleEditItem = (item: PasswordItem) => {
    setEditItem({ ...item });
    setShowPasswordInForm(false);
    setIsEditing(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem.title || editItem.title.trim() === "") {
      showToast("El título es obligatorio", "error");
      return;
    }

    const existing = items.find(x => x.id === editItem.id);
    let history = existing?.password_history || [];

    // Track Password History if password changed
    if (existing && existing.password && editItem.password && existing.password !== editItem.password) {
      history = [
        { password: existing.password, updated_at: existing.updated_at || new Date().toISOString() },
        ...history
      ];
    }

    const updatedItem = {
      ...editItem,
      password_history: history,
      updated_at: new Date().toISOString()
    } as PasswordItem;

    const obfuscatedUpdatedItem = obfuscateItem(updatedItem);
    const exists = items.some(x => x.id === updatedItem.id);
    let updatedList: PasswordItem[];

    if (exists) {
      updatedList = items.map(x => x.id === updatedItem.id ? obfuscatedUpdatedItem : x);
    } else {
      updatedList = [...items, obfuscatedUpdatedItem];
    }

    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      setSelectedItem(updatedItem);
      setIsEditing(false);
      showToast("Elemento guardado correctamente!");
    } catch (err: any) {
      showToast("Error al guardar: " + err, "error");
    }
  };

  const handleToggleBackupCodeUsed = async (itemId: string, codeIndex: number) => {
    const updatedList = items.map(it => {
      if (it.id === itemId && it.backup_codes) {
        const newCodes = [...it.backup_codes];
        newCodes[codeIndex] = { ...newCodes[codeIndex], used: !newCodes[codeIndex].used };
        return { ...it, backup_codes: newCodes, updated_at: new Date().toISOString() };
      }
      return it;
    });

    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      const updatedSel = updatedList.find(x => x.id === itemId);
      if (updatedSel) setSelectedItem(updatedSel);
    } catch (err: any) {
      showToast("Error al actualizar código: " + err, "error");
    }
  };

  const totalSaasMonthlyCost = useMemo(() => {
    return items
      .filter(it => !it.deleted_at && it.is_subscription && it.subscription_cost)
      .reduce((sum, it) => {
        const cost = Number(it.subscription_cost) || 0;
        if (it.subscription_cycle === "yearly") {
          return sum + (cost / 12);
        }
        return sum + cost;
      }, 0);
  }, [items]);

  const handleMoveItemToVault = async (itemId: string, newVaultId: string) => {
    const updatedList = items.map(it => it.id === itemId ? { ...it, vault_id: newVaultId, updated_at: new Date().toISOString() } : it);
    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      const updatedSel = updatedList.find(x => x.id === itemId);
      if (updatedSel) setSelectedItem(updatedSel);
      const targetVaultName = vaults.find(v => v.id === newVaultId)?.name || "Bóveda";
      showToast(`¡Movido a "${targetVaultName}"!`);
    } catch (err: any) {
      showToast("Error al mover bóveda: " + err, "error");
    }
  };

  const handleTogglePin = async (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const target = items.find(x => x.id === itemId);
    if (!target) return;
    const newPinned = !target.is_pinned;
    const updatedList = items.map(it => it.id === itemId ? { ...it, is_pinned: newPinned, updated_at: new Date().toISOString() } : it);
    setItems(updatedList);
    if (selectedItem?.id === itemId) {
      setSelectedItem({ ...selectedItem, is_pinned: newPinned });
    }
    try {
      await invoke("save_items", { items: updatedList });
      showToast(newPinned ? (t.itemPinnedToast || "¡Elemento fijado al inicio!") : (t.itemUnpinnedToast || "Elemento desfijado"));
    } catch (err: any) {
      showToast("Error al fijar elemento: " + err, "error");
    }
  };

  const handleToggleFavorite = async (itemId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const target = items.find(x => x.id === itemId);
    if (!target) return;
    const newFav = !target.is_favorite;
    const updatedList = items.map(it => it.id === itemId ? { ...it, is_favorite: newFav, updated_at: new Date().toISOString() } : it);
    setItems(updatedList);
    if (selectedItem?.id === itemId) {
      setSelectedItem({ ...selectedItem, is_favorite: newFav });
    }
    try {
      await invoke("save_items", { items: updatedList });
      showToast(newFav ? (t.itemFavoriteToast || "¡Añadido a Favoritos!") : (t.itemUnfavoriteToast || "Eliminado de Favoritos"));
    } catch (err: any) {
      showToast("Error al guardar favorito: " + err, "error");
    }
  };

  const handleDeleteItem = async (id: string) => {
    const nowIso = new Date().toISOString();
    const updatedList = items.map(x => x.id === id ? { ...x, deleted_at: nowIso, vault_id: "trash" } : x);
    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      setSelectedItem(null);
      setIsEditing(false);
      showToast(t.movedToTrash);
    } catch (err: any) {
      showToast("Error al mover a la papelera: " + err, "error");
    }
  };

  const handleRestoreItem = async (id: string) => {
    const updatedList = items.map(x => {
      if (x.id === id) {
        return { ...x, deleted_at: undefined, vault_id: "default" };
      }
      return x;
    });
    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      setSelectedItem(null);
      showToast("Elemento restaurado");
    } catch (err: any) {
      showToast("Error al restaurar: " + err, "error");
    }
  };

  const handlePermanentDeleteItem = async (id: string) => {
    const itemToDelete = items.find(x => x.id === id);
    askConfirmation(t.confirmPermanentDelete, async () => {
      if (itemToDelete && itemToDelete.is_alias_email && itemToDelete.alias_id && itemToDelete.alias_provider) {
        try {
          const configItem = items.find(it => it.id === "email_alias_config");
          const activeToken = dec(aliasToken || (configItem ? configItem.password : "")).trim();
          const activeHost = aliasHost || (configItem ? configItem.url : "") || (itemToDelete.alias_provider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co");

          if (activeToken) {
            if (itemToDelete.alias_provider === "addy") {
              await fetch(`${activeHost}/api/v1/aliases/${itemToDelete.alias_id}/forget`, {
                method: "DELETE",
                headers: {
                  "Authorization": `Bearer ${activeToken}`,
                  "Content-Type": "application/json",
                  "X-Requested-With": "XMLHttpRequest"
                }
              });
            } else if (itemToDelete.alias_provider === "simplelogin") {
              await fetch(`${activeHost}/api/v1/aliases/${itemToDelete.alias_id}`, {
                method: "DELETE",
                headers: {
                  "Authentication": activeToken,
                  "Content-Type": "application/json"
                }
              });
            }
          }
        } catch (e) {
          console.warn("Could not delete remote alias from provider:", e);
        }
      }

      const updatedList = items.filter(x => x.id !== id);
      try {
        await invoke("save_items", { items: updatedList });
        setItems(updatedList);
        setSelectedItem(null);
        setIsEditing(false);
        showToast(language === "es" ? "Elemento y alias eliminados definitivamente" : "Item and alias permanently deleted");
      } catch (err: any) {
        showToast("Error al eliminar: " + err, "error");
      }
    }, { confirmText: t.deletePermanently, isDanger: true });
  };

  const handleEmptyTrash = async () => {
    askConfirmation(t.confirmEmptyTrash, async () => {
      const updatedList = items.filter(x => !x.deleted_at && x.vault_id !== "trash");
      try {
        await invoke("save_items", { items: updatedList });
        setItems(updatedList);
        setSelectedItem(null);
        showToast("Papelera vaciada correctamente");
      } catch (err: any) {
        showToast("Error al vaciar la papelera: " + err, "error");
      }
    }, { confirmText: t.emptyTrash, isDanger: true });
  };

  // Password Generator Trigger
  const handleGeneratePassword = useCallback(async () => {
    if (genType === "passphrase") {
      const words: string[] = [];
      for (let i = 0; i < genWordsCount; i++) {
        const randomWord = wordList[Math.floor(Math.random() * wordList.length)];
        words.push(randomWord);
      }
      setGeneratedPass(words.join("-"));
    } else {
      try {
        const password = await invoke<string>("generate_secure_password", {
          length: genLength,
          upper: genUpper,
          lower: genLower,
          digits: genDigits,
          symbols: genSymbols
        });
        setGeneratedPass(password);
      } catch (err: any) {
        showToast(err, "error");
      }
    }
  }, [genLength, genUpper, genLower, genDigits, genSymbols, genType, genWordsCount, wordList]);

  useEffect(() => {
    if (activeTab === "generator") {
      handleGeneratePassword();
    }
  }, [genLength, genUpper, genLower, genDigits, genSymbols, genType, genWordsCount, activeTab, handleGeneratePassword]);



  // Master Password Change Handler
  const handleChangeMasterPass = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPasswordChange !== confirmNewPasswordChange) {
      showToast("Las nuevas contraseñas no coinciden", "error");
      return;
    }
    if (newPasswordChange.length < 8) {
      showToast("La nueva contraseña debe tener al menos 8 caracteres", "error");
      return;
    }

    try {
      await invoke("change_master_password", {
        oldPassword: oldPasswordChange,
        newPassword: newPasswordChange
      });
      setOldPasswordChange("");
      setNewPasswordChange("");
      setConfirmNewPasswordChange("");
      showToast("Contraseña maestra cambiada exitosamente!");
    } catch (err: any) {
      showToast("Error: Contraseña anterior incorrecta o fallo de guardado", "error");
    }
  };

  const triggerHoneytokenEmergency = (itemTitle: string) => {
    try {
      navigator.clipboard.writeText("");
    } catch {}
    localStorage.setItem("umbrakey_honeytoken_alert", JSON.stringify({
      title: itemTitle,
      timestamp: new Date().toLocaleString()
    }));
    handleLockDb();
  };

  const handleToggleBulkMode = () => {
    if (isBulkMode) {
      setIsBulkMode(false);
      setSelectedItemIds([]);
    } else {
      setIsBulkMode(true);
    }
  };

  const handleBulkMoveToVault = async (targetVaultId: string) => {
    if (selectedItemIds.length === 0) return;
    const updatedList = items.map(it => selectedItemIds.includes(it.id) ? { ...it, vault_id: targetVaultId, updated_at: new Date().toISOString() } : it);
    try {
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      setSelectedItemIds([]);
      setIsBulkMode(false);
      showToast(`¡${selectedItemIds.length} elementos movidos!`);
    } catch (err: any) {
      showToast("Error en acción masiva: " + err, "error");
    }
  };

  const handleBulkDelete = async () => {
    if (selectedItemIds.length === 0) return;
    askConfirmation(`¿Mover ${selectedItemIds.length} elementos a la papelera?`, async () => {
      const nowIso = new Date().toISOString();
      const updatedList = items.map(it => selectedItemIds.includes(it.id) ? { ...it, deleted_at: nowIso, vault_id: "trash" } : it);
      try {
        await invoke("save_items", { items: updatedList });
        setItems(updatedList);
        setSelectedItemIds([]);
        setIsBulkMode(false);
        showToast("Elementos movidos a la papelera");
      } catch (err: any) {
        showToast("Error en eliminación masiva: " + err, "error");
      }
    }, { confirmText: t.bulkDelete, isDanger: true });
  };

  const logAccessAction = async (itemId: string, actionName: string) => {
    const nowIso = new Date().toLocaleString();
    const updatedList = items.map(it => {
      if (it.id === itemId) {
        const logs = [{ timestamp: nowIso, action: actionName }, ...(it.access_logs || [])].slice(0, 15);
        return { ...it, access_logs: logs };
      }
      return it;
    });
    setItems(updatedList);
    if (selectedItem?.id === itemId) {
      const logs = [{ timestamp: nowIso, action: actionName }, ...(selectedItem.access_logs || [])].slice(0, 15);
      setSelectedItem({ ...selectedItem, access_logs: logs });
    }
    try {
      await invoke("save_items", { items: updatedList });
    } catch {}
  };

  // Copy to Clipboard with Feedback and Auto-Clear (Security Hardening)
  const copyToClipboard = (text: string, fieldId: string, item?: PasswordItem) => {
    if (item?.is_honeytoken || selectedItem?.is_honeytoken) {
      triggerHoneytokenEmergency((item || selectedItem)?.title || "Registro Trampa");
      return;
    }
    navigator.clipboard.writeText(text);
    setCopiedField(fieldId);
    showToast("Copiado al portapapeles!");
    
    // Audit Log Access
    const targetId = item?.id || selectedItem?.id;
    if (targetId) {
      const actionName = fieldId.includes("user") ? (t.accessLogCopyUser || "Copiado de usuario")
        : fieldId.includes("pass") || fieldId.includes("hist") ? (t.accessLogCopyPass || "Copiado de contraseña")
        : fieldId.includes("otp") ? (t.accessLogCopyOtp || "Copiado de código 2FA")
        : "Copiado de datos";
      logAccessAction(targetId, actionName);
    }
    
    // Clear any existing clipboard timer
    if (clipboardTimerRef.current) {
      clearTimeout(clipboardTimerRef.current);
    }
    
    // Clear clipboard automatically after 20 seconds
    clipboardTimerRef.current = setTimeout(async () => {
      try {
        const currentText = await navigator.clipboard.readText();
        // Clear only if the user hasn't copied something else in the meantime
        if (currentText === text) {
          await navigator.clipboard.writeText("");
          showToast("Portapapeles limpiado por seguridad", "error");
        }
      } catch {
        // Fallback: if browser permissions block reading, overwrite it anyway
        await navigator.clipboard.writeText("");
        showToast("Portapapeles limpiado por seguridad", "error");
      }
    }, 20000);
    
    setTimeout(() => {
      setCopiedField(null);
    }, 1500);
  };



  // Settings Database Export/Import (Supports JSON, CSV, TXT, XML, 1PUX, 1PIF, ZIP, PGP)
  const handleExportBackup = () => {
    setExportMasterPassword("");
    setExportPassphrase("");
    setShowExportModal(true);
  };

  const executeExport = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!exportMasterPassword.trim()) {
      showToast(language === "es" ? "Ingresa tu Clave Maestra para verificar la exportación" : "Enter your Master Password to verify export", "error");
      return;
    }

    setIsExporting(true);
    try {
      // Verify Master Password against database (works in both Desktop App and Browser Extension)
      await invoke("unlock_db", { masterPassword: exportMasterPassword });

      const { blob, filename } = await exportVault(items.map(deobfuscateItem), exportFormat, exportPassphrase);
      const url = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", url);
      downloadAnchor.setAttribute("download", filename);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      URL.revokeObjectURL(url);
      setShowExportModal(false);
      setExportPassphrase("");
      setExportMasterPassword("");
      showToast(t.exportSuccess || "¡Respaldo exportado exitosamente!");
    } catch (err: any) {
      showToast(language === "es" ? "Clave Maestra incorrecta. Exportación denegada." : "Incorrect Master Password. Export denied.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const processImportFile = async (file: File, passphrase?: string) => {
    try {
      const importedItems = await parseImportFile(file, passphrase);
      if (importedItems.length === 0) {
        showToast("El archivo no contiene elementos válidos para importar", "error");
        return;
      }

      const shouldOverwrite = items.length === 0;
      const confirmMessage = shouldOverwrite
        ? `¿Deseas importar ${importedItems.length} elementos en tu bóveda?`
        : `¿Deseas importar y fusionar ${importedItems.length} elementos en tu bóveda?`;

      askConfirmation(confirmMessage, async () => {
        try {
          const mergedList = await invoke<PasswordItem[]>("import_items_json", {
            jsonString: JSON.stringify(importedItems),
            overwrite: shouldOverwrite
          });
          setItems(mergedList.map(obfuscateItem));
          setSelectedItem(null);
          showToast(t.importSuccess || "¡Elementos importados exitosamente!");
        } catch (err: any) {
          showToast("Error al guardar importación: " + err, "error");
        }
      }, { isDanger: false, confirmText: t.importBtn });
    } catch (err: any) {
      if (err.message === "PGP_PASSPHRASE_REQUIRED") {
        setImportPgpModal({ file, passphrase: "" });
      } else {
        showToast("Error al procesar archivo: " + err.message, "error");
      }
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processImportFile(file);
    e.target.value = "";
  };

  const handleGenerateAliasForForm = async () => {
    const configItem = items.find(it => it.id === "email_alias_config");
    const activeProvider = aliasProvider !== "none" ? aliasProvider : ((configItem?.username || "none") as any);
    if (activeProvider === "none") {
      showToast(language === "es" ? "Por favor activa Addy.io o SimpleLogin en Ajustes -> Alias" : "Please enable Addy.io or SimpleLogin in Settings", "error");
      return;
    }

    const activeToken = dec(aliasToken || configItem?.password || "").trim();
    const activeHost = (aliasHost || configItem?.url || (activeProvider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co")).replace(/\/+$/, "");

    if (!activeToken) {
      showToast(language === "es" ? "Por favor ingresa tu API Key en Ajustes -> Alias" : "Please enter your API Key in Settings", "error");
      return;
    }

    const domain = getDomain(editItem.url || "mybitlock.app");
    showToast(language === "es" ? "Generando alias..." : "Generating alias...");
    try {
      let email = "";
      let metadata: any = {};
      if (activeProvider === "addy") {
        let targetDomain = "anonaddy.me";
        let targetFormat = "random_characters";

        try {
          const domainOptsRes = await fetch(`${activeHost}/api/v1/domain-options`, {
            headers: {
              "Authorization": `Bearer ${activeToken}`,
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest"
            }
          });
          if (domainOptsRes.ok) {
            const optsData = await domainOptsRes.json();
            const dData = optsData.data || optsData;
            if (dData.defaultAliasDomain) {
              targetDomain = dData.defaultAliasDomain;
            } else if (dData.sharedDomains && dData.sharedDomains.length > 0) {
              targetDomain = dData.sharedDomains[0];
            }
            if (dData.defaultAliasFormat) {
              targetFormat = dData.defaultAliasFormat;
            }
          }
        } catch (e) {
          console.warn("Could not fetch Addy.io domain options:", e);
        }

        const res = await fetch(`${activeHost}/api/v1/aliases`, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${activeToken}`,
            "Content-Type": "application/json",
            "X-Requested-With": "XMLHttpRequest"
          },
          body: JSON.stringify({
            domain: targetDomain,
            format: targetFormat,
            description: `Umbra Pass: ${domain}`
          })
        });

        if (!res.ok) {
          let errMsg = `Addy.io error ${res.status}`;
          try {
            const errData = await res.json();
            if (errData.message) errMsg = errData.message;
          } catch {}
          throw new Error(errMsg);
        }

        const data = await res.json();
        email = data.data.email;
        metadata = {
          is_alias_email: true,
          alias_id: data.data.id,
          alias_provider: "addy",
          alias_status: "active"
        };
      } else if (activeProvider === "simplelogin") {
        let host = activeHost || "https://app.simplelogin.io";
        if (host.includes("simplelogin.co")) host = host.replace("simplelogin.co", "simplelogin.io");

        const endpoints = [
          `${host}/api/alias/random/new?hostname=${encodeURIComponent(domain)}`,
          `${host}/api/v1/alias/random/new?hostname=${encodeURIComponent(domain)}`,
          `${host}/api/v1/aliases/random/new?hostname=${encodeURIComponent(domain)}`
        ];

        let apiRes: Response | null = null;
        let lastErr: Error | null = null;

        for (const ep of endpoints) {
          try {
            const res = await fetch(ep, {
              method: "POST",
              headers: {
                "Authentication": activeToken,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({ note: `Umbra Pass: ${domain}` })
            });
            if (res.ok) {
              apiRes = res;
              break;
            } else {
              let msg = `SimpleLogin error ${res.status}`;
              try {
                const errData = await res.json();
                if (errData.error) msg = errData.error;
                else if (errData.message) msg = errData.message;
              } catch {}
              lastErr = new Error(msg);
            }
          } catch (e: any) {
            lastErr = e;
          }
        }

        if (!apiRes) throw lastErr || new Error("Failed to generate SimpleLogin alias");

        const data = await apiRes.json();
        email = data.alias;
        metadata = {
          is_alias_email: true,
          alias_id: data.id ? data.id.toString() : "",
          alias_provider: "simplelogin",
          alias_status: "active"
        };
      }
      if (email) {
        setEditItem(prev => ({
          ...prev,
          username: email,
          is_alias_email: true,
          alias_id: metadata.alias_id,
          alias_provider: metadata.alias_provider,
          alias_status: metadata.alias_status
        }));
        showToast(language === "es" ? "¡Alias generado!" : "Alias generated!");
      }
    } catch (e: any) {
      console.error(e);
      showToast(language === "es" ? "Error al generar alias: " + e.message : "Error generating alias: " + e.message, "error");
    }
  };

  const [aliasToggleLoading, setAliasToggleLoading] = useState<boolean>(false);

  const handleToggleAlias = async (item: PasswordItem) => {
    if (!item.alias_id || !item.alias_provider) return;
    setAliasToggleLoading(true);
    showToast(language === "es" ? "Cambiando estado de alias..." : "Toggling alias state...");
    try {
      const configItem = items.find(it => it.id === "email_alias_config");
      const activeToken = dec(aliasToken || configItem?.password || "").trim();
      const activeHost = (aliasHost || configItem?.url || (item.alias_provider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co")).replace(/\/+$/, "");

      if (!activeToken) {
        throw new Error(language === "es" ? "Falta la API Key en Ajustes -> Integraciones" : "Missing API Key in Settings -> Integrations");
      }

      const isCurrentlyActive = item.alias_status !== "deactivated";
      const newStatus = isCurrentlyActive ? "deactivated" : "active";
      if (item.alias_provider === "addy") {
        if (isCurrentlyActive) {
          const res = await fetch(`${activeHost}/api/v1/active-aliases/${item.alias_id}`, {
            method: "DELETE",
            headers: {
              "Authorization": `Bearer ${activeToken}`,
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest"
            }
          });
          if (!res.ok) {
            let errMsg = `Addy.io error ${res.status}`;
            try {
              const errData = await res.json();
              if (errData.message) errMsg = errData.message;
            } catch {}
            throw new Error(errMsg);
          }
        } else {
          const res = await fetch(`${activeHost}/api/v1/active-aliases`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${activeToken}`,
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest"
            },
            body: JSON.stringify({ id: item.alias_id })
          });
          if (!res.ok) {
            let errMsg = `Addy.io error ${res.status}`;
            try {
              const errData = await res.json();
              if (errData.message) errMsg = errData.message;
            } catch {}
            throw new Error(errMsg);
          }
        }
      } else if (item.alias_provider === "simplelogin") {
        const res = await fetch(`${activeHost}/api/v1/aliases/${item.alias_id}/toggle`, {
          method: "POST",
          headers: {
            "Authentication": activeToken,
            "Content-Type": "application/json"
          }
        });
        if (!res.ok) throw new Error("Failed SimpleLogin response: " + res.status);
      }
      const updatedList = items.map(it => {
        if (it.id === item.id) {
          return { ...it, alias_status: newStatus };
        }
        return it;
      });
      await invoke("save_items", { items: updatedList });
      setItems(updatedList);
      setSelectedItem(prev => prev && prev.id === item.id ? { ...prev, alias_status: newStatus } : prev);
      showToast(
        language === "es" 
          ? (newStatus === "active" ? "Alias activado en Addy.io" : "Alias desactivado en Addy.io")
          : (newStatus === "active" ? "Alias activated on Addy.io" : "Alias deactivated on Addy.io")
      );
    } catch (e: any) {
      console.error(e);
      showToast(language === "es" ? "Error al cambiar estado: " + e.message : "Error toggling state: " + e.message, "error");
    } finally {
      setAliasToggleLoading(false);
    }
  };

  const handleDeleteRemoteAlias = async (item: PasswordItem) => {
    if (!item.alias_id || !item.alias_provider) return;
    askConfirmation(
      language === "es" ? `¿Eliminar este alias (${item.username}) por completo de tu cuenta de Addy.io?` : `Permanently delete alias (${item.username}) from Addy.io dashboard?`,
      async () => {
        setAliasToggleLoading(true);
        try {
          const configItem = items.find(it => it.id === "email_alias_config");
          const activeToken = dec(aliasToken || configItem?.password || "").trim();
          const activeHost = (aliasHost || configItem?.url || (item.alias_provider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co")).replace(/\/+$/, "");

          if (!activeToken) {
            throw new Error(language === "es" ? "Falta la API Key en Ajustes -> Integraciones" : "Missing API Key in Settings -> Integrations");
          }

          if (item.alias_provider === "addy") {
            const res = await fetch(`${activeHost}/api/v1/aliases/${item.alias_id}/forget`, {
              method: "DELETE",
              headers: {
                "Authorization": `Bearer ${activeToken}`,
                "Content-Type": "application/json",
                "X-Requested-With": "XMLHttpRequest"
              }
            });
            if (!res.ok) {
              let errMsg = `Addy.io error ${res.status}`;
              try {
                const errData = await res.json();
                if (errData.message) errMsg = errData.message;
              } catch {}
              throw new Error(errMsg);
            }
          } else if (item.alias_provider === "simplelogin") {
            const res = await fetch(`${activeHost}/api/v1/aliases/${item.alias_id}`, {
              method: "DELETE",
              headers: {
                "Authentication": activeToken,
                "Content-Type": "application/json"
              }
            });
            if (!res.ok) throw new Error("Failed SimpleLogin response: " + res.status);
          }

          showToast(language === "es" ? "Alias eliminado del servidor remoto" : "Remote alias deleted from dashboard");
        } catch (e: any) {
          console.error(e);
          showToast(language === "es" ? "Error al eliminar alias remoto: " + e.message : "Error deleting remote alias: " + e.message, "error");
        } finally {
          setAliasToggleLoading(false);
        }
      },
      { confirmText: language === "es" ? "Eliminar de Addy.io" : "Delete from Addy.io", isDanger: true }
    );
  };

  const handleSaveAliasConfig = async () => {
    let updatedItems = [...items];
    const index = updatedItems.findIndex(it => it.id === "email_alias_config");
    
    const configItem: PasswordItem = {
      id: "email_alias_config",
      title: "Email Alias Config",
      category: "settings",
      username: aliasProvider,
      password: dec(aliasToken),
      url: aliasHost || (aliasProvider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co"),
      notes: "",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    } as any;

    if (index >= 0) {
      updatedItems[index] = configItem;
    } else {
      updatedItems.push(configItem);
    }
    
    try {
      await invoke("save_items", { items: updatedItems });
      setItems(updatedItems);
      showToast(language === "es" ? "Configuración de alias guardada" : "Alias settings saved");
    } catch (e: any) {
      console.error(e);
      showToast(language === "es" ? "Error al guardar configuración" : "Error saving settings", "error");
    }
  };

  const handleFactoryReset = () => {
    setResetMasterPasswordInput("");
    setResetConfirmPhraseInput("");
    setShowResetMasterPass(false);
    setShowFactoryResetModal(true);
  };

  const handleConfirmFactoryResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    // 1. Verify Master Password against backend Rust database
    try {
      await invoke("unlock_db", { masterPassword: resetMasterPasswordInput });
    } catch (err: any) {
      showToast(t.incorrectMasterPass, "error");
      return;
    }

    // 2. Verify Security Confirmation Phrase
    const targetPhrase = (t.confirmPhrase || "BORRAR MI BOVEDA").trim().toUpperCase();
    if (resetConfirmPhraseInput.trim().toUpperCase() !== targetPhrase) {
      showToast(t.phraseMismatch, "error");
      return;
    }

    // 3. High-Security Checks PASSED! Execute Factory Reset!
    try {
      await invoke("delete_db");
      localStorage.clear();
      setShowFactoryResetModal(false);
      setDbExists(false);
      setIsUnlocked(false);
      setItems([]);
      setSelectedItem(null);
      setIsEditing(false);
      setPinEnabled(false);
      setUsePinMode(false);
      setMasterPassword("");
      setConfirmPassword("");
      showToast(t.factoryResetSuccess);
    } catch (err: any) {
      showToast("Error: " + err, "error");
    }
  };

  // Filter and Search items list
  const filteredItems = useMemo(() => {
    let list = items;

    // Filter by Vault / Favorites / Trash
    if (selectedVaultFilter === "trash") {
      list = list.filter(x => x.deleted_at || x.vault_id === "trash");
    } else {
      list = list.filter(x => !x.deleted_at && x.vault_id !== "trash");

      if (selectedVaultFilter === "favorites") {
        list = list.filter(x => x.is_favorite);
      } else if (selectedVaultFilter !== "all") {
        list = list.filter(x => (x.vault_id || "default") === selectedVaultFilter);
      }
    }

    if (selectedTagFilter) {
      list = list.filter(x => x.tags && x.tags.includes(selectedTagFilter));
    }

    if (activeTab !== "all" && activeTab !== "generator" && activeTab !== "settings") {
      if (activeTab === "alias") {
        list = list.filter(x => x.category === "alias" || x.is_alias_email);
      } else {
        list = list.filter(x => x.category === activeTab);
      }
    }
    
    if (searchQuery.trim() !== "") {
      const q = searchQuery.toLowerCase();
      list = list.filter(x => 
        fuzzySearchMatch(q, x.title) ||
        (x.username && fuzzySearchMatch(q, x.username)) ||
        (x.url && fuzzySearchMatch(q, x.url)) ||
        (x.notes && fuzzySearchMatch(q, x.notes)) ||
        (x.tags && x.tags.some(tg => fuzzySearchMatch(q, tg)))
      );
    }
    
    // Sort logic:
    // 1. PINNED items ALWAYS at the top!
    // 2. FAVORITES right after pinned items (auto-move to top)!
    // 3. Custom Drag & Drop order (custom_order)!
    // 4. Title localeCompare fallback
    return [...list].sort((a, b) => {
      if (a.is_pinned && !b.is_pinned) return -1;
      if (!a.is_pinned && b.is_pinned) return 1;

      if (a.is_favorite && !b.is_favorite) return -1;
      if (!a.is_favorite && b.is_favorite) return 1;

      const orderA = a.custom_order !== undefined ? a.custom_order : 999999;
      const orderB = b.custom_order !== undefined ? b.custom_order : 999999;
      if (orderA !== orderB) return orderA - orderB;

      return a.title.localeCompare(b.title);
    });
  }, [items, selectedVaultFilter, activeTab, searchQuery, selectedTagFilter]);

  // Drag and Drop States & Drop Handler for Reordering Items
  const [draggedItemId, setDraggedItemId] = useState<string | null>(null);
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null);

  const handleCardDrop = async (targetItemId: string) => {
    if (!draggedItemId || draggedItemId === targetItemId) {
      setDraggedItemId(null);
      setDragOverItemId(null);
      return;
    }

    const currentList = [...filteredItems];
    const fromIdx = currentList.findIndex(it => it.id === draggedItemId);
    const toIdx = currentList.findIndex(it => it.id === targetItemId);

    if (fromIdx === -1 || toIdx === -1) {
      setDraggedItemId(null);
      setDragOverItemId(null);
      return;
    }

    const [draggedObj] = currentList.splice(fromIdx, 1);
    currentList.splice(toIdx, 0, draggedObj);

    const orderMap = new Map<string, number>();
    currentList.forEach((it, idx) => {
      orderMap.set(it.id, idx);
    });

    const newItems = items.map(it => {
      if (orderMap.has(it.id)) {
        return { ...it, custom_order: orderMap.get(it.id)! };
      }
      return it;
    });

    setItems(newItems);
    setDraggedItemId(null);
    setDragOverItemId(null);

    try {
      await invoke("save_items", { items: newItems.map(deobfuscateItem) });
      showToast(language === "es" ? "Orden de elementos actualizado" : "Item order updated");
    } catch (err) {
      console.error("Failed to save reordered items:", err);
    }
  };

  // Handle Tab Switch
  const switchTab = (tab: string) => {
    setActiveTab(tab);
    setSelectedItem(null);
    setIsEditing(false);
    setShowPasswordInDetails(false);
  };

  // Form helpers
  const handleFieldChange = (key: keyof PasswordItem, value: any) => {
    setEditItem(prev => ({ ...prev, [key]: value }));
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    if (file.size > 1024 * 1024) {
      showToast("La imagen es demasiado grande. Límite: 1MB", "error");
      return;
    }
    
    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      if (base64) {
        handleFieldChange("custom_icon", base64);
        showToast("Icono de cuenta actualizado!");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleMinimizeWindow = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isExtension) {
      try {
        const appWin = getCurrentWindow();
        await appWin.minimize();
      } catch (err) {
        console.error("Minimize error:", err);
      }
    }
  };

  const handleToggleMaximizeWindow = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isExtension) {
      try {
        const appWin = getCurrentWindow();
        const isMax = await appWin.isMaximized();
        if (isMax) {
          await appWin.unmaximize();
        } else {
          await appWin.maximize();
        }
      } catch (err) {
        console.error("Maximize error:", err);
      }
    }
  };

  const handleCloseWindow = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isExtension) {
      try {
        const appWin = getCurrentWindow();
        await appWin.close();
      } catch (err) {
        console.error("Close error:", err);
      }
    }
  };

  const renderTitleBar = () => {
    return (
      <header className="custom-titlebar">
        <div className="custom-titlebar-left" data-tauri-drag-region>
          <img src="/logo.png" alt="Umbra Pass" className="custom-titlebar-logo" data-tauri-drag-region />
          <span className="custom-titlebar-title" data-tauri-drag-region>Umbra Pass</span>
        </div>
        {!isExtension && (
          <div className="custom-titlebar-controls">
            <button 
              type="button" 
              className="titlebar-btn" 
              onClick={handleMinimizeWindow}
              title="Minimizar"
            >
              <svg width="10" height="1" viewBox="0 0 10 1">
                <rect width="10" height="1" fill="currentColor" />
              </svg>
            </button>
            <button 
              type="button" 
              className="titlebar-btn" 
              onClick={handleToggleMaximizeWindow}
              title="Maximizar / Restaurar"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <rect x="1" y="1" width="8" height="8" rx="1" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            </button>
            <button 
              type="button" 
              className="titlebar-btn close" 
              onClick={handleCloseWindow}
              title="Cerrar"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                <path d="M1 1L9 9M9 1L1 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        )}
      </header>
    );
  };

  // Screen Rendering logic
  if (!isUnlocked) {
    if (generatedRecoveryKey) {
      // Screen to display generated recovery key
      const handleCopyKey = () => {
        navigator.clipboard.writeText(generatedRecoveryKey);
        showToast("Clave copiada!");
      };

      return (
        <div className={`auth-wrapper ${hasActiveBg ? 'has-bg' : ''}`} style={themeStyles}>
          {renderTitleBar()}
          <div className="auth-content">
            {renderAppBackground()}
            <div className="auth-card" style={{ width: "420px" }}>
              <h2>{(t as any).savedRecoveryKeyTitle || "Clave de Recuperación"}</h2>
              <p>{(t as any).savedRecoveryKeyDesc || "Guarda este código en un lugar físico seguro. Esta clave es la única forma de recuperar tus datos si olvidas tu contraseña."}</p>
              
              <div className="recovery-display-box" style={{
                background: "rgba(0, 0, 0, 0.25)",
                border: "1px solid var(--border-color)",
                padding: "16px",
                borderRadius: "10px",
                fontFamily: "monospace",
                fontSize: "15px",
                letterSpacing: "1px",
                color: "#ffffff",
                fontWeight: "bold",
                textAlign: "center",
                margin: "20px 0"
              }}>
                {generatedRecoveryKey}
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "16px" }}>
                {/* Row 1: Side-by-side equal width buttons */}
                <div style={{ display: "flex", gap: "10px" }}>
                  <button 
                    onClick={handleCopyKey} 
                    className="btn" 
                    style={{
                      flex: 1,
                      background: "rgba(255, 255, 255, 0.05)",
                      border: "1px solid var(--border-color)",
                      color: "var(--text-primary)",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      fontSize: "13px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px"
                    }}
                  >
                    <IconCopy /> {t.copy}
                  </button>
                  
                  <button 
                    onClick={handleDownloadRecoveryKeyFile} 
                    className="btn" 
                    style={{
                      flex: 1,
                      background: "rgba(255, 255, 255, 0.05)",
                      border: "1px solid var(--border-color)",
                      color: "var(--text-primary)",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      fontSize: "13px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: "6px",
                      whiteSpace: "nowrap"
                    }}
                  >
                    <IconDownload /> Guardar
                  </button>
                </div>

                {/* Row 2: Full width Go to Manager button below */}
                <button 
                  onClick={() => { setIsUnlocked(true); setGeneratedRecoveryKey(null); }} 
                  className="btn btn-primary"
                  style={{
                    width: "100%",
                    padding: "12px",
                    borderRadius: "8px",
                    fontSize: "13px",
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "6px"
                  }}
                >
                  <IconUnlock /> {t.goToVaultBtn}
                </button>
              </div>
            </div>
            {toast && (
              <div className="toast-container">
                <div className={`toast ${toast.type}`}>
                  <div className="toast-icon">
                    {toast.type === "success" ? <IconCheck /> : <IconLock />}
                  </div>
                  {toast.message}
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }

    if (showRecoveryScreen) {
      if (recoverySuccess) {
        // Step 2 of Recovery: Reset Master Password
        return (
          <div className={`auth-wrapper ${hasActiveBg ? 'has-bg' : ''}`} style={themeStyles}>
            {renderTitleBar()}
            <div className="auth-content">
              {renderAppBackground()}
              <div className="auth-card">
                <h2>{t.newMasterPassTitle}</h2>
                <p>{t.newMasterPassDesc}</p>
                
                <form onSubmit={handleResetMasterPassword}>
                  <div className="form-group">
                    <label>{t.newMasterPassTitle}</label>
                    <div className="input-container">
                      <input
                        type={showAuthPass ? "text" : "password"}
                        className="input-field"
                        placeholder="Nueva contraseña maestra..."
                        value={newMasterPassword}
                        onChange={(e) => setNewMasterPassword(e.target.value)}
                        required
                      />
                    {showPasswordToggleEye && (
                      <button
                        type="button"
                        className="password-toggle-btn"
                        onClick={() => setShowAuthPass(!showAuthPass)}
                      >
                        {showAuthPass ? <IconEyeOff /> : <IconEye />}
                      </button>
                    )}
                    </div>
                    {newMasterPassword && (
                      <div>
                        <div className="strength-meter">
                          {[...Array(4)].map((_, i) => (
                            <div
                              key={i}
                              className={`strength-bar ${i < newMasterPasswordStrength ? strengthColors[newMasterPasswordStrength] : ""}`}
                            />
                          ))}
                        </div>
                        <div className="strength-text">
                          Seguridad: <strong>{strengthLabel[newMasterPasswordStrength]}</strong>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="form-group">
                    <label>{t.confirmNewPass}</label>
                    <input
                      type={showAuthPass ? "text" : "password"}
                      className="input-field"
                      placeholder="Repite la contraseña..."
                      value={newConfirmPassword}
                      onChange={(e) => setNewConfirmPassword(e.target.value)}
                      required
                    />
                  </div>

                  <button type="submit" className="btn btn-primary">
                    <IconKey /> {t.resetBtn}
                  </button>
                </form>
              </div>
              {toast && (
                <div className="toast-container">
                  <div className={`toast ${toast.type}`}>
                    <div className="toast-icon">
                      {toast.type === "success" ? <IconCheck /> : <IconLock />}
                    </div>
                    {toast.message}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      } else {
        // Step 1 of Recovery: Input Recovery Key
        return (
          <div className={`auth-wrapper ${hasActiveBg ? 'has-bg' : ''}`} style={themeStyles}>
            {renderTitleBar()}
            <div className="auth-content">
              {renderAppBackground()}
              <div className="auth-card">
                <h2>{t.recoveryTitle}</h2>
                <p>{t.recoveryDesc}</p>
                
                <form onSubmit={handleVerifyRecoveryKey}>
                  <div className="form-group">
                    <label>Clave de Recuperación</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="UMBRA-XXXX-XXXX-XXXX-XXXX"
                      style={{ fontFamily: "monospace", fontSize: "14px", textTransform: "uppercase", letterSpacing: "0.5px" }}
                      value={recoveryInputKey}
                      onChange={(e) => setRecoveryInputKey(e.target.value)}
                      required
                      autoFocus
                    />
                  </div>

                  <div style={{ display: "flex", gap: "10px", justifyContent: "center", marginTop: "10px" }}>
                    <button type="button" onClick={handleCancelRecovery} className="btn" style={{
                      background: "rgba(255, 255, 255, 0.05)",
                      border: "1px solid var(--border-color)",
                      color: "var(--text-primary)",
                      width: "auto",
                      minWidth: "100px",
                      padding: "10px 16px",
                      borderRadius: "8px",
                      fontSize: "13px"
                    }}>
                      {t.backBtn}
                    </button>
                    
                    <button type="submit" className="btn btn-primary">
                      {t.verifyBtn}
                    </button>
                  </div>
                </form>
              </div>
              {toast && (
                <div className="toast-container">
                  <div className={`toast ${toast.type}`}>
                    <div className="toast-icon">
                      {toast.type === "success" ? <IconCheck /> : <IconLock />}
                    </div>
                    {toast.message}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      }
    }

    if (isExtension && !extensionTokenSet) {
      return (
        <div className="auth-wrapper" style={themeStyles}>
          {renderTitleBar()}
          <div className="auth-content">
            <div className="auth-card" style={{ width: "360px", padding: "24px", textAlign: "center" }}>
              <h2 style={{ fontSize: "16px", fontWeight: 700, marginBottom: "8px" }}>Vincular Extensión</h2>
              <p style={{ color: "var(--text-secondary)", fontSize: "11px", lineHeight: "1.6", marginBottom: "20px" }}>
                Copia el Token de Vinculación en los Ajustes de Umbra Pass (Seguridad &gt; Integración de Navegador) de la aplicación de escritorio y pégalo abajo:
              </p>
              <input
                type="password"
                className="input-field"
                placeholder="Pegar token de vinculación..."
                style={{ textAlign: "center", marginBottom: "16px" }}
                id="setup-token-input"
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const input = document.getElementById("setup-token-input") as HTMLInputElement;
                  const val = input?.value.trim();
                  if (val) {
                    const winChrome = (window as any).chrome;
                    if (winChrome && winChrome.storage) {
                      winChrome.storage.local.set({ umbrakey_extension_token: val }, () => {
                        setExtensionTokenSet(true);
                        window.location.reload();
                      });
                    }
                  }
                }}
              >
                Vincular Extensión
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (!dbExists) {
      // Setup master password
      return (
        <div className={`auth-wrapper ${hasActiveBg ? 'has-bg' : ''}`} style={themeStyles}>
          {renderTitleBar()}
          <div className="auth-content">
            {renderAuthLanguageSwitcher()}
            {renderAppBackground()}
            <div className="auth-card">
              <h2>{t.createVaultTitle}</h2>
              <p>{t.createVaultDesc}</p>
              
              <form onSubmit={handleCreateDb}>
                <div className="form-group">
                  <label>{t.oldPass}</label>
                  <div className="input-container">
                    <input
                      type={showAuthPass ? "text" : "password"}
                      className="input-field"
                      placeholder="Contraseña Maestra fuerte..."
                      value={masterPassword}
                      onChange={(e) => setMasterPassword(e.target.value)}
                      required
                    />
                    {showPasswordToggleEye && (
                      <button
                        type="button"
                        className="password-toggle-btn"
                        onClick={() => setShowAuthPass(!showAuthPass)}
                      >
                        {showAuthPass ? <IconEyeOff /> : <IconEye />}
                      </button>
                    )}
                  </div>
                  {masterPassword && (
                    <div>
                      <div className="strength-meter">
                        {[...Array(4)].map((_, i) => (
                          <div
                            key={i}
                            className={`strength-bar ${i < masterPasswordStrength ? strengthColors[masterPasswordStrength] : ""}`}
                          />
                        ))}
                      </div>
                      <div className="strength-text">
                        Seguridad: <strong>{strengthLabel[masterPasswordStrength]}</strong>
                      </div>
                    </div>
                  )}
                </div>

                <div className="form-group">
                  <label>{t.confirmNewPass}</label>
                  <input
                    type={showAuthPass ? "text" : "password"}
                    className="input-field"
                    placeholder="Repite la contraseña..."
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                  />
                </div>

                <button type="submit" className="btn btn-primary" style={{ marginTop: "10px" }}>
                  <IconKey /> {t.createVaultBtn}
                </button>
              </form>
            </div>
            {toast && (
              <div className="auth-toast-container">
                <div className={`toast ${toast.type}`}>
                  <div className="toast-icon">
                    {toast.type === "success" ? <IconCheck /> : <IconLock />}
                  </div>
                  {toast.message}
                </div>
              </div>
            )}
          </div>
        </div>
      );
    }

    // Lock screen
    return (
      <div className={`auth-wrapper ${hasActiveBg ? 'has-bg' : ''}`} style={themeStyles}>
        {renderTitleBar()}
        <div className="auth-content">
          {renderAuthLanguageSwitcher()}
          {renderAppBackground()}
          <div className="auth-card">

          {pinEnabled && usePinMode ? (
            <>
              <h2 style={{ marginBottom: "20px" }}>{t.enterPin}</h2>
              
              <form onSubmit={handleUnlockWithPin}>
                <div className="form-group">
                  <div className="input-container">
                    <input
                      type={showPinPass ? "text" : "password"}
                      maxLength={6}
                      className="input-field"
                      style={{ textAlign: "center", fontSize: "24px", letterSpacing: "8px", fontFamily: "monospace" }}
                      placeholder="••••••"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                      autoFocus
                      required
                    />
                    {showPasswordToggleEye && (
                      <button
                        type="button"
                        className="password-toggle-btn"
                        style={{ color: "#e2e8f0" }}
                        onClick={() => setShowPinPass(!showPinPass)}
                      >
                        {showPinPass ? <IconEyeOff /> : <IconEye />}
                      </button>
                    )}
                  </div>
                </div>

                {showVisualPinPad && scrambledDigits.length > 0 && (
                  <div className="pin-pad-grid">
                    {scrambledDigits.slice(0, 9).map(num => (
                      <button key={num} type="button" className="pin-pad-btn" onClick={() => handlePinPadPress(num)}>
                        {num}
                      </button>
                    ))}
                    <button type="button" className="pin-pad-btn pin-pad-action" onClick={() => handlePinPadPress("clear")} title="Borrar todo">
                      ✕
                    </button>
                    {scrambledDigits.slice(9, 10).map(num => (
                      <button key={num} type="button" className="pin-pad-btn" onClick={() => handlePinPadPress(num)}>
                        {num}
                      </button>
                    ))}
                    <button type="button" className="pin-pad-btn pin-pad-action" onClick={() => handlePinPadPress("backspace")} title="Retroceder">
                      ⌫
                    </button>
                  </div>
                )}

                <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "6px", alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => setUsePinMode(false)}
                    className="auth-action-link"
                  >
                    {t.useMasterPass}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowRecoveryScreen(true)}
                    className="auth-action-link subtle"
                  >
                    {t.forgotPassBtn}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <h2>{t.unlockTitle}</h2>
              <p>{t.unlockDesc}</p>
              
              <form onSubmit={handleUnlockDb}>
                <div className="form-group">
                  <div className="input-container">
                    <input
                      type={showAuthPass ? "text" : "password"}
                      className="input-field"
                      placeholder={t.oldPass}
                      value={masterPassword}
                      onChange={(e) => setMasterPassword(e.target.value)}
                      autoFocus
                      required
                    />
                    {showPasswordToggleEye && (
                      <button
                        type="button"
                        className="password-toggle-btn"
                        style={{ color: "#e2e8f0" }}
                        onClick={() => setShowAuthPass(!showAuthPass)}
                      >
                        {showAuthPass ? <IconEyeOff /> : <IconEye />}
                      </button>
                    )}
                  </div>
                </div>

                <button type="submit" className="btn btn-primary">
                  <IconUnlock /> {t.unlockBtn}
                </button>

                <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "6px", alignItems: "center" }}>
                  {pinEnabled && (
                    <button
                      type="button"
                      onClick={() => setUsePinMode(true)}
                      className="auth-action-link"
                      style={{ fontWeight: 600 }}
                    >
                      {t.usePin}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowRecoveryScreen(true)}
                    className="auth-action-link subtle"
                  >
                    {t.forgotPassBtn}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
        {toast && (
          <div className="auth-toast-container">
            <div className={`toast ${toast.type}`}>
              <div className="toast-icon">
                {toast.type === "success" ? <IconCheck /> : <IconLock />}
              </div>
              {toast.message}
            </div>
          </div>
        )}
        </div>
      </div>
    );
  }

  // Dashboard Main Screen
  return (
    <div className={`app-container ${hasActiveBg ? 'has-bg' : ''} density-${uiDensity}`} style={themeStyles}>
      {renderTitleBar()}
      <div className="app-main-layout">
        {renderAppBackground()}
        {/* Sidebar Navigation */}
        <aside className="sidebar" style={{ width: sidebarWidth, flexShrink: 0 }}>
        <div className="sidebar-top">
          <nav>
            {/* Vaults List (Proton Pass style) */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 8px 6px", marginBottom: "2px" }}>
              <span className="menu-title" style={{ fontSize: "11px", letterSpacing: "1px", textTransform: "uppercase", color: "var(--text-muted)", fontWeight: 700, margin: 0 }}>
                {t.vault}
              </span>
              <button 
                type="button"
                onClick={() => {
                  setEditingVault(null);
                  setVaultNameInput("");
                  setVaultIconInput("user");
                  setVaultColorInput("");
                  setShowVaultModal(true);
                }}
                className="icon-btn-add"
                style={{ width: "24px", height: "24px", borderRadius: "6px" }}
                title={t.newVault}
              >
                <IconPlus />
              </button>
            </div>

            <ul className="menu-list" style={{ marginBottom: "12px" }}>
              <li 
                className={`menu-item ${selectedVaultFilter === "all" ? "active" : ""}`}
                onClick={() => {
                  setSelectedVaultFilter("all");
                  if (activeTab === "generator" || activeTab === "settings") setActiveTab("all");
                }}
              >
                <div style={{ width: "16px", height: "16px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <IconShield />
                </div>
                <span>{t.allVaults}</span>
                <span style={{ marginLeft: "auto", fontSize: "11px", color: "var(--text-muted)" }}>{items.filter(it => !it.deleted_at && it.vault_id !== "trash").length}</span>
              </li>

              {/* Favorites Vault View */}
              <li 
                className={`menu-item ${selectedVaultFilter === "favorites" ? "active" : ""}`}
                onClick={() => {
                  setSelectedVaultFilter("favorites");
                  if (activeTab === "generator" || activeTab === "settings") setActiveTab("all");
                }}
              >
                <div style={{ width: "16px", height: "16px", display: "flex", alignItems: "center", justifyContent: "center", color: "#f59e0b" }}>
                  <IconStar />
                </div>
                <span>{t.favorites || "Favoritos"}</span>
                <span style={{ marginLeft: "auto", fontSize: "11px", color: "var(--text-muted)" }}>
                  {items.filter(it => !it.deleted_at && it.vault_id !== "trash" && it.is_favorite).length}
                </span>
              </li>

              {vaults.map(v => {
                const count = items.filter(it => !it.deleted_at && (it.vault_id || "default") === v.id).length;
                return (
                  <li
                    key={v.id}
                    className={`menu-item ${selectedVaultFilter === v.id ? "active" : ""}`}
                    onClick={() => {
                      setSelectedVaultFilter(v.id);
                      if (activeTab === "generator" || activeTab === "settings") setActiveTab("all");
                    }}
                    style={{ position: "relative" }}
                  >
                    <div className="vault-icon" style={{ width: "16px", height: "16px", display: "flex", alignItems: "center", justifyContent: "center", color: v.color || "var(--text-secondary)" }}>
                      {renderVaultIcon(v.icon)}
                    </div>
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.name}</span>
                    <span style={{ fontSize: "11px", color: "var(--text-muted)", marginLeft: "4px" }}>{count}</span>
                    
                    {/* Edit Vault Button */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingVault(v);
                        setVaultNameInput(v.name);
                        setVaultIconInput(v.icon || "user");
                        setVaultColorInput(v.color || "");
                        setShowVaultModal(true);
                      }}
                      title={t.editVault}
                      style={{ background: "transparent", border: "none", color: "var(--text-secondary)", cursor: "pointer", padding: "2px", marginLeft: "4px", display: "flex", opacity: 0.7 }}
                    >
                      <IconEdit />
                    </button>

                    {v.id !== "default" && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteVault(v.id);
                        }}
                        title={t.deleteVault}
                        style={{ background: "transparent", border: "none", color: "var(--accent-red)", cursor: "pointer", padding: "2px", marginLeft: "2px", display: "flex", opacity: 0.7 }}
                      >
                        <IconTrash />
                      </button>
                    )}
                  </li>
                );
              })}

              {/* System Trash Vault - Placed at the bottom of Vaults list */}
              <li 
                className={`menu-item ${selectedVaultFilter === "trash" ? "active" : ""}`}
                onClick={() => {
                  setSelectedVaultFilter("trash");
                  if (activeTab === "generator" || activeTab === "settings" || activeTab === "health") setActiveTab("all");
                }}
              >
                <div style={{ width: "16px", height: "16px", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent-red)" }}>
                  <IconTrash />
                </div>
                <span>{t.trash}</span>
                <span style={{ marginLeft: "auto", fontSize: "11px", color: "var(--text-muted)" }}>{items.filter(it => it.deleted_at || it.vault_id === "trash").length}</span>
              </li>
            </ul>

            {/* Category Filter */}
            <div style={{ padding: "4px 8px", marginBottom: "4px" }}>
              <span className="menu-title" style={{ fontSize: "11px", letterSpacing: "1px", textTransform: "uppercase", color: "var(--text-muted)", fontWeight: 700 }}>
                {t.category}
              </span>
            </div>
            <ul className="menu-list">
              <li className={`menu-item ${activeTab === "all" ? "active" : ""}`} onClick={() => switchTab("all")}>
                <IconShield /> {t.allItems}
              </li>
              <li className={`menu-item ${activeTab === "login" ? "active" : ""}`} onClick={() => switchTab("login")}>
                <IconUser /> {t.logins}
              </li>
              <li className={`menu-item ${activeTab === "card" ? "active" : ""}`} onClick={() => switchTab("card")}>
                <IconCard /> {t.cards}
              </li>
              <li className={`menu-item ${activeTab === "note" ? "active" : ""}`} onClick={() => switchTab("note")}>
                <IconNote /> {t.notes}
              </li>
              <li className={`menu-item ${activeTab === "passkey" ? "active" : ""}`} onClick={() => switchTab("passkey")}>
                <IconShield /> {t.passkeys}
              </li>
              <li className={`menu-item ${activeTab === "api" ? "active" : ""}`} onClick={() => switchTab("api")}>
                <IconCode /> {t.apiKeys}
              </li>
              <li className={`menu-item ${activeTab === "crypto" ? "active" : ""}`} onClick={() => switchTab("crypto")}>
                <IconWallet /> {t.cryptoWallets || "Billeteras Crypto & Semillas"}
              </li>
              <li className={`menu-item ${activeTab === "alias" ? "active" : ""}`} onClick={() => switchTab("alias")}>
                <IconMask /> {language === "es" ? "Alias de Correo" : language === "ja" ? "メールエイリアス" : language === "zh" ? "邮件别名" : "Email Aliases"}
              </li>

              <li className="menu-title" style={{ marginTop: "12px", padding: "4px 8px" }}>{t.settings}</li>
              <li className={`menu-item ${activeTab === "health" ? "active" : ""}`} onClick={() => switchTab("health")}>
                <IconActivity /> {t.securityHealthTitle || "Salud de Seguridad"}
              </li>
              <li className={`menu-item ${activeTab === "generator" ? "active" : ""}`} onClick={() => switchTab("generator")}>
                <IconKey /> {t.generator}
              </li>
              <li className={`menu-item ${activeTab === "settings" ? "active" : ""}`} onClick={() => switchTab("settings")}>
                <IconSettings /> {t.settings}
              </li>

              {/* Tag Filters */}
              {Array.from(new Set(items.flatMap(it => it.tags || []))).length > 0 && (
                <div style={{ padding: "12px 14px", borderTop: "1px solid var(--border-color)", marginTop: "12px" }}>
                  <div style={{ fontSize: "10px", fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", marginBottom: "8px" }}>
                    {t.tagsLabel || "Etiquetas"}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
                    {Array.from(new Set(items.flatMap(it => it.tags || []))).map(tag => {
                      const tagColor = tagColors[tag] || "#a1a1aa";
                      const isSelected = selectedTagFilter === tag;
                      return (
                        <span
                          key={tag}
                          onClick={() => setSelectedTagFilter(isSelected ? null : tag)}
                          style={{
                            fontSize: "10px",
                            padding: "2.5px 8.5px",
                            borderRadius: "12px",
                            background: isSelected ? tagColor : "var(--bg-tertiary)",
                            color: isSelected ? "#ffffff" : "var(--text-secondary)",
                            border: `1px solid ${isSelected ? tagColor : "var(--border-color)"}`,
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "5px"
                          }}
                        >
                          <span style={{
                            width: "6px",
                            height: "6px",
                            borderRadius: "50%",
                            background: isSelected ? "#ffffff" : tagColor,
                            display: "inline-block"
                          }} />
                          #{tag}
                        </span>
                      );
                    })}
                  </div>
                </div>
              )}
            </ul>
          </nav>
        </div>

        <div className="sidebar-bottom" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "12px", paddingLeft: "8px", paddingRight: "8px" }}>
          {totalSaasMonthlyCost > 0 && (
            <div 
              onClick={() => setShowSaasModal(true)}
              title={t.saasBreakdownTitle}
              style={{
                background: "rgba(16, 185, 129, 0.08)",
                border: "1px solid rgba(16, 185, 129, 0.2)",
                borderRadius: "8px",
                padding: "8px 10px",
                marginBottom: "10px",
                display: "flex",
                flexDirection: "column",
                gap: "2px",
                cursor: "pointer",
                transition: "transform 0.15s ease, background 0.15s ease"
              }}
              className="saas-widget-btn"
            >
              <span style={{ fontSize: "10px", fontWeight: 700, color: "#10b981", letterSpacing: "0.5px", textTransform: "uppercase", display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}><IconCard /></span> {t.totalSaasExpenditure}
              </span>
              <span style={{ fontSize: "14px", fontWeight: "bold", color: "var(--text-primary)" }}>
                ${totalSaasMonthlyCost.toFixed(2)} / {t.monthly.toLowerCase()}
              </span>
            </div>
          )}

          <div className="menu-item menu-item-lock" onClick={() => handleLockDb()} style={{ cursor: "pointer" }}>
            <IconLogOut /> {t.lockVault}
          </div>
          {isExtension && (
            <div 
              className="menu-item" 
              onClick={() => {
                askConfirmation(
                  "¿Desvincular esta extensión de la aplicación de escritorio? Esto revocará el token de vinculación actual y bloqueará el acceso.",
                  () => {
                    const winChrome = (window as any).chrome;
                    if (winChrome && winChrome.storage && winChrome.storage.local) {
                      winChrome.storage.local.remove("umbrakey_extension_token", () => {
                        window.location.reload();
                      });
                    }
                  },
                  { title: "Desvincular Extensión", confirmText: "Desvincular", isDanger: true }
                );
              }} 
              style={{ cursor: "pointer", color: "var(--accent-red, #ef4444)" }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ width: "14px", height: "14px" }}>
                <path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path>
                <line x1="12" y1="2" x2="12" y2="12"></line>
              </svg>
              {"Desvincular Extensión"}
            </div>
          )}
        </div>
      </aside>

      {/* Sidebar Resizer */}
      {!isExtension && (
        <div 
          className="resizer-bar"
          onMouseDown={startResizeSidebar}
          style={{
            width: "4px",
            cursor: "col-resize",
            background: "rgba(255, 255, 255, 0.03)",
            borderRight: "1px solid var(--border-color)",
            transition: "background 0.2s",
            zIndex: 10,
            alignSelf: "stretch",
            position: "relative"
          }}
          onMouseEnter={(e) => e.currentTarget.style.background = "var(--accent-indigo)"}
          onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255, 255, 255, 0.03)"}
        />
      )}

      {/* Main Panel Division */}
      {activeTab !== "generator" && activeTab !== "settings" && activeTab !== "health" ? (
        <>
          {/* Items selection Panel */}
          <div className="items-panel" style={{ width: itemsPanelWidth, flexShrink: 0 }}>
            <div className="search-header" style={{ flexDirection: "row", alignItems: "center", gap: "8px" }}>
              <div className="search-wrapper" style={{ flex: 1 }}>
                <IconSearch />
                <input
                  type="text"
                  className="search-input"
                  placeholder={t.searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              {/* List View Modes Selector */}
              <div style={{ display: "flex", gap: "2px", alignItems: "center", background: "rgba(255, 255, 255, 0.03)", padding: "3px", borderRadius: "8px", border: "1px solid var(--border-color)", flexShrink: 0 }}>
                <button
                  type="button"
                  onClick={() => {
                    setItemsListViewMode("list");
                    localStorage.setItem("umbrakey_view_mode", "list");
                  }}
                  style={{
                    background: itemsListViewMode === "list" ? "rgba(255,255,255,0.08)" : "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: "5px",
                    borderRadius: "6px",
                    color: itemsListViewMode === "list" ? "var(--text-primary)" : "var(--text-muted)",
                    display: "flex",
                    alignItems: "center"
                  }}
                  title={language === "es" ? "Vista Lista" : "List View"}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setItemsListViewMode("dense");
                    localStorage.setItem("umbrakey_view_mode", "dense");
                  }}
                  style={{
                    background: itemsListViewMode === "dense" ? "rgba(255,255,255,0.08)" : "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: "5px",
                    borderRadius: "6px",
                    color: itemsListViewMode === "dense" ? "var(--text-primary)" : "var(--text-muted)",
                    display: "flex",
                    alignItems: "center"
                  }}
                  title={language === "es" ? "Vista Compacta" : "Dense View"}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="4" x2="20" y1="9" y2="9"/><line x1="4" x2="20" y1="15" y2="15"/></svg>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setItemsListViewMode("grid");
                    localStorage.setItem("umbrakey_view_mode", "grid");
                  }}
                  style={{
                    background: itemsListViewMode === "grid" ? "rgba(255,255,255,0.08)" : "transparent",
                    border: "none",
                    cursor: "pointer",
                    padding: "5px",
                    borderRadius: "6px",
                    color: itemsListViewMode === "grid" ? "var(--text-primary)" : "var(--text-muted)",
                    display: "flex",
                    alignItems: "center"
                  }}
                  title={language === "es" ? "Vista Cuadrícula" : "Grid View"}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>
                </button>
              </div>

              {selectedVaultFilter !== "trash" && (
                <>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={handleToggleBulkMode}
                    title={t.bulkSelection || "Selección Múltiple"}
                    style={{
                      background: isBulkMode ? "rgba(99, 102, 241, 0.25)" : "var(--bg-tertiary)",
                      border: isBulkMode ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                      color: isBulkMode ? "var(--accent-indigo)" : "var(--text-secondary)",
                      borderRadius: "8px",
                      width: "36px",
                      height: "36px",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      transition: "all 0.2s ease"
                    }}
                  >
                    <IconFolder />
                  </button>
                  <button className="icon-btn-add" onClick={handleAddNewItem} title="Agregar Elemento">
                    <IconPlus />
                  </button>
                </>
              )}
            </div>

            {/* Bulk Actions Header Bar */}
            {isBulkMode && (
              <div style={{ 
                padding: "8px 12px", 
                background: "var(--card-bg-tint, rgba(255, 255, 255, 0.03))", 
                borderBottom: "1px solid var(--border-color)", 
                display: "flex", 
                alignItems: "center", 
                justifyContent: "space-between", 
                gap: "6px",
                boxSizing: "border-box",
                width: "100%"
              }}>
                <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {selectedItemIds.length} {language === "es" ? "sel." : "sel."}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                  <CustomSelect
                    width="110px"
                    value=""
                    onChange={(targetVaultId) => {
                      if (targetVaultId) handleBulkMoveToVault(targetVaultId);
                    }}
                    options={[
                      { value: "", label: language === "es" ? "Mover a..." : "Move to..." },
                      ...vaults.map(v => ({ value: v.id, label: v.name }))
                    ]}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{
                      width: "28px",
                      height: "28px",
                      padding: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "rgba(239, 68, 68, 0.15)",
                      border: "1px solid rgba(239, 68, 68, 0.3)",
                      color: "#ef4444",
                      borderRadius: "6px",
                      cursor: "pointer",
                      margin: 0,
                      flexShrink: 0
                    }}
                    onClick={handleBulkDelete}
                    title={language === "es" ? "Mover seleccionados a la papelera" : "Move selected to trash"}
                  >
                    <IconTrash />
                  </button>
                </div>
              </div>
            )}

            {selectedVaultFilter === "trash" && (
              <div style={{ padding: "10px 14px", background: "rgba(239, 68, 68, 0.08)", borderBottom: "1px solid var(--border-color)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "10px" }}>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: "1.3" }}>
                  {t.trashNotice}
                </span>
                {filteredItems.length > 0 && (
                  <button
                    type="button"
                    onClick={handleEmptyTrash}
                    style={{
                      width: "auto",
                      padding: "4px 10px",
                      fontSize: "11px",
                      borderRadius: "6px",
                      background: "transparent",
                      border: "1px solid var(--accent-red)",
                      color: "var(--accent-red)",
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px"
                    }}
                  >
                    <IconTrash /> {t.emptyTrash}
                  </button>
                )}
              </div>
            )}

            <div className={`items-list view-${itemsListViewMode}`}>
              {filteredItems.length === 0 ? (
                <div style={{ textAlign: "center", color: "var(--text-muted)", fontSize: "13px", marginTop: "24px", gridColumn: "1 / -1", width: "100%" }}>
                  No se encontraron elementos
                </div>
              ) : (
                filteredItems.map(item => (
                  <div
                    key={item.id}
                    className={`item-row ${selectedItem?.id === item.id ? "selected" : ""}`}
                    draggable={true}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", item.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDraggedItemId(item.id);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if (dragOverItemId !== item.id) {
                        setDragOverItemId(item.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverItemId === item.id) {
                        setDragOverItemId(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleCardDrop(item.id);
                    }}
                    onDragEnd={() => {
                      setDraggedItemId(null);
                      setDragOverItemId(null);
                    }}
                    onClick={() => {
                      setSelectedItem(deobfuscateItem(item));
                      setIsEditing(false);
                      setShowPasswordInDetails(false);
                    }}
                    style={{
                      opacity: draggedItemId === item.id ? 0.4 : 1,
                      transform: dragOverItemId === item.id ? "scale(1.02)" : "none",
                      borderColor: dragOverItemId === item.id ? "var(--accent-indigo)" : undefined,
                      borderStyle: dragOverItemId === item.id ? "dashed" : undefined,
                      transition: "all 0.15s ease"
                    }}
                  >
                    {isBulkMode && (
                      <div
                        className="bulk-checkbox"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (selectedItemIds.includes(item.id)) {
                            setSelectedItemIds(selectedItemIds.filter(id => id !== item.id));
                          } else {
                            setSelectedItemIds([...selectedItemIds, item.id]);
                          }
                        }}
                        style={{
                          width: "18px",
                          height: "18px",
                          borderRadius: "5px",
                          border: selectedItemIds.includes(item.id) ? "1.5px solid var(--accent-indigo)" : "1.5px solid var(--text-muted)",
                          background: selectedItemIds.includes(item.id) ? "var(--accent-indigo)" : "var(--card-bg-tint, rgba(255, 255, 255, 0.04))",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          marginRight: "10px",
                          cursor: "pointer",
                          flexShrink: 0,
                          transition: "all 0.15s ease",
                          color: "#ffffff"
                        }}
                      >
                        {selectedItemIds.includes(item.id) && (
                          <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}>
                            <IconCheck />
                          </span>
                        )}
                      </div>
                    )}
                    <div className="item-info">
                      <div className="item-icon" style={{ background: item.custom_icon || (item.category === "login" && item.url) ? "transparent" : "var(--bg-tertiary)" }}>
                        {item.custom_icon ? (
                          <img src={item.custom_icon} alt="" style={{ width: "100%", height: "100%", borderRadius: "8px", objectFit: "cover" }} />
                        ) : (item.category === "login" && item.url) ? (
                          <img 
                            src={`https://www.google.com/s2/favicons?domain=${getDomain(item.url)}&sz=64`} 
                            alt="" 
                            style={{ width: "22px", height: "22px", objectFit: "contain" }}
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const parent = e.currentTarget.parentElement;
                              if (parent) {
                                parent.style.background = "var(--bg-tertiary)";
                                const fallback = parent.querySelector(".fallback-svg");
                                  if (fallback) (fallback as HTMLElement).style.display = "block";
                              }
                            }}
                          />
                        ) : null}
                        <div className="fallback-svg" style={{ display: (item.custom_icon || (item.category === "login" && item.url)) ? "none" : "block" }}>
                          {item.category === "login" ? <IconUser /> : item.category === "card" ? <IconCard /> : item.category === "crypto" ? <IconWallet /> : item.category === "api" ? <IconCode /> : item.category === "alias" ? <IconMask /> : <IconNote />}
                        </div>
                      </div>
                      <div className="item-details">
                        <div className="item-title-row">
                          <span className="item-title">{item.title}</span>
                          {item.is_pinned && (
                            <span style={{ width: "12px", height: "12px", color: "var(--accent-indigo)", display: "inline-flex", alignItems: "center" }} title={t.pinned}>
                              <IconPin />
                            </span>
                          )}
                          {item.is_favorite && (
                            <span style={{ width: "12px", height: "12px", color: "#f59e0b", display: "inline-flex", alignItems: "center" }} title={t.favorites}>
                              <IconStar />
                            </span>
                          )}
                          {item.is_honeytoken && (
                            <span style={{ width: "12px", height: "12px", color: "#ef4444", display: "inline-flex", alignItems: "center" }} title={t.honeytokenLabel}>
                              <IconShieldAlert />
                            </span>
                          )}
                        </div>
                        <span className="item-subtitle">{item.category === "crypto" ? (item.crypto_public_address || item.crypto_network || "Billetera Crypto") : (item.username || "(Sin usuario)")}</span>
                      </div>
                    </div>
                    <div className="quick-copy">
                      <button
                        className="icon-btn"
                        title={item.is_pinned ? t.unpinItem : t.pinItem}
                        style={{ color: item.is_pinned ? "var(--accent-indigo)" : "var(--text-muted)" }}
                        onClick={(e) => handleTogglePin(item.id, e)}
                      >
                        <IconPin />
                      </button>
                      <button
                        className="icon-btn"
                        title={item.is_favorite ? t.unfavoriteItem : t.favoriteItem}
                        style={{ color: item.is_favorite ? "#f59e0b" : "var(--text-muted)" }}
                        onClick={(e) => handleToggleFavorite(item.id, e)}
                      >
                        <IconStar />
                      </button>
                      {item.username && (
                        <button
                          className="icon-btn"
                          title="Copiar usuario"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard(item.username!, "u-" + item.id);
                          }}
                        >
                          {copiedField === "u-" + item.id ? <IconCheck /> : <IconUser />}
                        </button>
                      )}
                      {item.password && (
                        <button
                          className="icon-btn"
                          title="Copiar contraseña"
                          onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard(item.password!, "p-" + item.id);
                          }}
                        >
                          {copiedField === "p-" + item.id ? <IconCheck /> : <IconKey />}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Items Panel Resizer */}
          {!isExtension && (
            <div 
              className="resizer-bar"
              onMouseDown={startResizeItemsPanel}
              style={{
                width: "4px",
                cursor: "col-resize",
                background: "rgba(255, 255, 255, 0.03)",
                borderRight: "1px solid var(--border-color)",
                transition: "background 0.2s",
                zIndex: 10,
                alignSelf: "stretch",
                position: "relative"
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = "var(--accent-indigo)"}
              onMouseLeave={(e) => e.currentTarget.style.background = "rgba(255, 255, 255, 0.03)"}
            />
          )}

          {/* Details / Editor Panel */}
          <div className="detail-panel">
            {isEditing ? (
              // EDIT / ADD ELEMENT PANEL
              <form onSubmit={handleSaveItem} className="edit-form" style={{ height: "100%", display: "flex", flexDirection: "column" }}>
                <h3 style={{ fontFamily: "var(--font-display)", fontSize: "20px", marginBottom: "16px" }}>
                  {items.some(x => x.id === editItem.id) ? "Editar Elemento" : "Nuevo Elemento"}
                </h3>

                <div style={{ display: "flex", gap: "16px", alignItems: "center", marginBottom: "20px" }}>
                  <div className="item-icon" style={{ width: "48px", height: "48px", borderRadius: "10px", background: editItem.custom_icon || (editItem.category === "login" && editItem.url) ? "transparent" : "var(--bg-tertiary)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    {editItem.custom_icon ? (
                      <img src={editItem.custom_icon} alt="" style={{ width: "100%", height: "100%", borderRadius: "10px", objectFit: "cover" }} />
                    ) : (editItem.category === "login" && editItem.url) ? (
                      <img 
                        src={`https://www.google.com/s2/favicons?domain=${getDomain(editItem.url)}&sz=64`} 
                        alt="" 
                        style={{ width: "32px", height: "32px", objectFit: "contain" }}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                          const parent = e.currentTarget.parentElement;
                          if (parent) {
                            parent.style.background = "var(--bg-tertiary)";
                            const fallback = parent.querySelector(".fallback-svg");
                            if (fallback) (fallback as HTMLElement).style.display = "block";
                          }
                        }}
                      />
                    ) : null}
                    <div className="fallback-svg" style={{ display: (editItem.custom_icon || (editItem.category === "login" && editItem.url)) ? "none" : "block" }}>
                      {editItem.category === "login" ? <IconUser /> : editItem.category === "card" ? <IconCard /> : editItem.category === "crypto" ? <IconWallet /> : editItem.category === "api" ? <IconCode /> : editItem.category === "alias" ? <IconMask /> : <IconNote />}
                    </div>
                  </div>
                  
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px" }}>Icono Personalizado</span>
                    <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                      <button 
                        type="button" 
                        onClick={() => document.getElementById("custom-icon-upload")?.click()}
                        style={{ background: "rgba(255,255,255,0.05)", border: "1px solid var(--border-color)", color: "var(--text-primary)", padding: "4px 10px", borderRadius: "6px", fontSize: "11px", cursor: "pointer" }}
                      >
                        Subir imagen
                      </button>
                      {editItem.custom_icon && (
                        <button 
                          type="button" 
                          onClick={() => handleFieldChange("custom_icon", "")}
                          style={{ background: "transparent", border: "none", color: "var(--accent-red)", fontSize: "11px", cursor: "pointer", textDecoration: "underline", padding: 0 }}
                        >
                          Eliminar
                        </button>
                      )}
                    </div>
                    <input 
                      type="file" 
                      id="custom-icon-upload" 
                      accept="image/*" 
                      style={{ display: "none" }} 
                      onChange={handleImageUpload}
                    />
                  </div>
                </div>

                <div className="form-group">
                  <label>Título</label>
                  <input
                    type="text"
                    className="input-field"
                    placeholder="Ej. Mi Correo Personal, Netflix..."
                    value={editItem.title || ""}
                    onChange={(e) => handleFieldChange("title", e.target.value)}
                    required
                  />
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div className="form-group">
                    <label>{t.selectVault}</label>
                    <CustomSelect
                      width="100%"
                      value={editItem.vault_id || "default"}
                      onChange={(val) => handleFieldChange("vault_id", val)}
                      options={vaults.map(v => ({
                        value: v.id,
                        label: v.name,
                        icon: <span style={{ color: v.color || "var(--text-secondary)" }}>{renderVaultIcon(v.icon)}</span>
                      }))}
                    />
                  </div>

                  <div className="form-group">
                    <label>{t.category}</label>
                    <CustomSelect
                      width="100%"
                      value={editItem.category || "login"}
                      onChange={(val) => handleFieldChange("category", val)}
                      options={[
                        { value: "login", label: t.logins, icon: <IconUser /> },
                        { value: "card", label: t.cards, icon: <IconCard /> },
                        { value: "note", label: t.notes, icon: <IconNote /> },
                        { value: "passkey", label: t.passkeys, icon: <IconShield /> },
                        { value: "api", label: t.apiKeys, icon: <IconCode /> },
                        { value: "crypto", label: t.cryptoWallets || "Billeteras Crypto & Semillas", icon: <IconWallet /> },
                        { value: "alias", label: language === "es" ? "Alias de Correo" : language === "ja" ? "メールエイリアス" : language === "zh" ? "邮件别名" : "Email Aliases", icon: <IconMask /> }
                      ]}
                    />
                  </div>
                </div>

                {editItem.category !== "note" && (
                  <>
                    <div className="form-group">
                      <label>
                        {editItem.category === "card" 
                          ? "Titular / Número" 
                          : editItem.category === "api" 
                          ? t.apiKeyIdentifier 
                          : "Usuario / Correo"}
                      </label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder={
                          editItem.category === "api" 
                            ? "Ej. AWS_SECRET_ACCESS_KEY, github_token, id_ed25519" 
                            : "Ej. usuario@correo.com o titular..."
                        }
                        style={{ fontFamily: editItem.category === "api" ? "monospace" : "inherit" }}
                        value={editItem.username || ""}
                        onChange={(e) => handleFieldChange("username", e.target.value)}
                      />
                      {editItem.category === "login" && aliasProvider !== "none" && (
                        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "4px" }}>
                          <button
                            type="button"
                            className="btn"
                            onClick={handleGenerateAliasForForm}
                            style={{ 
                              padding: "4px 8px", 
                              fontSize: "11px", 
                              display: "inline-flex", 
                              alignItems: "center", 
                              gap: "4px", 
                              width: "auto", 
                              cursor: "pointer",
                              background: "rgba(255, 255, 255, 0.05)",
                              border: "1px solid var(--border-color)",
                              borderRadius: "6px",
                              color: "var(--text-primary)"
                            }}
                          >
                            <IconMail /> {language === "es" ? "Generar Alias de Correo" : "Generate Email Alias"}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="form-group">
                      <label>
                        {editItem.category === "card" 
                          ? "CVV / PIN / Código" 
                          : editItem.category === "api" 
                          ? t.apiSecretLabel 
                          : "Contraseña"}
                      </label>
                      <div className="input-container">
                        {editItem.category === "api" ? (
                          <textarea
                            className="input-field"
                            style={{ minHeight: "80px", fontFamily: "monospace", fontSize: "12px", wordBreak: "break-all" }}
                            placeholder="Ej. token_api_key_o_clave o -----BEGIN OPENSSH PRIVATE KEY-----"
                            value={editItem.password || ""}
                            onChange={(e) => handleFieldChange("password", e.target.value)}
                          />
                        ) : (
                          <input
                            type={showPasswordInForm ? "text" : "password"}
                            className="input-field"
                            placeholder="Introduce contraseña..."
                            value={editItem.password || ""}
                            onChange={(e) => handleFieldChange("password", e.target.value)}
                          />
                        )}
                        {editItem.category !== "api" && (
                          <>
                            {showPasswordToggleEye && (
                              <button
                                type="button"
                                className="password-toggle-btn"
                                style={{ right: "42px" }}
                                onClick={() => setShowPasswordInForm(!showPasswordInForm)}
                                title={showPasswordInForm ? "Ocultar" : "Mostrar"}
                              >
                                {showPasswordInForm ? <IconEyeOff /> : <IconEye />}
                              </button>
                            )}
                            <button
                              type="button"
                              className={`password-toggle-btn ${showInlineGen ? "active" : ""}`}
                              onClick={() => setShowInlineGen(!showInlineGen)}
                              title="Ajustes de Generación"
                              style={{ color: showInlineGen ? "var(--text-primary)" : "var(--text-secondary)" }}
                            >
                              <IconSettings />
                            </button>
                          </>
                        )}
                      </div>

                      {showInlineGen && (
                        <div className="inline-gen-card">
                          <div className="inline-gen-display">
                            <span className="gen-password-text">{inlinePass || "Selecciona alguna opción..."}</span>
                            <button
                              type="button"
                              className="icon-btn"
                              title="Regenerar"
                              onClick={generateInlinePassword}
                              style={{ padding: "4px", background: "transparent", border: "none", color: "var(--text-secondary)", cursor: "pointer" }}
                            >
                              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transition: "transform 0.2s" }}><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>
                            </button>
                          </div>

                          <div className="gen-type-selector">
                            <button
                              type="button"
                              className={`gen-type-btn ${inlineType === "random" ? "active" : ""}`}
                              onClick={() => setInlineType("random")}
                            >
                              Aleatoria
                            </button>
                            <button
                              type="button"
                              className={`gen-type-btn ${inlineType === "passphrase" ? "active" : ""}`}
                              onClick={() => setInlineType("passphrase")}
                            >
                              Memorizable
                            </button>
                          </div>

                          <div className="gen-setting-row">
                            <div className="gen-setting-label">
                              <span>{inlineType === "random" ? "Longitud:" : "Palabras:"}</span>
                              <span className="gen-val-badge">{inlineType === "random" ? inlineLen : inlineWordsCount}</span>
                            </div>
                            <input
                              type="range"
                              className="gen-slider"
                              min={inlineType === "random" ? 8 : 3}
                              max={inlineType === "random" ? 256 : 10}
                              value={inlineType === "random" ? inlineLen : inlineWordsCount}
                              onChange={(e) => {
                                const val = parseInt(e.target.value);
                                if (inlineType === "random") setInlineLen(val);
                                else setInlineWordsCount(val);
                              }}
                            />
                          </div>

                          {inlineType === "random" && (
                            <div className="gen-checkbox-grid">
                              <label className="gen-chip">
                                <input
                                  type="checkbox"
                                  checked={inlineUpper}
                                  onChange={(e) => setInlineUpper(e.target.checked)}
                                />
                                <span>A-Z</span>
                              </label>
                              <label className="gen-chip">
                                <input
                                  type="checkbox"
                                  checked={inlineLower}
                                  onChange={(e) => setInlineLower(e.target.checked)}
                                />
                                <span>a-z</span>
                              </label>
                              <label className="gen-chip">
                                <input
                                  type="checkbox"
                                  checked={inlineDigits}
                                  onChange={(e) => setInlineDigits(e.target.checked)}
                                />
                                <span>0-9</span>
                              </label>
                              <label className="gen-chip">
                                <input
                                  type="checkbox"
                                  checked={inlineSymbols}
                                  onChange={(e) => setInlineSymbols(e.target.checked)}
                                />
                                <span>#$&</span>
                              </label>
                            </div>
                          )}

                          <div className="gen-actions">
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() => {
                                setEditItem(prev => ({ ...prev, password: inlinePass }));
                                setShowInlineGen(false);
                                showToast("Contraseña aplicada!");
                              }}
                              style={{ width: "100%", padding: "10px 16px", fontSize: "12px", borderRadius: "6px", background: "var(--accent-gradient)", color: "#09090b", border: "none", cursor: "pointer", fontWeight: "bold" }}
                            >
                              Aplicar Contraseña
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    {editItem.category === "login" && (
                      <div className="form-group" style={{ marginTop: "12px" }}>
                        <label>Clave Semilla 2FA (TOTP)</label>
                        <input
                          type="text"
                          className="input-field"
                          placeholder="Ej. JBSWY3DPEHPK3PXP..."
                          value={editItem.two_factor_secret || ""}
                          onChange={(e) => handleFieldChange("two_factor_secret", e.target.value)}
                          style={{ fontFamily: "monospace", textTransform: "uppercase" }}
                        />
                      </div>
                    )}
                  </>
                )}

                {(editItem.category === "login" || editItem.category === "passkey" || editItem.category === "api") && (
                  <div className="form-group">
                    <label>{editItem.category === "api" ? t.apiEnvironmentLabel : editItem.category === "passkey" ? t.passkeyDomain : "Sitio Web (URL)"}</label>
                    <input
                      type="text"
                      className="input-field"
                      placeholder={editItem.category === "api" ? "Ej. Production, api.openai.com, AWS us-east-1" : "Ej. github.com, google.com"}
                      value={editItem.url || editItem.passkey_relying_party || ""}
                      onChange={(e) => {
                        handleFieldChange("url", e.target.value);
                        if (editItem.category === "passkey") {
                          handleFieldChange("passkey_relying_party", e.target.value);
                        }
                      }}
                    />
                  </div>
                )}

                {/* API & SSH Specific Extra Fields */}
                {editItem.category === "api" && (
                  <>
                    <div className="form-group">
                      <label>{t.apiPublicKeyLabel}</label>
                      <textarea
                        className="input-field"
                        style={{ minHeight: "60px", fontFamily: "monospace", fontSize: "11px" }}
                        placeholder="Ej. ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI..."
                        value={editItem.passkey_user_handle || ""}
                        onChange={(e) => handleFieldChange("passkey_user_handle", e.target.value)}
                      />
                    </div>
                    <div className="form-group">
                      <label>{t.apiExpirationLabel}</label>
                      <input
                        type="date"
                        className="input-field"
                        value={editItem.subscription_renewal_date || ""}
                        onChange={(e) => handleFieldChange("subscription_renewal_date", e.target.value)}
                      />
                    </div>
                  </>
                )}

                {/* 2FA Backup Codes Input (only for login category) */}
                {editItem.category === "login" && (
                  <div className="form-group">
                    <label>{t.backupCodesTitle}</label>
                    <textarea
                      className="input-field"
                      style={{ minHeight: "60px", fontFamily: "monospace", fontSize: "12px" }}
                      placeholder={t.pasteBackupCodesHint}
                      value={editItem.backup_codes ? editItem.backup_codes.map(c => dec(c.code)).join("\n") : ""}
                      onChange={(e) => {
                        const raw = e.target.value;
                        const split = raw.split(/[\n,]+/).map(s => s.trim()).filter(Boolean);
                        const codesObj = split.map(code => {
                          const prev = editItem.backup_codes?.find(c => dec(c.code) === code);
                          return { code, used: prev ? prev.used : false };
                        });
                        handleFieldChange("backup_codes", codesObj);
                      }}
                    />
                  </div>
                )}

                {/* Crypto Wallet & Seed Phrase Specific Fields */}
                {editItem.category === "crypto" && (
                  <>
                    <div className="form-group">
                      <label>{t.cryptoNetwork || "Red / Blockchain"}</label>
                      <CustomSelect
                        width="100%"
                        value={editItem.crypto_network || "Ethereum"}
                        onChange={(val) => handleFieldChange("crypto_network", val)}
                        options={[
                          { value: "Bitcoin", label: "Bitcoin (BTC)" },
                          { value: "Ethereum", label: "Ethereum (ETH / ERC-20)" },
                          { value: "Solana", label: "Solana (SOL)" },
                          { value: "Polygon", label: "Polygon (MATIC)" },
                          { value: "Binance Smart Chain", label: "BNB Chain (BSC)" },
                          { value: "Avalanche", label: "Avalanche (AVAX)" },
                          { value: "Cardano", label: "Cardano (ADA)" },
                          { value: "Arbitrum", label: "Arbitrum" },
                          { value: "Optimism", label: "Optimism" },
                          { value: "Otra", label: "Otra Red / Multi-chain" }
                        ]}
                      />
                    </div>

                    <div className="form-group">
                      <label>{t.cryptoPublicAddress || "Dirección Pública (Wallet Address)"}</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ej. 0x71C... o bc1q..."
                        value={editItem.crypto_public_address || ""}
                        onChange={(e) => handleFieldChange("crypto_public_address", e.target.value)}
                        style={{ fontFamily: "monospace", fontSize: "12px" }}
                      />
                    </div>

                    <div className="form-group">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <label>{t.cryptoSeedPhrase || "Frase Semilla (12-24 Palabras BIP-39)"}</label>
                        <span style={{ fontSize: "10px", color: "var(--accent-indigo)", fontWeight: 600 }}>
                          {(editItem.crypto_seed_phrase?.trim().split(/\s+/).filter(Boolean).length || 0)} {t.seedWordCount || "palabras detectadas"}
                        </span>
                      </div>
                      <div className="input-container">
                        <textarea
                          className="input-field"
                          style={{ minHeight: "80px", fontFamily: "monospace", fontSize: "12px", paddingRight: "40px" }}
                          placeholder="Ej. witch atom duty obey contain specify..."
                          value={editItem.crypto_seed_phrase || ""}
                          onChange={(e) => handleFieldChange("crypto_seed_phrase", e.target.value)}
                        />
                      </div>
                    </div>

                    <div className="form-group">
                      <label>{t.cryptoPrivateKey || "Clave Privada"}</label>
                      <div className="input-container">
                        <input
                          type={showPasswordInForm ? "text" : "password"}
                          className="input-field"
                          placeholder="Introduce clave privada cifrada..."
                          value={editItem.crypto_private_key || ""}
                          onChange={(e) => handleFieldChange("crypto_private_key", e.target.value)}
                          style={{ fontFamily: "monospace", fontSize: "12px", paddingRight: "40px" }}
                        />
                        {showPasswordToggleEye && (
                          <button
                            type="button"
                            className="password-toggle-btn"
                            onClick={() => setShowPasswordInForm(!showPasswordInForm)}
                            title={showPasswordInForm ? "Ocultar" : "Mostrar"}
                          >
                            {showPasswordInForm ? <IconEyeOff /> : <IconEye />}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="form-group">
                      <label>{t.cryptoDerivationPath || "Ruta de Derivación (Derivation Path)"}</label>
                      <input
                        type="text"
                        className="input-field"
                        placeholder="Ej. m/44'/60'/0'/0/0"
                        value={editItem.crypto_derivation_path || ""}
                        onChange={(e) => handleFieldChange("crypto_derivation_path", e.target.value)}
                        style={{ fontFamily: "monospace", fontSize: "12px" }}
                      />
                    </div>
                  </>
                )}

                {/* Honey-Token Trap Switch */}
                <div className="form-group" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "14px", marginTop: "12px" }}>
                  <div
                    onClick={() => handleFieldChange("is_honeytoken", !editItem.is_honeytoken)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      background: editItem.is_honeytoken ? "rgba(239, 68, 68, 0.08)" : "rgba(255, 255, 255, 0.03)",
                      border: editItem.is_honeytoken ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid var(--border-color)",
                      borderRadius: "10px",
                      cursor: "pointer",
                      transition: "all 0.2s ease"
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <div style={{ color: editItem.is_honeytoken ? "#ef4444" : "var(--text-muted)", width: "18px", height: "18px", display: "inline-flex", alignItems: "center" }}>
                        <IconShieldAlert />
                      </div>
                      <div>
                        <div style={{ fontSize: "13px", fontWeight: 600, color: editItem.is_honeytoken ? "#ef4444" : "var(--text-primary)" }}>
                          {t.honeytokenLabel || "Registro Trampa (Honey-Token)"}
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "1px" }}>
                          {t.honeytokenDesc}
                        </div>
                      </div>
                    </div>

                    <div style={{
                      width: "38px",
                      height: "22px",
                      borderRadius: "12px",
                      background: editItem.is_honeytoken ? "#ef4444" : "#27272a",
                      border: editItem.is_honeytoken ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                      position: "relative",
                      transition: "all 0.25s ease",
                      flexShrink: 0
                    }}>
                      <div style={{
                        width: "16px",
                        height: "16px",
                        borderRadius: "50%",
                        background: "#ffffff",
                        position: "absolute",
                        top: "2px",
                        left: editItem.is_honeytoken ? "19px" : "3px",
                        transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                        boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                      }} />
                    </div>
                  </div>
                </div>

                {/* SaaS Subscription Options */}
                <div className="form-group" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "14px", marginTop: "12px" }}>
                  <div
                    onClick={() => handleFieldChange("is_subscription", !editItem.is_subscription)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      background: editItem.is_subscription ? "rgba(16, 185, 129, 0.08)" : "rgba(255, 255, 255, 0.03)",
                      border: editItem.is_subscription ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid var(--border-color)",
                      borderRadius: "10px",
                      cursor: "pointer",
                      transition: "all 0.2s ease"
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <div style={{ color: editItem.is_subscription ? "#10b981" : "var(--text-muted)", display: "flex", alignItems: "center" }}>
                        <IconCard />
                      </div>
                      <div>
                        <div style={{ fontSize: "13px", fontWeight: 600, color: editItem.is_subscription ? "#10b981" : "var(--text-primary)" }}>
                          {t.isSubscriptionLabel}
                        </div>
                        <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "1px" }}>
                          Gestiona el costo recurrente de este servicio
                        </div>
                      </div>
                    </div>

                    {/* Custom Modern Switch */}
                    <div style={{
                      width: "38px",
                      height: "22px",
                      borderRadius: "12px",
                      background: editItem.is_subscription ? "#10b981" : "#27272a",
                      border: editItem.is_subscription ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                      position: "relative",
                      transition: "all 0.25s ease",
                      flexShrink: 0
                    }}>
                      <div style={{
                        width: "16px",
                        height: "16px",
                        borderRadius: "50%",
                        background: "#ffffff",
                        position: "absolute",
                        top: "2px",
                        left: editItem.is_subscription ? "19px" : "3px",
                        transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                        boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                      }} />
                    </div>
                  </div>

                  {editItem.is_subscription && (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px", marginTop: "12px" }}>
                      <div>
                        <label style={{ fontSize: "11px", fontWeight: 600 }}>{t.costLabel} ($)</label>
                        <input
                          type="number"
                          step="0.01"
                          className="input-field"
                          placeholder="9.99"
                          value={editItem.subscription_cost || ""}
                          onChange={(e) => handleFieldChange("subscription_cost", parseFloat(e.target.value) || 0)}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: "11px", fontWeight: 600 }}>{t.cycleLabel}</label>
                        <CustomSelect
                          width="100%"
                          value={editItem.subscription_cycle || "monthly"}
                          onChange={(val) => handleFieldChange("subscription_cycle", val)}
                          options={[
                            { value: "monthly", label: t.monthly },
                            { value: "yearly", label: t.yearly }
                          ]}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: "11px", fontWeight: 600 }}>{t.renewalDateLabel}</label>
                        <input
                          type="date"
                          className="input-field"
                          value={editItem.subscription_renewal_date || ""}
                          onChange={(e) => handleFieldChange("subscription_renewal_date", e.target.value)}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Tag Editor Section */}
                <div className="form-group" style={{ marginBottom: "16px" }}>
                  <label>{t.tagsLabel || "Etiquetas"}</label>
                  
                  {/* Current Tags Chips */}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
                    {(editItem.tags || []).map((tag, tIdx) => {
                      const tagColor = tagColors[tag] || "#a1a1aa";
                      return (
                        <span 
                          key={tIdx} 
                          style={{ 
                            display: "inline-flex", 
                            alignItems: "center", 
                            gap: "6px", 
                            fontSize: "11px", 
                            padding: "4px 8px", 
                            background: `${tagColor}22`, 
                            color: tagColor,
                            border: `1px solid ${tagColor}44`,
                            borderRadius: "12px",
                            fontWeight: 600
                          }}
                        >
                          #{tag}
                          <span 
                            onClick={() => {
                              const updated = (editItem.tags || []).filter((_, i) => i !== tIdx);
                              handleFieldChange("tags", updated);
                            }}
                            style={{ cursor: "pointer", fontSize: "12px", display: "inline-flex", alignItems: "center", justifyContent: "center", width: "12px", height: "12px" }}
                            title="Eliminar"
                          >
                            &times;
                          </span>
                        </span>
                      );
                    })}
                  </div>

                  {/* Add Tag Input row */}
                  <div style={{ display: "flex", gap: "8px" }}>
                    <input
                      type="text"
                      className="input-field"
                      placeholder="Nueva etiqueta (ej. trabajo, personal) + Enter"
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          const val = newTagInput.trim().toLowerCase().replace(/#/g, "");
                          if (val) {
                            const current = editItem.tags || [];
                            if (!current.includes(val)) {
                              handleFieldChange("tags", [...current, val]);
                            }
                            setNewTagInput("");
                          }
                        }
                      }}
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const val = newTagInput.trim().toLowerCase().replace(/#/g, "");
                        if (val) {
                          const current = editItem.tags || [];
                          if (!current.includes(val)) {
                            handleFieldChange("tags", [...current, val]);
                          }
                          setNewTagInput("");
                        }
                      }}
                      style={{ width: "auto", padding: "0 14px", display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.05)", border: "1px solid var(--border-color)", color: "var(--text-primary)" }}
                    >
                      {language === "es" ? "Añadir" : "Add"}
                    </button>
                  </div>

                  {/* Quick Suggestions from existing tags */}
                  {Array.from(new Set(items.flatMap(it => it.tags || []))).filter(t => !(editItem.tags || []).includes(t)).length > 0 && (
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "8px" }}>
                      <span style={{ fontSize: "11px", color: "var(--text-muted)", alignSelf: "center" }}>Sugeridos:</span>
                      {Array.from(new Set(items.flatMap(it => it.tags || [])))
                        .filter(tag => !(editItem.tags || []).includes(tag))
                        .slice(0, 5)
                        .map((tag) => {
                          const tagColor = tagColors[tag] || "#a1a1aa";
                          return (
                            <span
                              key={tag}
                              onClick={() => {
                                const current = editItem.tags || [];
                                handleFieldChange("tags", [...current, tag]);
                              }}
                              style={{ 
                                cursor: "pointer", 
                                fontSize: "10px", 
                                padding: "2px 6px", 
                                background: "rgba(255,255,255,0.02)", 
                                border: "1px solid var(--border-color)", 
                                borderRadius: "8px", 
                                color: "var(--text-secondary)",
                                transition: "all 0.15s ease"
                              }}
                              onMouseEnter={(e) => {
                                e.currentTarget.style.color = tagColor;
                                e.currentTarget.style.borderColor = tagColor;
                              }}
                              onMouseLeave={(e) => {
                                e.currentTarget.style.color = "var(--text-secondary)";
                                e.currentTarget.style.borderColor = "var(--border-color)";
                              }}
                            >
                              #{tag}
                            </span>
                          );
                        })}
                    </div>
                  )}
                </div>

                <div className="form-group" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                  <label>Notas / Contenido</label>
                  <textarea
                    className="input-field"
                    style={{ flex: 1, minHeight: "100px" }}
                    placeholder="Detalles adicionales, códigos de recuperación, notas secretas..."
                    value={editItem.notes || ""}
                    onChange={(e) => handleFieldChange("notes", e.target.value)}
                  />
                </div>

                <div className="edit-form-actions">
                  <button type="button" className="btn btn-secondary" style={{ width: "auto" }} onClick={() => setIsEditing(false)}>
                    Cancelar
                  </button>
                  <button type="submit" className="btn btn-primary" style={{ width: "auto" }}>
                    Guardar
                  </button>
                </div>
              </form>
            ) : selectedItem ? (
              // DISPLAY DETAILED PANEL
              <>
                <div className="detail-header">
                  <div className="detail-header-info">
                    <div className="detail-large-icon" style={{ background: selectedItem.custom_icon || (selectedItem.category === "login" && selectedItem.url) ? "transparent" : "var(--bg-tertiary)" }}>
                      {selectedItem.custom_icon ? (
                        <img src={selectedItem.custom_icon} alt="" style={{ width: "100%", height: "100%", borderRadius: "10px", objectFit: "cover" }} />
                      ) : (selectedItem.category === "login" && selectedItem.url) ? (
                        <img 
                          src={`https://www.google.com/s2/favicons?domain=${getDomain(selectedItem.url)}&sz=64`} 
                          alt="" 
                          style={{ width: "32px", height: "32px", objectFit: "contain" }}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                            const parent = e.currentTarget.parentElement;
                            if (parent) {
                              parent.style.background = "var(--bg-tertiary)";
                              const fallback = parent.querySelector(".fallback-svg");
                              if (fallback) (fallback as HTMLElement).style.display = "block";
                            }
                          }}
                        />
                      ) : null}
                      <div className="fallback-svg" style={{ display: (selectedItem.custom_icon || (selectedItem.category === "login" && selectedItem.url)) ? "none" : "block" }}>
                        {selectedItem.category === "login" ? <IconUser /> : selectedItem.category === "card" ? <IconCard /> : selectedItem.category === "crypto" ? <IconWallet /> : selectedItem.category === "api" ? <IconCode /> : selectedItem.category === "alias" ? <IconMask /> : selectedItem.category === "passkey" ? <IconShield /> : <IconNote />}
                      </div>
                    </div>
                    <div className="detail-header-text">
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "2px" }}>
                        <h3 style={{ margin: 0 }}>{selectedItem.title}</h3>
                        <CustomSelect
                          width="auto"
                          value={selectedItem.vault_id || "default"}
                          onChange={(newVaultId) => handleMoveItemToVault(selectedItem.id, newVaultId)}
                          options={vaults.map(v => ({
                            value: v.id,
                            label: v.name,
                            icon: <span style={{ color: v.color || "var(--text-secondary)" }}>{renderVaultIcon(v.icon)}</span>
                          }))}
                        />
                      </div>
                      <p>
                        {t.category}: <strong>{selectedItem.category === "login" ? t.logins : selectedItem.category === "card" ? t.cards : selectedItem.category === "crypto" ? (t.cryptoWallets || "Crypto") : selectedItem.category === "api" ? t.apiKeys : selectedItem.category === "alias" ? (language === "es" ? "Alias de Correo" : language === "ja" ? "メールエイリアス" : language === "zh" ? "邮件别名" : "Email Aliases") : selectedItem.category === "passkey" ? t.passkeys : t.notes}</strong>
                      </p>
                      {selectedItem.tags && selectedItem.tags.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "6px" }}>
                          {selectedItem.tags.map(tag => {
                            const tagColor = tagColors[tag] || "#a1a1aa";
                            return (
                              <span
                                key={tag}
                                style={{
                                  fontSize: "9.5px",
                                  padding: "1.5px 7px",
                                  borderRadius: "10px",
                                  background: `${tagColor}22`,
                                  color: tagColor,
                                  border: `1px solid ${tagColor}44`,
                                  fontWeight: 500,
                                }}
                              >
                                #{tag}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="header-actions" style={{ gap: "8px" }}>
                    {(selectedItem.deleted_at || selectedItem.vault_id === "trash") ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ width: "auto", fontSize: "11px", padding: "6px 12px", borderRadius: "8px" }}
                          onClick={() => handleRestoreItem(selectedItem.id)}
                        >
                          {t.restore}
                        </button>
                        <button
                          type="button"
                          className="btn"
                          style={{ width: "auto", fontSize: "11px", padding: "6px 12px", borderRadius: "8px", background: "transparent", border: "1px solid var(--accent-red)", color: "var(--accent-red)" }}
                          onClick={() => handlePermanentDeleteItem(selectedItem.id)}
                        >
                          {t.deletePermanently}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="icon-btn"
                          title={selectedItem.is_pinned ? t.unpinItem : t.pinItem}
                          style={{ color: selectedItem.is_pinned ? "var(--accent-indigo)" : "var(--text-secondary)" }}
                          onClick={(e) => handleTogglePin(selectedItem.id, e)}
                        >
                          <IconPin />
                        </button>
                        <button
                          className="icon-btn"
                          title={selectedItem.is_favorite ? t.unfavoriteItem : t.favoriteItem}
                          style={{ color: selectedItem.is_favorite ? "#f59e0b" : "var(--text-secondary)" }}
                          onClick={(e) => handleToggleFavorite(selectedItem.id, e)}
                        >
                          <IconStar />
                        </button>
                        <button className="icon-btn" title="Editar" onClick={() => handleEditItem(selectedItem)}>
                          <IconEdit />
                        </button>
                        <button className="icon-btn" title="Eliminar" style={{ color: "var(--accent-red)" }} onClick={() => handleDeleteItem(selectedItem.id)}>
                          <IconTrash />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="detail-body">
                  {selectedItem.category === "api" && (
                    <div className="detail-field" style={{ background: "rgba(99, 102, 241, 0.08)", border: "1px solid rgba(99, 102, 241, 0.25)" }}>
                      <div className="field-label" style={{ color: "var(--accent-indigo)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "14px", height: "14px", display: "inline-flex", alignItems: "center" }}><IconCode /></span> {t.apiBadge}
                      </div>
                      {selectedItem.subscription_renewal_date && (
                        <div style={{ fontSize: "12px", color: "var(--text-secondary)", marginTop: "6px" }}>
                          <strong>{t.apiExpirationLabel}:</strong> {selectedItem.subscription_renewal_date}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedItem.category === "passkey" && (
                    <div className="detail-field" style={{ background: "rgba(139, 92, 246, 0.08)", border: "1px solid rgba(139, 92, 246, 0.25)" }}>
                      <div className="field-label" style={{ color: "var(--accent-indigo)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "14px", height: "14px", display: "inline-flex", alignItems: "center" }}><IconShield /></span> {t.passkeyActiveBadge}
                      </div>
                      {(selectedItem.passkey_relying_party || selectedItem.url) && (
                        <div style={{ fontSize: "13px", color: "var(--text-primary)", marginTop: "6px" }}>
                          <strong>{t.passkeyDomain}:</strong> {selectedItem.passkey_relying_party || selectedItem.url}
                        </div>
                      )}
                      {selectedItem.passkey_credential_id && (
                        <div style={{ fontSize: "12px", fontFamily: "monospace", color: "var(--text-secondary)", marginTop: "4px", wordBreak: "break-all" }}>
                          <strong>{t.passkeyCredentialId}:</strong> {selectedItem.passkey_credential_id}
                        </div>
                      )}
                    </div>
                  )}

                  {selectedItem.category === "crypto" && (
                    <>
                      {/* Blockchain Network Badge */}
                      <div className="detail-field" style={{ background: "rgba(99, 102, 241, 0.08)", border: "1px solid rgba(99, 102, 241, 0.25)" }}>
                        <div className="field-label" style={{ color: "var(--accent-indigo)", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                          <span style={{ width: "14px", height: "14px", display: "inline-flex", alignItems: "center" }}><IconWallet /></span>
                          {selectedItem.crypto_network || "Blockchain Network"}
                        </div>
                        {selectedItem.crypto_derivation_path && (
                          <div style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--text-secondary)", marginTop: "4px" }}>
                            <strong>Ruta de Derivación:</strong> {selectedItem.crypto_derivation_path}
                          </div>
                        )}
                      </div>

                      {/* Public Wallet Address */}
                      {selectedItem.crypto_public_address && (
                        <div className="detail-field">
                          <div className="field-label">{t.cryptoPublicAddress || "Dirección Pública (Wallet Address)"}</div>
                          <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.crypto_public_address!, "det-crypto-pub")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className="field-value" style={{ fontFamily: "monospace", fontSize: "12px", wordBreak: "break-all" }}>
                              {selectedItem.crypto_public_address}
                            </span>
                            <div className="field-actions">
                              <button
                                type="button"
                                className="icon-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowQrModal(generateQrSvgDataUrl(selectedItem.crypto_public_address!));
                                }}
                                title="Mostrar Código QR"
                              >
                                <IconQrCode />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Seed Phrase (BIP-39 Mnemonic) */}
                      {selectedItem.crypto_seed_phrase && (
                        <div className="detail-field">
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                            <div className="field-label">{t.cryptoSeedPhrase || "Frase Semilla (BIP-39 Mnemonic)"}</div>
                            <span style={{ fontSize: "10px", color: "var(--accent-indigo)", fontWeight: 600 }}>
                              {selectedItem.crypto_seed_phrase.trim().split(/\s+/).filter(Boolean).length} palabras
                            </span>
                          </div>
                          <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.crypto_seed_phrase!, "det-crypto-seed")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className={`field-value ${showPasswordInDetails ? "" : "password-masked"}`} style={{ fontFamily: "monospace", fontSize: "12px", lineHeight: "1.6" }}>
                              {showPasswordInDetails ? selectedItem.crypto_seed_phrase : "•••••••• •••••••• •••••••• ••••••••"}
                            </span>
                            <div className="field-actions">
                              <button
                                className="icon-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowPasswordInDetails(!showPasswordInDetails);
                                }}
                                title={showPasswordInDetails ? "Ocultar frase semilla" : "Mostrar frase semilla"}
                              >
                                {showPasswordInDetails ? <IconEyeOff /> : <IconEye />}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Private Key */}
                      {selectedItem.crypto_private_key && (
                        <div className="detail-field">
                          <div className="field-label">{t.cryptoPrivateKey || "Clave Privada"}</div>
                          <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.crypto_private_key!, "det-crypto-pk")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className={`field-value ${showPasswordInDetails ? "" : "password-masked"}`} style={{ fontFamily: "monospace", fontSize: "12px", wordBreak: "break-all" }}>
                              {showPasswordInDetails ? selectedItem.crypto_private_key : "••••••••••••••••••••••••••••••••"}
                            </span>
                            <div className="field-actions">
                              <button
                                className="icon-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowPasswordInDetails(!showPasswordInDetails);
                                }}
                                title={showPasswordInDetails ? "Ocultar clave privada" : "Mostrar clave privada"}
                              >
                                {showPasswordInDetails ? <IconEyeOff /> : <IconEye />}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {selectedItem.category !== "note" && (
                    <>
                      {selectedItem.username && (
                        <div className="detail-field">
                          <div className="field-label">{selectedItem.category === "card" ? "Titular / Número" : "Usuario / Correo"}</div>
                          <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.username!, "det-u")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className="field-value">{selectedItem.username}</span>
                          </div>
                          {selectedItem.is_alias_email && selectedItem.alias_id && (
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginTop: "8px", background: "rgba(255,255,255,0.02)", padding: "6px 10px", borderRadius: "8px", border: "1px solid var(--border-color)", flexWrap: "wrap" }}>
                              <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                                {language === "es" ? "Alias de Correo" : "Email Alias"}: <strong style={{ color: selectedItem.alias_status !== "deactivated" ? "#4ade80" : "#f87171" }}>{selectedItem.alias_status !== "deactivated" ? (language === "es" ? "Activo" : "Active") : (language === "es" ? "Bloqueado" : "Blocked")}</strong>
                              </span>
                              <div style={{ display: "flex", gap: "6px" }}>
                                <button
                                  type="button"
                                  className="btn"
                                  disabled={aliasToggleLoading}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleAlias(selectedItem);
                                  }}
                                  style={{ 
                                    padding: "4px 8px", 
                                    fontSize: "11px", 
                                    width: "auto", 
                                    cursor: "pointer",
                                    background: selectedItem.alias_status !== "deactivated" ? "rgba(239, 68, 68, 0.15)" : "rgba(34, 197, 94, 0.15)",
                                    border: selectedItem.alias_status !== "deactivated" ? "1px solid rgba(239, 68, 68, 0.3)" : "1px solid rgba(34, 197, 94, 0.3)",
                                    color: selectedItem.alias_status !== "deactivated" ? "#f87171" : "#4ade80",
                                    borderRadius: "4px"
                                  }}
                                >
                                  {selectedItem.alias_status !== "deactivated" 
                                    ? (language === "es" ? "Desactivar" : "Deactivate") 
                                    : (language === "es" ? "Activar" : "Activate")}
                                </button>
                                <button
                                  type="button"
                                  className="btn"
                                  disabled={aliasToggleLoading}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteRemoteAlias(selectedItem);
                                  }}
                                  style={{ 
                                    padding: "4px 8px", 
                                    fontSize: "11px", 
                                    width: "auto", 
                                    cursor: "pointer",
                                    background: "rgba(239, 68, 68, 0.2)",
                                    border: "1px solid rgba(239, 68, 68, 0.4)",
                                    color: "#ef4444",
                                    borderRadius: "4px"
                                  }}
                                  title={language === "es" ? "Eliminar alias por completo de Addy.io" : "Delete alias permanently from Addy.io"}
                                >
                                  {language === "es" ? "Eliminar de Addy.io" : "Delete from Addy.io"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {selectedItem.password && (
                        <div className="detail-field">
                          <div className="field-label">{selectedItem.category === "card" ? "CVV / PIN / Código" : "Contraseña"}</div>
                          <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.password!, "det-p")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className={`field-value ${showPasswordInDetails ? "" : "password-masked"}`}>
                              {showPasswordInDetails ? selectedItem.password : "••••••••••••••••"}
                            </span>
                            <div className="field-actions">
                              <button 
                                className="icon-btn" 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setShowPasswordInDetails(!showPasswordInDetails);
                                }}
                                title={showPasswordInDetails ? "Ocultar contraseña" : "Mostrar contraseña"}
                              >
                                {showPasswordInDetails ? <IconEyeOff /> : <IconEye />}
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {selectedItem.category === "login" && selectedItem.two_factor_secret && (
                        <div className="detail-field">
                          <div className="field-label">Código de Doble Factor (2FA)</div>
                          <div className="field-value-row" onClick={() => copyToClipboard(totpCode, "det-otp")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                            <span className="field-value" style={{ fontFamily: "monospace", fontSize: "22px", letterSpacing: "2px", fontWeight: "bold", color: "var(--text-primary)" }}>
                              {totpCode ? totpCode.substring(0, 3) + " " + totpCode.substring(3, 6) : "------"}
                            </span>
                            <div className="field-actions" style={{ alignItems: "center" }}>
                              <div style={{ position: "relative", width: "36px", height: "36px", display: "flex", alignItems: "center", justifyContent: "center" }} title={`${totpRemaining}s restantes`}>
                                <svg width="36" height="36" viewBox="0 0 36 36" style={{ transform: "rotate(-90deg)" }}>
                                  <circle
                                    cx="18"
                                    cy="18"
                                    r="14"
                                    fill="none"
                                    stroke="rgba(255, 255, 255, 0.1)"
                                    strokeWidth="3"
                                  />
                                  <circle
                                    cx="18"
                                    cy="18"
                                    r="14"
                                    fill="none"
                                    stroke={totpRemaining <= 5 ? "var(--accent-red, #ef4444)" : "#10b981"}
                                    strokeWidth="3"
                                    strokeDasharray="87.96"
                                    strokeDashoffset={87.96 * (1 - totpRemaining / 30)}
                                    strokeLinecap="round"
                                    style={{
                                      transition: "stroke-dashoffset 0.3s linear, stroke 0.3s ease"
                                    }}
                                  />
                                </svg>
                                <span style={{
                                  position: "absolute",
                                  fontSize: "11px",
                                  fontWeight: "bold",
                                  fontFamily: "monospace",
                                  color: totpRemaining <= 5 ? "var(--accent-red, #ef4444)" : "var(--text-primary)"
                                }}>
                                  {totpRemaining}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {selectedItem.category === "login" && selectedItem.url && (
                    <div className="detail-field">
                      {detectPhishingDomain(selectedItem.url).isPhishing && (
                        <div style={{ background: "rgba(245, 158, 11, 0.12)", border: "1px solid rgba(245, 158, 11, 0.4)", borderRadius: "10px", padding: "10px 14px", marginBottom: "10px", display: "flex", alignItems: "center", gap: "10px" }}>
                          <div style={{ width: "20px", height: "20px", color: "#f59e0b", display: "inline-flex", alignItems: "center", flexShrink: 0 }}>
                            <IconShieldAlert />
                          </div>
                          <div>
                            <div style={{ fontSize: "12px", fontWeight: 700, color: "#f59e0b" }}>
                              {t.phishingWarningTitle || "Alerta Anti-Phishing: Dominio Sospechoso"}
                            </div>
                            <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "2px" }}>
                              {detectPhishingDomain(selectedItem.url).reason}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="field-label">Sitio Web (URL)</div>
                      <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.url!, "det-url")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                        <span className="field-value">{selectedItem.url}</span>
                        <div className="field-actions">
                          <a 
                            href={selectedItem.url.startsWith("http") ? selectedItem.url : `https://${selectedItem.url}`} 
                            target="_blank" 
                            rel="noreferrer" 
                            className="icon-btn"
                            onClick={(e) => e.stopPropagation()}
                            title="Abrir enlace en navegador"
                          >
                            <IconGlobe />
                          </a>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedItem.category === "api" && selectedItem.passkey_user_handle && (
                    <div className="detail-field">
                      <div className="field-label">{t.apiPublicKeyLabel}</div>
                      <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.passkey_user_handle!, "det-pubkey")} style={{ cursor: "pointer" }} title="Haz clic para copiar">
                        <span className="field-value" style={{ fontFamily: "monospace", fontSize: "12px", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                          {selectedItem.passkey_user_handle}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 2FA Backup Codes Checklist */}
                  {selectedItem.backup_codes && selectedItem.backup_codes.length > 0 && (
                    <div className="detail-field" style={{ background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border-color)", padding: "14px 16px" }}>
                      <div className="field-label" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                        <span>{t.backupCodesTitle}</span>
                        <span className="gen-val-badge" style={{ fontSize: "11px" }}>
                          {selectedItem.backup_codes.filter(c => !c.used).length} / {selectedItem.backup_codes.length} {t.backupCodesCount}
                        </span>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: "8px" }}>
                        {selectedItem.backup_codes.map((bc, idx) => (
                          <div 
                            key={idx}
                            onClick={() => handleToggleBackupCodeUsed(selectedItem.id, idx)}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              padding: "6px 10px",
                              borderRadius: "6px",
                              background: bc.used ? "rgba(239, 68, 68, 0.1)" : "rgba(255, 255, 255, 0.04)",
                              border: bc.used ? "1px solid rgba(239, 68, 68, 0.25)" : "1px solid var(--border-color)",
                              cursor: "pointer",
                              transition: "all 0.15s ease",
                              opacity: bc.used ? 0.6 : 1
                            }}
                          >
                            <input 
                              type="checkbox" 
                              checked={bc.used} 
                              readOnly 
                              style={{ cursor: "pointer" }}
                            />
                            <span style={{
                              fontFamily: "monospace",
                              fontSize: "12px",
                              textDecoration: bc.used ? "line-through" : "none",
                              color: bc.used ? "var(--accent-red)" : "var(--text-primary)"
                            }}>
                              {dec(bc.code)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Password History */}
                  {selectedItem.password_history && selectedItem.password_history.length > 0 && (
                    <div className="detail-field">
                      <div className="field-label">{t.passwordHistory} ({selectedItem.password_history.length})</div>
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
                        {selectedItem.password_history.map((hist, hIdx) => {
                          const isVisible = !!visibleHistory[`${selectedItem.id}-${hIdx}`];
                          return (
                            <div 
                              key={hIdx} 
                              className="history-item-row"
                              onClick={() => copyToClipboard(hist.password, `hist-${hIdx}`)}
                              title="Haz clic para copiar"
                              style={{ 
                                display: "flex", 
                                alignItems: "center", 
                                justifyContent: "space-between", 
                                padding: "8px 12px", 
                                background: "rgba(0,0,0,0.2)", 
                                borderRadius: "6px", 
                                border: "1px solid var(--border-color)",
                                cursor: "pointer",
                                transition: "all 0.15s ease"
                              }}
                            >
                              <div>
                                <div style={{ fontFamily: "monospace", fontSize: "13px", color: "var(--text-primary)" }}>
                                  {isVisible ? hist.password : "•".repeat(Math.max(8, hist.password.length))}
                                </div>
                                <div style={{ fontSize: "10px", color: "var(--text-muted)", marginTop: "2px" }}>
                                  {new Date(hist.updated_at).toLocaleString()}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleHistoryVisibility(hIdx);
                                }}
                                className="icon-btn"
                                title={isVisible ? "Ocultar contraseña" : "Mostrar contraseña"}
                              >
                                {isVisible ? <IconEyeOff /> : <IconEye />}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Subscription Info */}
                  {selectedItem.is_subscription && (
                    <div className="detail-field" style={{ background: "rgba(16, 185, 129, 0.08)", border: "1px solid rgba(16, 185, 129, 0.25)" }}>
                      <div className="field-label" style={{ color: "#10b981", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "14px", height: "14px", display: "inline-flex", alignItems: "center" }}><IconCard /></span> {t.subscriptionsTitle}
                      </div>
                      <div style={{ display: "flex", gap: "16px", marginTop: "6px", fontSize: "13px" }}>
                        {selectedItem.subscription_cost && (
                          <div>
                            <strong>{t.costLabel}:</strong> ${selectedItem.subscription_cost} / {selectedItem.subscription_cycle === "yearly" ? t.yearly : t.monthly}
                          </div>
                        )}
                        {selectedItem.subscription_renewal_date && (
                          <div>
                            <strong>{t.renewalDateLabel}:</strong> {selectedItem.subscription_renewal_date}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {selectedItem.notes && (
                    <div className="detail-field" style={{ flex: 1, display: "flex", flexDirection: "column" }}>
                      <div className="field-label">Notas / Contenido</div>
                      <div className="field-value-row" onClick={() => copyToClipboard(selectedItem.notes!, "det-notes")} style={{ flex: 1, alignItems: "flex-start", cursor: "pointer" }} title="Haz clic para copiar">
                        <span className="field-value" style={{ whiteSpace: "pre-wrap", display: "block", width: "100%", userSelect: "text" }}>
                          {selectedItem.notes}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Secure File Attachments Section */}
                  <div className="detail-field" style={{ marginTop: "14px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border-color)", borderRadius: "12px", padding: "14px" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                      <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "14px", height: "14px", display: "inline-flex", alignItems: "center", color: "var(--accent-indigo)" }}><IconFolder /></span> {t.attachmentsTitle || "Archivos Adjuntos Seguros"} ({selectedItem.attachments?.length || 0})
                      </span>
                      <label className="btn btn-secondary" style={{ width: "auto", fontSize: "10px", padding: "4px 10px", cursor: "pointer", margin: 0, borderRadius: "6px" }}>
                        + {t.addAttachmentBtn || "Adjuntar Archivo"}
                        <input
                          type="file"
                          style={{ display: "none" }}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            if (file.size > 5 * 1024 * 1024) {
                              showToast(t.attachmentLimitError || "El archivo excede el límite de 5MB", "error");
                              return;
                            }
                            const reader = new FileReader();
                            reader.onload = async () => {
                              const base64 = (reader.result as string).split(",")[1];
                              const newAttachment: AttachmentEntry = {
                                id: crypto.randomUUID(),
                                name: file.name,
                                size: file.size,
                                type: file.type,
                                data_base64: base64
                              };
                              const updatedAttachments = [...(selectedItem.attachments || []), newAttachment];
                              const updatedList = items.map(it => it.id === selectedItem.id ? { ...it, attachments: updatedAttachments } : it);
                              setItems(updatedList);
                              setSelectedItem({ ...selectedItem, attachments: updatedAttachments });
                              try {
                                await invoke("save_items", { items: updatedList });
                                showToast(t.attachmentAddedToast || "Archivo adjuntado con éxito");
                              } catch {}
                            };
                            reader.readAsDataURL(file);
                          }}
                        />
                      </label>
                    </div>

                    {(!selectedItem.attachments || selectedItem.attachments.length === 0) ? (
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", fontStyle: "italic" }}>
                        {t.noAttachments || "No hay archivos adjuntos en este elemento."}
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {selectedItem.attachments.map(att => (
                          <div key={att.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-tertiary)", padding: "8px 12px", borderRadius: "8px", border: "1px solid var(--border-color)" }}>
                            <div>
                              <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{att.name}</div>
                              <div style={{ fontSize: "10px", color: "var(--text-secondary)" }}>{formatFileSize(att.size)}</div>
                            </div>
                            <div style={{ display: "flex", gap: "6px" }}>
                              <a
                                href={`data:${att.type};base64,${att.data_base64}`}
                                download={att.name}
                                className="icon-btn"
                                title="Descargar archivo"
                              >
                                <IconDownload />
                              </a>
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ color: "var(--accent-red)" }}
                                title="Eliminar archivo"
                                onClick={async () => {
                                  const updatedAttachments = selectedItem.attachments?.filter(x => x.id !== att.id) || [];
                                  const updatedList = items.map(it => it.id === selectedItem.id ? { ...it, attachments: updatedAttachments } : it);
                                  setItems(updatedList);
                                  setSelectedItem({ ...selectedItem, attachments: updatedAttachments });
                                  try {
                                    await invoke("save_items", { items: updatedList });
                                    showToast("Archivo eliminado");
                                  } catch {}
                                }}
                              >
                                <IconTrash />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Access Audit Log Section (Always Visible for Selected Item) */}
                  <div className="detail-field" style={{ marginTop: "14px", background: "rgba(255, 255, 255, 0.02)", border: "1px solid var(--border-color)", borderRadius: "12px", padding: "12px 14px" }}>
                    <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-secondary)", marginBottom: "8px", textTransform: "uppercase", letterSpacing: "0.5px", display: "flex", alignItems: "center", gap: "6px" }}>
                      <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}><IconShield /></span> {t.accessLogsTitle || "Historial de Accesos"} ({selectedItem.access_logs?.length || 0})
                    </div>
                    {(!selectedItem.access_logs || selectedItem.access_logs.length === 0) ? (
                      <div style={{ fontSize: "11px", color: "var(--text-muted)", fontStyle: "italic" }}>
                        {t.noAccessLogs || "Sin registros de acceso recientes en este elemento."}
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxHeight: "120px", overflowY: "auto" }}>
                        {selectedItem.access_logs.map((log, lIdx) => (
                          <div key={lIdx} style={{ fontSize: "10px", color: "var(--text-muted)", display: "flex", justifyContent: "space-between", background: "var(--bg-tertiary)", padding: "4px 8px", borderRadius: "6px" }}>
                            <span>{log.action}</span>
                            <span style={{ fontFamily: "monospace", color: "var(--text-secondary)" }}>{log.timestamp}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div style={{
                    marginTop: "32px",
                    display: "flex",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: "8px",
                    fontSize: "11px",
                    color: "var(--text-muted)",
                    flexWrap: "wrap",
                    borderTop: "1px solid var(--border-color)",
                    paddingTop: "16px"
                  }}>
                    <span>Creado: {formatDateForProton(selectedItem.created_at)}</span>
                    <span style={{ opacity: 0.5 }}>•</span>
                    <span>Modificado: {formatDateForProton(selectedItem.updated_at)}</span>
                  </div>
                </div>
              </>
            ) : (
              // EMPTY STATE DETAIL PANEL
              <div className="empty-state">
                <IconShield />
                <p>Selecciona un elemento para ver sus detalles o crea uno nuevo</p>
              </div>
            )}
          </div>
        </>
      ) : activeTab === "health" ? (
        // SECURITY HEALTH AUDIT SCREEN
        <div className="main-content-container">
          <div className="settings-wrapper" style={{ maxWidth: "850px" }}>
            {/* Header */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "12px" }}>
              <div>
                <h2 style={{ fontFamily: "var(--font-display)", fontSize: "24px", margin: "0 0 4px 0", display: "flex", alignItems: "center", gap: "10px" }}>
                  <span style={{ color: "var(--accent-indigo)", display: "inline-flex" }}><IconActivity /></span>
                  {t.securityHealthTitle || "Salud de Seguridad"}
                </h2>
                <p style={{ color: "var(--text-secondary)", fontSize: "14px", margin: 0 }}>
                  Análisis de seguridad local en tiempo real sin enviar datos a internet.
                </p>
              </div>
            </div>

            {/* Health Score Gauge / Overview Banner */}
            {(() => {
              const report = auditVaultHealth(items.map(deobfuscateItem) as any);
              const scoreColor = report.healthScore >= 80 ? "#10b981" : report.healthScore >= 50 ? "#f59e0b" : "#ef4444";
              const scoreBadge = report.healthScore >= 80 ? "Excelente" : report.healthScore >= 50 ? "En Riesgo" : "Crítico";
              
              return (
                <>
                  <div style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "20px",
                    background: "var(--bg-tertiary)",
                    border: "1px solid var(--border-color)",
                    borderRadius: "14px",
                    padding: "18px 20px"
                  }}>
                    {/* Score Circle */}
                    <div style={{
                      width: "72px",
                      height: "72px",
                      borderRadius: "50%",
                      border: `4px solid ${scoreColor}`,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                      boxShadow: `0 0 12px ${scoreColor}30`
                    }}>
                      <span style={{ fontSize: "22px", fontWeight: 800, color: "var(--text-primary)", fontFamily: "var(--font-display)" }}>
                        {report.healthScore}%
                      </span>
                      <span style={{ fontSize: "9px", fontWeight: 700, color: scoreColor, textTransform: "uppercase" }}>
                        {scoreBadge}
                      </span>
                    </div>

                    <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}>
                      <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "var(--text-primary)" }}>
                        {t.vaultHealthScore || "Puntuación de Salud de la Bóveda"}
                      </h3>
                      <p style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.4 }}>
                        Se han analizado <strong style={{ color: "var(--text-primary)" }}>{report.totalAnalyzed}</strong> credenciales localmente en tu bóveda.
                      </p>
                      <div style={{ display: "flex", gap: "8px", marginTop: "4px", flexWrap: "wrap" }}>
                        <span style={{ fontSize: "10px", background: "rgba(239, 68, 68, 0.12)", border: "1px solid rgba(239, 68, 68, 0.25)", color: "#f87171", padding: "3px 8px", borderRadius: "5px", fontWeight: 600 }}>
                          {report.reusedGroups.reduce((a, g) => a + g.items.length, 0)} Reutilizadas
                        </span>
                        <span style={{ fontSize: "10px", background: "rgba(245, 158, 11, 0.12)", border: "1px solid rgba(245, 158, 11, 0.25)", color: "#fbbf24", padding: "3px 8px", borderRadius: "5px", fontWeight: 600 }}>
                          {report.weakIssues.length} Débiles
                        </span>
                        <span style={{ fontSize: "10px", background: "rgba(99, 102, 241, 0.12)", border: "1px solid rgba(99, 102, 241, 0.25)", color: "var(--accent-indigo)", padding: "3px 8px", borderRadius: "5px", fontWeight: 600 }}>
                          {report.expiringIssues.length} Por Expirar
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 1. Reused Passwords Audit Section */}
                  <div className="settings-section">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", borderBottom: "1px solid var(--border-color)", paddingBottom: "10px" }}>
                      <div style={{ color: "#ef4444", width: "18px", height: "18px", display: "inline-flex" }}><IconAlertCircle /></div>
                      <div>
                        <h4 style={{ margin: 0, fontSize: "14px", fontWeight: 700, border: "none", padding: 0 }}>
                          {t.reusedPasswordsTitle || "Contraseñas Reutilizadas"} ({report.reusedGroups.length} Grupos)
                        </h4>
                        <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                          Cuentas que comparten la misma contraseña.
                        </span>
                      </div>
                    </div>

                    {report.reusedGroups.length === 0 ? (
                      <div style={{ fontSize: "12px", color: "#10b981", padding: "8px 0", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "16px", height: "16px", display: "inline-flex" }}><IconCheckCircle /></span>
                        No tienes contraseñas reutilizadas en tu bóveda.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                        {report.reusedGroups.map((group, idx) => (
                          <div key={idx} style={{ background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "8px", padding: "10px" }}>
                            <div style={{ fontSize: "11px", fontWeight: 700, color: "#ef4444", marginBottom: "6px", textTransform: "uppercase" }}>
                              Contraseña compartida por {group.items.length} cuentas:
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                              {group.items.map(it => (
                                <div key={it.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-tertiary)", padding: "6px 10px", borderRadius: "6px" }}>
                                  <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                                    {it.title} <span style={{ fontSize: "11px", color: "var(--text-secondary)", fontWeight: 400 }}>({it.username || "Sin usuario"})</span>
                                  </div>
                                  <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => {
                                      setSelectedItem(deobfuscateItem(it as PasswordItem));
                                      setActiveTab(it.category as any || "login");
                                    }}
                                    style={{ fontSize: "11px", padding: "4px 10px", borderRadius: "6px", width: "auto" }}
                                  >
                                    {t.resolveFixBtn || "Resolver / Cambiar"}
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 2. Weak Passwords Audit Section */}
                  <div className="settings-section">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", borderBottom: "1px solid var(--border-color)", paddingBottom: "10px" }}>
                      <div style={{ color: "#f59e0b", width: "18px", height: "18px", display: "inline-flex" }}><IconAlertCircle /></div>
                      <div>
                        <h4 style={{ margin: 0, fontSize: "14px", fontWeight: 700, border: "none", padding: 0 }}>
                          {t.weakPasswordsTitle || "Contraseñas Débiles o Vulnerables"} ({report.weakIssues.length})
                        </h4>
                        <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                          Claves cortas o vulnerables a ataques de fuerza bruta.
                        </span>
                      </div>
                    </div>

                    {report.weakIssues.length === 0 ? (
                      <div style={{ fontSize: "12px", color: "#10b981", padding: "8px 0", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "16px", height: "16px", display: "inline-flex" }}><IconCheckCircle /></span>
                        Todas tus contraseñas cumplen con los estándares de fuerza.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {report.weakIssues.map((issue, idx) => (
                          <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-secondary)", border: "1px solid var(--border-color)", padding: "8px 12px", borderRadius: "8px" }}>
                            <div>
                              <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{issue.item.title}</div>
                              <div style={{ fontSize: "11px", color: "#fbbf24" }}>Motivo: {issue.reason}</div>
                            </div>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                setSelectedItem(deobfuscateItem(issue.item as PasswordItem));
                                setActiveTab(issue.item.category as any || "login");
                              }}
                              style={{ fontSize: "11px", padding: "4px 10px", borderRadius: "6px", width: "auto" }}
                            >
                              {t.generateStrongPassBtn || "Generar Contraseña Fuerte"}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 3. Expiring Credit Cards & API Keys Section */}
                  <div className="settings-section">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", borderBottom: "1px solid var(--border-color)", paddingBottom: "10px" }}>
                      <div style={{ color: "var(--accent-indigo)", width: "18px", height: "18px", display: "inline-flex" }}><IconCard /></div>
                      <div>
                        <h4 style={{ margin: 0, fontSize: "14px", fontWeight: 700, border: "none", padding: 0 }}>
                          {t.expiringItemsTitle || "Puntos de Expiración (Tarjetas & Llaves API)"} ({report.expiringIssues.length})
                        </h4>
                        <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                          Tarjetas de crédito o credenciales próximas a vencer.
                        </span>
                      </div>
                    </div>

                    {report.expiringIssues.length === 0 ? (
                      <div style={{ fontSize: "12px", color: "#10b981", padding: "8px 0", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ width: "16px", height: "16px", display: "inline-flex" }}><IconCheckCircle /></span>
                        No tienes tarjetas ni llaves API próximas a vencer.
                      </div>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {report.expiringIssues.map((issue, idx) => (
                          <div key={idx} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-secondary)", border: issue.isExpired ? "1px solid rgba(239, 68, 68, 0.4)" : "1px solid var(--border-color)", padding: "8px 12px", borderRadius: "8px" }}>
                            <div>
                              <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{issue.item.title}</div>
                              <div style={{ fontSize: "11px", color: issue.isExpired ? "#ef4444" : "#f59e0b" }}>
                                {issue.isExpired ? `EXPIRADO (${issue.expiryDate})` : `Expira en ${issue.daysRemaining} días (${issue.expiryDate})`}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => {
                                setSelectedItem(deobfuscateItem(issue.item as PasswordItem));
                                setActiveTab(issue.item.category as any || "card");
                              }}
                              style={{ fontSize: "11px", padding: "4px 10px", borderRadius: "6px", width: "auto" }}
                            >
                              Ver Registro
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 4. k-Anonymity HaveIBeenPwned SHA-1 Scanner */}
                  <div className="settings-section">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", borderBottom: "1px solid var(--border-color)", paddingBottom: "10px" }}>
                      <div style={{ color: "var(--accent-indigo)", width: "18px", height: "18px", display: "inline-flex" }}><IconShield /></div>
                      <div>
                        <h4 style={{ margin: 0, fontSize: "14px", fontWeight: 700, border: "none", padding: 0 }}>
                          {t.kAnonymityCheckTitle || "Verificador de Brechas k-Anonymity (Offline SHA-1)"}
                        </h4>
                        <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                          Comprueba en tiempo real si una contraseña ha sido filtrada públicamente usando el protocolo seguro k-Anonymity.
                        </span>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
                      <input
                        type="password"
                        className="input-field"
                        placeholder="Ingresa cualquier contraseña para verificar en brechas de datos (ej. 123456)..."
                        value={pwnedAuditResult?.pwd || ""}
                        onChange={async (e) => {
                          const val = e.target.value;
                          if (!val) {
                            setPwnedAuditResult(null);
                            return;
                          }
                          setPwnedAuditResult({ pwd: val, hash: "", prefix: "", isPwned: false, count: 0, loading: true });
                          const res = await checkPwnedPassword(val);
                          setPwnedAuditResult({
                            pwd: val,
                            hash: res.fullHash,
                            prefix: res.prefix,
                            isPwned: res.isPwned,
                            count: res.count,
                            loading: false
                          });
                        }}
                        style={{ flex: 1, fontSize: "12px", padding: "8px 12px" }}
                      />
                    </div>

                    {pwnedAuditResult && (
                      <div style={{ background: "var(--bg-tertiary)", border: "1px solid var(--border-color)", borderRadius: "10px", padding: "12px", fontSize: "11px", display: "flex", flexDirection: "column", gap: "8px" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", color: "var(--text-secondary)" }}>
                          <span>Hash SHA-1 Local: <strong style={{ fontFamily: "monospace", color: "var(--text-primary)" }}>{pwnedAuditResult.hash || "Calculando..."}</strong></span>
                          <span>Prefijo 5-char k-Anonymity: <strong style={{ fontFamily: "monospace", color: "#10b981" }}>{pwnedAuditResult.prefix || "..."}</strong></span>
                        </div>

                        {pwnedAuditResult.loading ? (
                          <div style={{ fontSize: "11px", color: "var(--text-muted)", fontStyle: "italic" }}>
                            Consultando modelo k-Anonymity...
                          </div>
                        ) : pwnedAuditResult.isPwned ? (
                          <div style={{ background: "rgba(239, 68, 68, 0.15)", border: "1px solid rgba(239, 68, 68, 0.4)", borderRadius: "8px", padding: "10px 12px", color: "#f87171", display: "flex", flexDirection: "column", gap: "4px" }}>
                            <div style={{ fontWeight: 700, fontSize: "12px", display: "flex", alignItems: "center", gap: "6px" }}>
                              <span style={{ width: "16px", height: "16px", display: "inline-flex" }}><IconAlertCircle /></span>
                              ¡ALERTA DE FILTRACIÓN PÚBLICA!
                            </div>
                            <div style={{ fontSize: "11px", color: "var(--text-primary)" }}>
                              Esta contraseña ha sido expuesta exactamente <strong style={{ color: "#ef4444" }}>{pwnedAuditResult.count.toLocaleString()} veces</strong> en brechas de seguridad públicas conocidas. ¡Se recomienda no utilizarla bajo ninguna circunstancia!
                            </div>
                          </div>
                        ) : (
                          <div style={{ background: "rgba(16, 185, 129, 0.15)", border: "1px solid rgba(16, 185, 129, 0.4)", borderRadius: "8px", padding: "10px 12px", color: "#34d399", display: "flex", flexDirection: "column", gap: "4px" }}>
                            <div style={{ fontWeight: 700, fontSize: "12px", display: "flex", alignItems: "center", gap: "6px" }}>
                              <span style={{ width: "16px", height: "16px", display: "inline-flex" }}><IconCheckCircle /></span>
                              ¡SIN REGISTRO DE FILTRACIÓN!
                            </div>
                            <div style={{ fontSize: "11px", color: "var(--text-primary)" }}>
                              Esta contraseña no ha sido encontrada en las listas de contraseñas vulneradas públicamente.
                            </div>
                          </div>
                        )}

                        <div style={{ color: "var(--text-muted)", fontSize: "10px", display: "flex", alignItems: "center", gap: "6px", borderTop: "1px solid var(--border-color)", paddingTop: "6px" }}>
                          <span style={{ width: "12px", height: "12px", display: "inline-flex", color: "var(--accent-indigo)" }}><IconLock /></span>
                          ¿Cómo funciona k-Anonymity? Tu contraseña nunca se envía a internet. Solo los primeros 5 caracteres del hash son evaluados de forma matemática para garantizar 100% privacidad.
                        </div>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : activeTab === "generator" ? (
        // PASSWORD GENERATOR SCREEN
        <div className="main-content-container">
          <div className="generator-wrapper">
          <h2 style={{ fontFamily: "var(--font-display)", fontSize: "24px" }}>Generador de Contraseñas</h2>
          <p style={{ color: "var(--text-secondary)", fontSize: "14px" }}>Crea contraseñas altamente seguras y aleatorias en tu propia máquina.</p>

          <div className="generator-result" style={{ background: "rgba(0, 0, 0, 0.25)", padding: "20px" }}>
            <span className="generated-password" style={{ fontSize: "18px", color: "var(--text-primary)", fontWeight: "600" }}>
              {generatedPass || "Selecciona alguna opción..."}
            </span>
            <div style={{ display: "flex", gap: "8px", flexShrink: 0 }}>
              <button
                type="button"
                className="icon-btn"
                title="Regenerar"
                onClick={handleGeneratePassword}
                style={{ padding: "8px", display: "flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "none", color: "var(--text-secondary)", cursor: "pointer" }}
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>
              </button>
              {generatedPass && (
                <button
                  type="button"
                  className="icon-btn"
                  title="Copiar contraseña"
                  onClick={() => copyToClipboard(generatedPass, "gen-p")}
                  style={{ padding: "8px", display: "flex", alignItems: "center", justifyContent: "center", background: "transparent", border: "none", color: "var(--text-secondary)", cursor: "pointer" }}
                >
                  {copiedField === "gen-p" ? <IconCheck /> : <IconCopy />}
                </button>
              )}
            </div>
          </div>

          <div className="settings-section" style={{ background: "rgba(255, 255, 255, 0.01)" }}>
            <div className="gen-type-selector" style={{ marginBottom: "8px" }}>
              <button
                type="button"
                className={`gen-type-btn ${genType === "random" ? "active" : ""}`}
                onClick={() => setGenType("random")}
              >
                Aleatoria
              </button>
              <button
                type="button"
                className={`gen-type-btn ${genType === "passphrase" ? "active" : ""}`}
                onClick={() => setGenType("passphrase")}
              >
                Memorizable
              </button>
            </div>

            <div className="form-group">
              <label style={{ display: "flex", justifyContent: "space-between", marginBottom: "8px" }}>
                <span>{genType === "random" ? "Longitud de la Contraseña:" : "Número de Palabras:"}</span>
                <span className="gen-val-badge">{genType === "random" ? genLength : genWordsCount}</span>
              </label>
              <div className="slider-container" style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>{genType === "random" ? 8 : 3}</span>
                <input
                  type="range"
                  min={genType === "random" ? 8 : 3}
                  max={genType === "random" ? 256 : 10}
                  className="gen-slider"
                  value={genType === "random" ? genLength : genWordsCount}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    if (genType === "random") setGenLength(val);
                    else setGenWordsCount(val);
                  }}
                  style={{ flex: 1 }}
                />
                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>{genType === "random" ? 256 : 10}</span>
              </div>
            </div>

            {genType === "random" && (
              <div className="form-group" style={{ marginBottom: "0px" }}>
                <label style={{ marginBottom: "8px" }}>Chips de Parámetros</label>
                <div className="gen-checkbox-grid">
                  <label className="gen-chip">
                    <input type="checkbox" checked={genUpper} onChange={(e) => setGenUpper(e.target.checked)} />
                    <span>A-Z</span>
                  </label>
                  <label className="gen-chip">
                    <input type="checkbox" checked={genLower} onChange={(e) => setGenLower(e.target.checked)} />
                    <span>a-z</span>
                  </label>
                  <label className="gen-chip">
                    <input type="checkbox" checked={genDigits} onChange={(e) => setGenDigits(e.target.checked)} />
                    <span>0-9</span>
                  </label>
                  <label className="gen-chip">
                    <input type="checkbox" checked={genSymbols} onChange={(e) => setGenSymbols(e.target.checked)} />
                    <span>#$&</span>
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      ) : (
        // SETTINGS SCREEN
        <div className="main-content-container">
          <div className="settings-wrapper">
          <div className="settings-header" style={{ marginBottom: "16px" }}>
            <h2 style={{ fontFamily: "var(--font-display)", fontSize: "24px", margin: "0 0 4px 0" }}>{t.settingsTitle}</h2>
            <p style={{ color: "var(--text-secondary)", fontSize: "14px", margin: 0 }}>{t.settingsSubtitle}</p>
          </div>

          {/* Settings Category Segmented Pill Bar */}
          <div className="settings-tabs-bar" style={{
            display: "flex",
            flexDirection: "row",
            flexWrap: "nowrap",
            width: "100%",
            gap: "4px",
            marginBottom: "20px",
            background: "var(--bg-tertiary)",
            backdropFilter: "blur(12px)",
            border: "1px solid var(--border-color)",
            padding: "4px",
            borderRadius: "12px",
            boxSizing: "border-box"
          }}>
            {[
              { id: "language", label: language === "es" ? "Idioma" : language === "ja" ? "言語" : language === "zh" ? "语言" : "Language", icon: <IconGlobe /> },
              { id: "security", label: language === "es" ? "Seguridad" : language === "ja" ? "セキュリティ" : language === "zh" ? "安全" : "Security", icon: <IconLock /> },
              { id: "appearance", label: language === "es" ? "Apariencia" : language === "ja" ? "外観" : language === "zh" ? "外观" : "Appearance", icon: <IconPalette /> },
              { id: "data", label: language === "es" ? "Datos" : language === "ja" ? "データ" : language === "zh" ? "数据" : "Data", icon: <IconDownload /> },
              { id: "integrations", label: language === "es" ? "Alias" : language === "ja" ? "エイリアス" : language === "zh" ? "别名" : "Aliases", icon: <IconMail /> }
            ].map(tab => {
              const isActive = settingsSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSettingsSubTab(tab.id as any)}
                  title={tab.label}
                  style={{
                    flex: 1,
                    width: "auto",
                    padding: isExtension ? "6px 2px" : "8px 6px",
                    borderRadius: "8px",
                    border: isActive ? "1px solid var(--border-focus)" : "1px solid transparent",
                    background: isActive ? "var(--bg-secondary)" : "transparent",
                    color: isActive ? "var(--text-primary)" : "var(--text-secondary)",
                    fontWeight: isActive ? 700 : 500,
                    fontSize: isExtension ? "10px" : "12px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: isExtension ? "3px" : "6px",
                    transition: "all 0.15s ease",
                    fontFamily: "var(--font-main)",
                    whiteSpace: "nowrap",
                    boxShadow: isActive ? "var(--card-box-shadow)" : "none"
                  }}
                >
                  <div style={{
                    width: "16px",
                    height: "16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                    color: isActive ? "var(--text-primary)" : "var(--text-muted)",
                    transition: "color 0.15s ease"
                  }}>
                    {tab.icon}
                  </div>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* 1. Language & Region */}
          {settingsSubTab === "language" && (
            <div className="settings-section">
              <div className="settings-section-header" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
                <div style={{ color: "var(--accent-indigo)" }}><IconGlobe /></div>
                <h4 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>{t.languageSection}</h4>
              </div>

              <div className="settings-row">
                <div className="settings-info">
                  <span className="settings-title">{t.languageTitle}</span>
                  <span className="settings-desc">{t.languageDesc}</span>
                </div>
                <CustomSelect
                  width="200px"
                  value={language}
                  onChange={(val) => {
                    setLanguage(val as Language);
                    localStorage.setItem("umbrakey_language", val);
                    showToast(val === "es" ? "Idioma cambiado a Español" : val === "en" ? "Language changed to English" : val === "ja" ? "言語を日本語に変更しました" : "语言已更改为中文");
                  }}
                  options={LANGUAGES.map(l => ({
                    value: l.id,
                    label: l.name
                  }))}
                />
              </div>
            </div>
          )}

          {/* 2. Security & Access */}
          {settingsSubTab === "security" && (
            <div className="settings-section">
            <div className="settings-section-header" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
              <div style={{ color: "var(--accent-indigo)" }}><IconLock /></div>
              <h4 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>{t.securitySection}</h4>
            </div>

            {/* Inactivity Auto-Lock */}
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-title">{t.autoLockTitle}</span>
                <span className="settings-desc">{t.autoLockDesc}</span>
              </div>
              <CustomSelect
                width="220px"
                value={autoLockTimeout.toString()}
                onChange={(val) => {
                  const num = parseInt(val);
                  setAutoLockTimeout(num);
                  localStorage.setItem("umbrakey_autolock_time", val);
                  const winChrome = (window as any).chrome;
                  if (winChrome && winChrome.storage && winChrome.storage.local) {
                    winChrome.storage.local.set({ "umbrakey_autolock_time": val });
                  }
                  let timeLabel = "";
                  if (num === 0) timeLabel = t.lockNever;
                  else if (num === -1) timeLabel = t.lockOnExit;
                  else timeLabel = `${num} min`;
                  showToast(`${t.autoLockTitle}: ${timeLabel}`);
                }}
                options={[
                  { value: "1", label: t.lock1Min },
                  { value: "5", label: t.lock5Min },
                  { value: "15", label: t.lock15Min },
                  ...(isExtension ? [{ value: "-1", label: t.lockOnExitOpt }] : []),
                  { value: "0", label: t.lockNever }
                ]}
              />
            </div>

            {/* Quick PIN Row */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "12px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.quickPin}</span>
                <span className="settings-desc">{t.quickPinDesc}</span>
              </div>
              <div style={{ display: "flex", gap: "8px" }}>
                {pinEnabled ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: "auto", padding: "6px 12px", fontSize: "12px", borderRadius: "8px" }}
                      onClick={() => setShowPinSetupModal(true)}
                    >
                      {t.changePin}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ width: "auto", padding: "6px 12px", fontSize: "12px", borderRadius: "8px", background: "transparent", border: "1px solid var(--accent-red)", color: "var(--accent-red)" }}
                      onClick={handleDisablePin}
                    >
                      {t.removePin}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: "auto", padding: "6px 12px", fontSize: "12px", borderRadius: "8px" }}
                    onClick={() => setShowPinSetupModal(true)}
                  >
                    {t.setupPin}
                  </button>
                )}
              </div>
            </div>

            {/* Show/Hide Numeric PIN Pad */}
            {pinEnabled && (
              <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "12px" }}>
                <div className="settings-info">
                  <span className="settings-title">{language === "es" ? "Teclado PIN Numérico Visual" : "Visual PIN Keypad"}</span>
                  <span className="settings-desc">
                    {language === "es" 
                      ? "Muestra u oculta el teclado numérico en la pantalla de desbloqueo." 
                      : "Show or hide the visual numeric keypad on the unlock screen."}
                  </span>
                </div>
                <div
                  onClick={() => {
                    const nextState = !showVisualPinPad;
                    setShowVisualPinPad(nextState);
                    localStorage.setItem("umbrakey_show_visual_pin_pad", String(nextState));
                    showToast(nextState 
                      ? (language === "es" ? "Teclado numérico visual activado" : "Visual keypad enabled")
                      : (language === "es" ? "Teclado numérico visual desactivado" : "Visual keypad disabled")
                    );
                    if (!isExtension) {
                      syncAppearanceToBackend({ showVisualPinPad: nextState });
                    }
                  }}
                  style={{
                    width: "38px",
                    height: "22px",
                    borderRadius: "12px",
                    background: showVisualPinPad ? "#6366f1" : "#27272a",
                    border: showVisualPinPad ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                    position: "relative",
                    cursor: "pointer",
                    transition: "all 0.25s ease",
                    flexShrink: 0
                  }}
                >
                  <div style={{
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    background: "#ffffff",
                    position: "absolute",
                    top: "2px",
                    left: showVisualPinPad ? "19px" : "3px",
                    transition: "all 0.25s ease",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.4)"
                  }} />
                </div>
              </div>
            )}

            {/* Show/Hide Password Toggle Eye Button */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "12px" }}>
              <div className="settings-info">
                <span className="settings-title" style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                  <span style={{ width: "16px", height: "16px", display: "inline-flex", color: "var(--accent-indigo)" }}><IconEye /></span>
                  {t.toggleEyeSettingTitle || "Mostrar botón para ver contraseña (Ojo)"}
                </span>
                <span className="settings-desc">{t.toggleEyeSettingDesc || "Muestra u oculta el icono del ojo en los campos de contraseña y PIN para revelar el texto oculto."}</span>
              </div>
              <div
                onClick={() => {
                  const nextState = !showPasswordToggleEye;
                  setShowPasswordToggleEye(nextState);
                  localStorage.setItem("umbrakey_show_password_toggle_eye", String(nextState));
                  showToast(nextState 
                    ? (language === "es" ? "Botón de ver contraseña activado" : "Password reveal button enabled")
                    : (language === "es" ? "Botón de ver contraseña desactivado" : "Password reveal button disabled")
                  );
                }}
                style={{
                  width: "38px",
                  height: "22px",
                  borderRadius: "12px",
                  background: showPasswordToggleEye ? "#6366f1" : "#27272a",
                  border: showPasswordToggleEye ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                  position: "relative",
                  cursor: "pointer",
                  transition: "all 0.25s ease",
                  flexShrink: 0
                }}
              >
                <div style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  position: "absolute",
                  top: "2px",
                  left: showPasswordToggleEye ? "19px" : "3px",
                  transition: "all 0.25s ease",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.4)"
                }} />
              </div>
            </div>

            {/* Change Master Password */}
            <div style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "12px" }}>
              <h5 style={{ fontSize: "13px", fontWeight: "600", marginBottom: "12px", color: "var(--text-primary)" }}>{t.changeMasterPass}</h5>
              <form onSubmit={handleChangeMasterPass} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <div className="form-group" style={{ marginBottom: "0px" }}>
                  <label>{t.oldPass}</label>
                  <input
                    type="password"
                    className="input-field"
                    placeholder="..."
                    value={oldPasswordChange}
                    onChange={(e) => setOldPasswordChange(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group" style={{ marginBottom: "0px" }}>
                  <label>{t.newPass}</label>
                  <input
                    type="password"
                    className="input-field"
                    placeholder="..."
                    value={newPasswordChange}
                    onChange={(e) => setNewPasswordChange(e.target.value)}
                    required
                  />
                </div>
                <div className="form-group" style={{ marginBottom: "0px" }}>
                  <label>{t.confirmNewPass}</label>
                  <input
                    type="password"
                    className="input-field"
                    placeholder="..."
                    value={confirmNewPasswordChange}
                    onChange={(e) => setConfirmNewPasswordChange(e.target.value)}
                    required
                  />
                </div>
                <button type="submit" className="btn btn-primary" style={{ alignSelf: "flex-end", width: "auto", marginTop: "8px" }}>
                  {t.updatePassBtn}
                </button>
              </form>
            </div>

            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.screenCaptureProtectionTitle || "Protección Anti-Captura de Pantalla & Grabación"}</span>
                <span className="settings-desc">{t.screenCaptureProtectionDesc || "Oculta y vuelve negra la ventana ante capturas de pantalla o transmisiones."}</span>
              </div>
              <div
                onClick={() => setScreenCaptureProtection(!screenCaptureProtection)}
                style={{
                  width: "38px",
                  height: "22px",
                  borderRadius: "12px",
                  background: screenCaptureProtection ? "#6366f1" : "#27272a",
                  border: screenCaptureProtection ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                  position: "relative",
                  cursor: "pointer",
                  transition: "all 0.25s ease",
                  flexShrink: 0
                }}
              >
                <div style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  position: "absolute",
                  top: "2px",
                  left: screenCaptureProtection ? "19px" : "3px",
                  transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                  boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                }} />
              </div>
            </div>

            {/* Lock on Close or Minimize */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.lockOnCloseTitle || "Bloquear al Cerrar o Minimizar"}</span>
                <span className="settings-desc">{t.lockOnCloseDesc || "Bloquea automáticamente la bóveda y limpia el portapapeles al cerrar o minimizar la aplicación."}</span>
              </div>
              <div
                onClick={() => {
                  const nextState = !lockOnClose;
                  setLockOnClose(nextState);
                  localStorage.setItem("umbrakey_lock_on_close", String(nextState));
                  showToast(nextState ? "Bloqueo al cerrar/minimizar activado" : "Bloqueo al cerrar/minimizar desactivado");
                }}
                style={{
                  width: "38px",
                  height: "22px",
                  borderRadius: "12px",
                  background: lockOnClose ? "#6366f1" : "#27272a",
                  border: lockOnClose ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                  position: "relative",
                  cursor: "pointer",
                  transition: "all 0.25s ease",
                  flexShrink: 0
                }}
              >
                <div style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  position: "absolute",
                  top: "2px",
                  left: lockOnClose ? "19px" : "3px",
                  transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                  boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                }} />
              </div>
            </div>

            {/* Lock on ESC Key */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.lockOnEscTitle || "Bloquear con la tecla Escape (Esc)"}</span>
                <span className="settings-desc">{t.lockOnEscDesc || "Bloquea instantáneamente la aplicación al presionar la tecla Esc cuando la bóveda está desbloqueada."}</span>
              </div>
              <div
                onClick={() => {
                  const nextState = !lockOnEsc;
                  setLockOnEsc(nextState);
                  localStorage.setItem("umbrakey_lock_on_esc", String(nextState));
                  showToast(nextState 
                    ? (language === "es" ? "Bloqueo con Esc activado" : "Lock on Esc enabled")
                    : (language === "es" ? "Bloqueo con Esc desactivado" : "Lock on Esc disabled")
                  );
                }}
                style={{
                  width: "38px",
                  height: "22px",
                  borderRadius: "12px",
                  background: lockOnEsc ? "#6366f1" : "#27272a",
                  border: lockOnEsc ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                  position: "relative",
                  cursor: "pointer",
                  transition: "all 0.25s ease",
                  flexShrink: 0
                }}
              >
                <div style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "50%",
                  background: "#ffffff",
                  position: "absolute",
                  top: "2px",
                  left: lockOnEsc ? "19px" : "3px",
                  transition: "all 0.25s ease",
                  boxShadow: "0 1px 3px rgba(0,0,0,0.4)"
                }} />
              </div>
            </div>

            {/* Duress Mode / Decoy Vault Settings */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px", flexDirection: "column", alignItems: "stretch" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <div className="settings-info">
                  <span className="settings-title">{t.duressTitle || "Modo Coacción / Bóveda Señuelo (Doble Fondo)"}</span>
                  <span className="settings-desc">{t.duressDesc}</span>
                </div>
                <div
                  onClick={() => {
                    const nextState = !duressEnabled;
                    setDuressEnabled(nextState);
                    localStorage.setItem("umbrakey_duress_enabled", String(nextState));
                    showToast(nextState ? (t.duressEnabledToast || "¡Modo Coacción activado!") : (t.duressDisabledToast || "Modo Coacción desactivado"));
                  }}
                  style={{
                    width: "38px",
                    height: "22px",
                    borderRadius: "12px",
                    background: duressEnabled ? "#ef4444" : "#27272a",
                    border: duressEnabled ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                    position: "relative",
                    cursor: "pointer",
                    transition: "all 0.25s ease",
                    flexShrink: 0
                  }}
                >
                  <div style={{
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    background: "#ffffff",
                    position: "absolute",
                    top: "2px",
                    left: duressEnabled ? "19px" : "3px",
                    transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                    boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                  }} />
                </div>
              </div>

              {duressEnabled && (
                <div style={{ background: "rgba(239, 68, 68, 0.06)", border: "1px solid rgba(239, 68, 68, 0.25)", borderRadius: "10px", padding: "14px", marginTop: "6px", display: "flex", flexDirection: "column", gap: "12px" }}>
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent-red)", marginBottom: "6px", display: "block" }}>
                      {t.duressPasswordPrompt || "Establecer Contraseña de Coacción"}
                    </label>
                    <div style={{ position: "relative" }}>
                      <input
                        type={showDuressPassInSettings ? "text" : "password"}
                        className="input-field"
                        placeholder="Escribe la contraseña alternativa para la bóveda falsa..."
                        value={duressPassword}
                        onChange={(e) => {
                          setDuressPassword(e.target.value);
                          localStorage.setItem("umbrakey_duress_pass", e.target.value);
                        }}
                        style={{ fontSize: "12px", padding: "8px 36px 8px 12px" }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setShowDuressPassInSettings(!showDuressPassInSettings)}
                        style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-secondary)", width: "24px", height: "24px" }}
                        title={showDuressPassInSettings ? "Ocultar" : "Mostrar"}
                      >
                        {showDuressPassInSettings ? <IconEyeOff /> : <IconEye />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent-red)", marginBottom: "6px", display: "block" }}>
                      {t.duressPinPrompt || "Establecer PIN de Coacción (4 - 6 dígitos)"}
                    </label>
                    <div style={{ position: "relative" }}>
                      <input
                        type={showDuressPinInSettings ? "text" : "password"}
                        maxLength={6}
                        className="input-field"
                        placeholder="Ej. 123456"
                        value={duressPin}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "");
                          setDuressPin(val);
                          localStorage.setItem("umbrakey_duress_pin", val);
                        }}
                        style={{ fontSize: "12px", padding: "8px 36px 8px 12px", letterSpacing: showDuressPinInSettings ? "2px" : "4px" }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setShowDuressPinInSettings(!showDuressPinInSettings)}
                        style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-secondary)", width: "24px", height: "24px" }}
                        title={showDuressPinInSettings ? "Ocultar" : "Mostrar"}
                      >
                        {showDuressPinInSettings ? <IconEyeOff /> : <IconEye />}
                      </button>
                    </div>
                  </div>

                  <div style={{ fontSize: "10px", color: "var(--text-secondary)", marginTop: "2px", display: "flex", alignItems: "center", gap: "4px" }}>
                    <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}><IconInfo /></span> Al ingresar esta contraseña o PIN alternativo al desbloquear, se cargará automáticamente la Bóveda Señuelo con 28 elementos de prueba.
                  </div>
                </div>
              )}
            </div>

            {/* Destruction PIN Settings */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px", flexDirection: "column", alignItems: "stretch" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <div className="settings-info">
                  <span className="settings-title">{language === "es" ? "PIN de Autodestrucción" : "Self-Destruction PIN"}</span>
                  <span className="settings-desc">{language === "es" ? "Si ingresas este PIN al desbloquear, se borrarán permanentemente todos los datos de la bóveda." : "Entering this PIN on unlock will permanently wipe all vault data."}</span>
                </div>
                <div
                  onClick={() => {
                    const nextState = !destructEnabled;
                    setDestructEnabled(nextState);
                    localStorage.setItem("umbrakey_destruct_enabled", String(nextState));
                    showToast(nextState 
                      ? (language === "es" ? "¡PIN de Autodestrucción activado!" : "Self-Destruction PIN enabled!") 
                      : (language === "es" ? "PIN de Autodestrucción desactivado" : "Self-Destruction PIN disabled")
                    );
                  }}
                  style={{
                    width: "38px",
                    height: "22px",
                    borderRadius: "12px",
                    background: destructEnabled ? "#ef4444" : "#27272a",
                    border: destructEnabled ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                    position: "relative",
                    cursor: "pointer",
                    transition: "all 0.25s ease",
                    flexShrink: 0
                  }}
                >
                  <div style={{
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    background: "#ffffff",
                    position: "absolute",
                    top: "2px",
                    left: destructEnabled ? "19px" : "3px",
                    transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                    boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                  }} />
                </div>
              </div>

              {destructEnabled && (
                <div style={{ background: "rgba(239, 68, 68, 0.06)", border: "1px solid rgba(239, 68, 68, 0.25)", borderRadius: "10px", padding: "14px", marginTop: "6px", display: "flex", flexDirection: "column", gap: "12px" }}>
                  <div>
                    <label style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent-red)", marginBottom: "6px", display: "block" }}>
                      {language === "es" ? "Establecer PIN de Autodestrucción (4 - 6 dígitos)" : "Set Self-Destruction PIN (4 - 6 digits)"}
                    </label>
                    <div style={{ position: "relative" }}>
                      <input
                        type={showDestructPinInSettings ? "text" : "password"}
                        maxLength={6}
                        className="input-field"
                        placeholder="Ej. 999999"
                        value={destructPin}
                        onChange={(e) => {
                          const val = e.target.value.replace(/\D/g, "");
                          setDestructPin(val);
                          localStorage.setItem("umbrakey_destruct_pin", val);
                        }}
                        style={{ fontSize: "12px", padding: "8px 36px 8px 12px", letterSpacing: showDestructPinInSettings ? "2px" : "4px" }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() => setShowDestructPinInSettings(!showDestructPinInSettings)}
                        style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-secondary)", width: "24px", height: "24px" }}
                        title={showDestructPinInSettings ? "Ocultar" : "Mostrar"}
                      >
                        {showDestructPinInSettings ? <IconEyeOff /> : <IconEye />}
                      </button>
                    </div>
                  </div>

                  <div style={{ fontSize: "10px", color: "var(--text-secondary)", marginTop: "2px", display: "flex", alignItems: "center", gap: "4px" }}>
                    <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}><IconInfo /></span> 
                    {language === "es" 
                      ? "ADVERTENCIA: Si ingresas este PIN en la pantalla de bloqueo, se eliminará toda la base de datos de contraseñas de forma irrecuperable." 
                      : "WARNING: Entering this PIN at the lock screen will permanently delete the password database. This cannot be undone."
                    }
                  </div>
                </div>
              )}
            </div>

            {/* Emergency Printable Kit Section */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.emergencyKitBtn || "Generar Kit de Emergencia Físico (PDF / Imprimir)"}</span>
                <span className="settings-desc">Genera una hoja confidencial imprimible con tus claves de recuperación para guardar en una caja fuerte.</span>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowEmergencyKitModal(true)}
                style={{ width: "auto", fontSize: "11px", padding: "8px 14px", borderRadius: "8px" }}
              >
                <IconDownload /> Imprimir Kit
              </button>
            </div>

            {/* SaaS Analytics Trigger */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.saasAnalyticsTitle || "Analizador de Suscripciones & Gastos SaaS"}</span>
                <span className="settings-desc">Calcula el gasto mensual y anual proyectado en plataformas digitales asociadas a tus credenciales.</span>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setShowSaaSAnalyticsModal(true)}
                style={{ width: "auto", fontSize: "11px", padding: "8px 14px", borderRadius: "8px" }}
              >
                <IconCard /> Ver Análisis
              </button>
            </div>

            {/* Browser Extension Integration */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px", flexDirection: "column", alignItems: "stretch" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "10px" }}>
                <div className="settings-info">
                  <span className="settings-title">Integración de Navegador (Chrome / Firefox / Zen)</span>
                  <span className="settings-desc">Permite a la extensión de navegador auto-rellenar contraseñas de forma segura desde esta aplicación.</span>
                </div>
              </div>
              <div style={{ background: "rgba(99, 102, 241, 0.05)", border: "1px solid rgba(99, 102, 241, 0.2)", borderRadius: "10px", padding: "14px", display: "flex", flexDirection: "column", gap: "10px" }}>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <div style={{ position: "relative", flex: 1 }}>
                    <input
                      type={showExtensionTokenInSettings ? "text" : "password"}
                      className="input-field"
                      value={extensionToken}
                      readOnly
                      style={{ fontSize: "12px", padding: "8px 36px 8px 12px", fontFamily: "monospace" }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setShowExtensionTokenInSettings(!showExtensionTokenInSettings)}
                      style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-secondary)", width: "24px", height: "24px", cursor: "pointer" }}
                      title={showExtensionTokenInSettings ? "Ocultar Token" : "Mostrar Token"}
                    >
                      {showExtensionTokenInSettings ? <IconEyeOff /> : <IconEye />}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      navigator.clipboard.writeText(extensionToken);
                      showToast("¡Token de integración copiado!");
                    }}
                    style={{ width: "auto", fontSize: "11px", padding: "8px 14px", borderRadius: "8px" }}
                  >
                    Copiar Token
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: "auto", fontSize: "11px", padding: "8px 14px", borderRadius: "8px", background: "transparent", border: "1px solid var(--border-color)", color: "var(--text-secondary)" }}
                    onClick={() => {
                      const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
                      const newTok = Array.from({ length: 32 }, () => chars.charAt(Math.floor(Math.random() * chars.length))).join("");
                      setExtensionToken(newTok);
                      localStorage.setItem("umbrakey_extension_token", newTok);
                      showToast("Token regenerado. Actualiza tu extensión.");
                    }}
                  >
                    Regenerar
                  </button>
                </div>
                <div style={{ fontSize: "10px", color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: "4px" }}>
                  <span style={{ width: "12px", height: "12px", display: "inline-flex", alignItems: "center" }}><IconInfo /></span> Instala la extensión en tu navegador, pega este token de vinculación y disfruta del rellenado automático instantáneo.
                </div>
              </div>
            </div>
          </div>
          )}

          {/* 3. Appearance & Style */}
          {settingsSubTab === "appearance" && (
            <div className="settings-section">
            <div className="settings-section-header" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
              <div style={{ color: "var(--accent-indigo)" }}><IconPalette /></div>
              <h4 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>{t.appearanceSection}</h4>
            </div>

            {/* Font Selector */}
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-title">{t.fontTitle}</span>
                <span className="settings-desc">{t.fontDesc}</span>
              </div>
              <CustomSelect
                width="220px"
                value={activeFont}
                style={{ fontFamily: `'${activeFont}', sans-serif` }}
                onChange={(font) => {
                  setActiveFont(font);
                  localStorage.setItem("umbrakey_active_font", font);
                  showToast(`${t.fontTitle}: ${font}`);
                  syncAppearanceToBackend({ activeFont: font });
                }}
                options={FONT_OPTIONS.map(f => ({
                  value: f.name,
                  label: f.name,
                  style: { fontFamily: `'${f.name}', sans-serif` }
                }))}
              />
            </div>

            {/* UI Density Selector */}
            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">
                  {language === "es" ? "Densidad de Interfaz" : language === "en" ? "UI Density" : "界面密度"}
                </span>
                <span className="settings-desc">
                  {language === "es" ? "Ajusta el espaciado global y padding de la interfaz." : "Adjust global spacing and padding."}
                </span>
              </div>
              <CustomSelect
                width="220px"
                value={uiDensity}
                onChange={(val) => {
                  setUiDensity(val as any);
                  localStorage.setItem("umbrakey_ui_density", val);
                  showToast(language === "es" ? `Densidad: ${val}` : `Density: ${val}`);
                }}
                options={[
                  { value: "compact", label: language === "es" ? "Compacto" : "Compact" },
                  { value: "normal", label: language === "es" ? "Normal" : "Normal" },
                  { value: "spacious", label: language === "es" ? "Espacioso" : "Spacious" }
                ]}
              />
            </div>

            {/* Transparent Panels Setting */}
            {!isExtension && (
              <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px", marginTop: "16px" }}>
                <div className="settings-info">
                  <span className="settings-title">
                    {language === "es" ? "Paneles Transparentes" : language === "en" ? "Transparent Panels" : language === "ja" ? "透明なパネル" : "透明面板"}
                  </span>
                  <span className="settings-desc">
                    {language === "es" 
                      ? "Elimina el fondo opaco de los paneles central y de detalles para ver claramente el fondo activo." 
                      : language === "en"
                      ? "Remove opaque background from center and detail panels to clearly see the active background."
                      : "使中间和细节面板背景透明，以便清晰查看背景效果。"}
                  </span>
                </div>
                <div
                  onClick={() => {
                    const nextState = !transparentPanels;
                    setTransparentPanels(nextState);
                    localStorage.setItem("umbrakey_transparent_panels", String(nextState));
                    showToast(nextState 
                      ? (language === "es" ? "Paneles transparentes activados" : "Transparent panels enabled") 
                      : (language === "es" ? "Paneles transparentes desactivados" : "Transparent panels disabled"));
                  }}
                  style={{
                    width: "38px",
                    height: "22px",
                    borderRadius: "12px",
                    background: transparentPanels ? "#6366f1" : "#27272a",
                    border: transparentPanels ? "1px solid rgba(255, 255, 255, 0.4)" : "1px solid #4b5563",
                    position: "relative",
                    cursor: "pointer",
                    transition: "all 0.25s ease",
                    flexShrink: 0
                  }}
                >
                  <div style={{
                    width: "16px",
                    height: "16px",
                    borderRadius: "50%",
                    background: "#ffffff",
                    position: "absolute",
                    top: "2px",
                    left: transparentPanels ? "19px" : "3px",
                    transition: "all 0.2s cubic-bezier(0.4, 0, 0.2, 1)",
                    boxShadow: "0 2px 4px rgba(0,0,0,0.4)"
                  }} />
                </div>
              </div>
            )}

            {/* Glassmorphism Intensity Slider */}
            {!isExtension && (
              <div 
                className="settings-row" 
                style={{ 
                  borderTop: "1px solid var(--border-color)", 
                  paddingTop: "16px", 
                  marginTop: "16px", 
                  flexDirection: "column", 
                  alignItems: "stretch",
                  opacity: hasActiveBg && !transparentPanels ? 1 : 0.55,
                  pointerEvents: hasActiveBg && !transparentPanels ? "auto" : "none",
                  transition: "opacity 0.2s ease"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                  <div className="settings-info">
                    <span className="settings-title">
                      {language === "es" ? "Efecto Cristal (Glassmorphism)" : "Glassmorphism Effect"}
                    </span>
                    <span className="settings-desc" style={{ color: hasActiveBg ? "var(--text-secondary)" : "var(--accent-red, #ef4444)" }}>
                      {hasActiveBg 
                        ? (transparentPanels ? (language === "es" ? "Desactivado por paneles transparentes." : "Disabled while transparent panels is active.") : (language === "es" ? "Intensidad del desenfoque y opacidad de los paneles." : "Panel blur and opacity strength."))
                        : (language === "es" ? "Requiere tener un fondo activado." : "Requires an active background.")
                      }
                    </span>
                  </div>
                  <span className="gen-val-badge">{glassIntensity}%</span>
                </div>
                <input 
                  type="range" 
                  min="0" 
                  max="100" 
                  value={glassIntensity} 
                  disabled={!hasActiveBg || transparentPanels}
                  onChange={(e) => {
                    const val = parseInt(e.target.value);
                    setGlassIntensity(val);
                    localStorage.setItem("umbrakey_glass_intensity", val.toString());
                    syncAppearanceToBackend({ glassIntensity: val });
                  }} 
                  className="gen-slider" 
                />
              </div>
            )}





            {/* Tag Colors Settings */}
            <div style={{ marginTop: "24px", borderTop: "1px solid var(--border-color)", paddingTop: "16px" }}>
              <h5 style={{ fontSize: "13px", fontWeight: "600", marginBottom: "12px", color: "var(--text-primary)" }}>
                {language === "es" ? "Color de Etiquetas" : "Tag Colors"}
              </h5>
              <p className="settings-desc" style={{ marginBottom: "12px" }}>
                {language === "es" ? "Configura un color personalizado para cada etiqueta." : "Set custom colors for each tag."}
              </p>
              {Array.from(new Set(items.flatMap(it => it.tags || []))).length === 0 ? (
                <div style={{ fontSize: "12px", color: "var(--text-muted)", fontStyle: "italic" }}>
                  {language === "es" ? "No tienes etiquetas creadas todavía. Crea etiquetas en tus contraseñas para verlas aquí." : "No tags created yet."}
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "8px" }}>
                  {Array.from(new Set(items.flatMap(it => it.tags || []))).map(tag => (
                    <div key={tag} style={{ display: "flex", alignItems: "center", gap: "8px", background: "rgba(255,255,255,0.02)", padding: "6px 10px", borderRadius: "8px", border: "1px solid var(--border-color)" }}>
                      <span style={{ fontSize: "12px", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>#{tag}</span>
                      <input 
                        type="color" 
                        value={tagColors[tag] || "#a1a1aa"} 
                        onChange={(e) => {
                          const updated = { ...tagColors, [tag]: e.target.value };
                          setTagColors(updated);
                          localStorage.setItem("umbrakey_tag_colors", JSON.stringify(updated));
                        }}
                        style={{ width: "24px", height: "24px", padding: 0, border: "none", background: "transparent", cursor: "pointer", borderRadius: "4px" }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Background Wallpaper Settings */}
            {!isExtension && (
              <div style={{ marginTop: "24px", borderTop: "1px solid var(--border-color)", paddingTop: "16px" }}>
                <h5 style={{ fontSize: "13px", fontWeight: "600", marginBottom: "12px", color: "var(--text-primary)" }}>{t.bgWallpaperTitle}</h5>

                <div style={{ marginBottom: "20px" }}>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)", display: "block", marginBottom: "10px" }}>
                    {language === "es" ? "Galería de Fondos de Pantalla (Selección por Mosaico):" : "Wallpaper Gallery (Mosaic Selection):"}
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: "10px", marginBottom: "16px" }}>
                    {[
                      {
                        id: "none",
                        name: language === "es" ? "Sin Fondo" : "Disabled",
                        desc: language === "es" ? "Solo Color Tema" : "Theme Color Only",
                        bgStyle: "var(--bg-tertiary)"
                      },
                      {
                        id: "image",
                        name: language === "es" ? "Media Custom" : "Custom Media",
                        desc: bgImage ? (language === "es" ? "Media lista" : "Media ready") : (language === "es" ? "+ Foto/GIF/Video" : "+ Photo/GIF/Video"),
                        isCustomImage: true
                      },
                      {
                        id: "bg_ballon",
                        name: "Ballon Sky",
                        desc: "Sky Balloon",
                        src: "./bg/Ballon.jpg",
                        previewGradient: "linear-gradient(135deg, #0284c7 0%, #0369a1 60%, #09090b 100%)"
                      },
                      {
                        id: "bg_metro",
                        name: "Metro Train",
                        desc: "Pixel GIF",
                        src: "./bg/Metro.gif",
                        previewGradient: "linear-gradient(135deg, #475569 0%, #1e293b 60%, #09090b 100%)"
                      },
                      {
                        id: "bg_jap",
                        name: "Japanese Street",
                        desc: "Pixel GIF",
                        src: "./bg/jap.gif",
                        previewGradient: "linear-gradient(135deg, #be123c 0%, #881337 60%, #09090b 100%)"
                      },
                      {
                        id: "bg_cmd",
                        name: "Command Matrix",
                        desc: "Cyber GIF",
                        src: "./bg/cmd.gif",
                        previewGradient: "linear-gradient(135deg, #15803d 0%, #14532d 60%, #09090b 100%)"
                      },
                      {
                        id: "bg_touchsomegrass",
                        name: "Touch Some Grass",
                        desc: "Live Video MP4",
                        src: "./bg/touchsomegrass.mp4",
                        isVideo: true,
                        previewGradient: "radial-gradient(circle at center, #16a34a 0%, #064e3b 70%, #09090b 100%)"
                      },
                      {
                        id: "ferrofluid",
                        name: "Ferrofluid",
                        desc: "Liquid Metal",
                        previewGradient: "radial-gradient(circle at center, #ffffff 0%, #3f3f46 60%, #09090b 100%)"
                      },
                      {
                        id: "liquidchrome",
                        name: "Liquid Chrome",
                        desc: "Metallic Shader",
                        previewGradient: "linear-gradient(135deg, #27272a 0%, #71717a 50%, #09090b 100%)"
                      },
                      {
                        id: "dither",
                        name: "Dither Waves",
                        desc: "Retro Matrix",
                        previewGradient: "radial-gradient(circle at center, #eab308 0%, #422006 70%, #09090b 100%)"
                      },
                      {
                        id: "galaxy",
                        name: "Galaxy Stars",
                        desc: "Cosmic Space",
                        previewGradient: "radial-gradient(circle at 30% 30%, #6366f1 0%, #1e1b4b 60%, #09090b 100%)"
                      },
                      {
                        id: "iridescence",
                        name: "Iridescence",
                        desc: "Color Mesh",
                        previewGradient: "linear-gradient(45deg, #ff007f, #00f0ff, #7000ff)"
                      },
                      {
                        id: "terminal",
                        name: "Faulty Terminal",
                        desc: "Matrix Glitch",
                        previewGradient: "linear-gradient(180deg, #09090b 0%, #15803d 50%, #09090b 100%)"
                      }
                    ].map((item: any) => {
                      const isSelected = bgType === item.id;
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            const type = item.id as any;
                            setBgType(type);
                            localStorage.setItem("umbrakey_bg_type", type);
                            syncAppearanceToBackend({ bgType: type });
                            showToast(language === "es" ? `Fondo: ${item.name}` : `Background: ${item.name}`);
                          }}
                          style={{
                            position: "relative",
                            display: "flex",
                            flexDirection: "column",
                            borderRadius: "10px",
                            overflow: "hidden",
                            border: isSelected ? "2px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                            boxShadow: "none",
                            cursor: "pointer",
                            transition: "all 0.2s ease",
                            background: "rgba(255,255,255,0.02)"
                          }}
                        >
                          {/* 100% Static Instant Wallpaper Preview Box */}
                          <div
                            style={{
                              width: "100%",
                              height: "65px",
                              background: item.previewGradient || item.bgStyle || "var(--bg-tertiary)",
                              position: "relative",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              overflow: "hidden",
                              pointerEvents: "none"
                            }}
                          >
                            {item.isCustomImage ? (
                              bgImage ? (
                                (bgImage.startsWith("data:video/") || bgImage.endsWith(".mp4") || bgImage.endsWith(".webm") || bgImage.endsWith(".mov") || bgImage.endsWith(".avi") || bgImage.endsWith(".mkv")) ? (
                                  <video src={`${bgImage}#t=0.1`} preload="metadata" muted playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                                ) : (
                                  <StaticMediaPreview src={bgImage} />
                                )
                              ) : (
                                <div style={{ fontSize: "11px", color: "var(--text-muted)", fontWeight: 500 }}>
                                  {language === "es" ? "+ Subir Media" : "+ Upload Media"}
                                </div>
                              )
                            ) : item.src ? (
                              item.isVideo ? (
                                <video src={`${item.src}#t=0.1`} preload="metadata" muted playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                              ) : (
                                <StaticMediaPreview src={item.src} alt={item.name} />
                              )
                            ) : item.id === "none" ? (
                              <div style={{ fontSize: "11px", color: "var(--text-muted)", fontWeight: 500 }}>
                                {language === "es" ? "Sin Fondo" : "Disabled"}
                              </div>
                            ) : item.id === "ferrofluid" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <Ferrofluid colors={ferrofluidColors} speed={0} scale={1} turbulence={1} opacity={1} mouseInteraction={false} />
                              </DeferredShaderPreview>
                            ) : item.id === "liquidchrome" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <LiquidChrome baseColor={liquidChromeColor} speed={0} amplitude={0.6} interactive={false} />
                              </DeferredShaderPreview>
                            ) : item.id === "dither" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <Dither waveColor={ditherColor} disableAnimation={true} waveSpeed={0} enableMouseInteraction={false} />
                              </DeferredShaderPreview>
                            ) : item.id === "galaxy" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <Galaxy mouseInteraction={false} mouseRepulsion={false} density={1.5} glowIntensity={0.5} saturation={0.8} hueShift={240} disableAnimation={true} speed={0} />
                              </DeferredShaderPreview>
                            ) : item.id === "iridescence" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <Iridescence color={iridescenceColor} speed={0} mouseReact={false} />
                              </DeferredShaderPreview>
                            ) : item.id === "terminal" ? (
                              <DeferredShaderPreview fallbackStyle={item.previewGradient}>
                                <FaultyTerminal scale={1.5} timeScale={0} pause={true} tint={terminalTint} mouseReact={false} />
                              </DeferredShaderPreview>
                            ) : null}

                            {isSelected && (
                              <span
                                style={{
                                  position: "absolute",
                                  top: "6px",
                                  right: "6px",
                                  background: "var(--accent-indigo)",
                                  color: "#fff",
                                  width: "18px",
                                  height: "18px",
                                  borderRadius: "50%",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  fontSize: "11px",
                                  fontWeight: "bold",
                                  boxShadow: "0 2px 4px rgba(0,0,0,0.5)",
                                  zIndex: 2
                                }}
                              >
                                ✓
                              </span>
                            )}
                          </div>

                          {/* Card Label */}
                          <div style={{ padding: "6px 8px", background: "rgba(0,0,0,0.2)" }}>
                            <div style={{ fontSize: "11px", fontWeight: 600, color: isSelected ? "var(--accent-indigo)" : "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {item.name}
                            </div>
                            <div style={{ fontSize: "9.5px", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {item.desc}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {bgType === "liquidchrome" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                      {language === "es" ? "Color Metálico de Liquid Chrome:" : "Liquid Chrome Metallic Color:"}
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {[
                        { name: "Deep Obsidian", rgb: [0.1, 0.1, 0.1], hex: "#1a1a1a" },
                        { name: "Silver Chrome", rgb: [0.5, 0.5, 0.6], hex: "#808099" },
                        { name: "Cyber Emerald", rgb: [0.1, 0.5, 0.3], hex: "#1a804d" },
                        { name: "Neon Amethyst", rgb: [0.4, 0.1, 0.6], hex: "#661a99" },
                        { name: "Solar Gold", rgb: [0.6, 0.4, 0.1], hex: "#99661a" }
                      ].map((preset) => {
                        const isSel = JSON.stringify(liquidChromeColor) === JSON.stringify(preset.rgb);
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => {
                              const col = preset.rgb as [number, number, number];
                              setLiquidChromeColor(col);
                              localStorage.setItem("umbrakey_liquidchrome_color", JSON.stringify(col));
                              syncAppearanceToBackend({ liquidChromeColor: col });
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: 500,
                              background: isSel ? "var(--bg-tertiary)" : "transparent",
                              border: isSel ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                              color: isSel ? "var(--accent-indigo)" : "var(--text-secondary)",
                              cursor: "pointer"
                            }}
                          >
                            <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: preset.hex }} />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {bgType === "dither" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                      {language === "es" ? "Paleta de Color Dither Waves:" : "Dither Waves Color Palette:"}
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {[
                        { name: "Slate Silver", rgb: [0.5, 0.5, 0.5], hex: "#808080" },
                        { name: "Amber Gold", rgb: [0.9, 0.7, 0.2], hex: "#e6b333" },
                        { name: "Matrix Emerald", rgb: [0.2, 0.9, 0.4], hex: "#33e666" },
                        { name: "Cyber Cyan", rgb: [0.2, 0.8, 1.0], hex: "#33ccff" },
                        { name: "Neon Violet", rgb: [0.8, 0.2, 1.0], hex: "#cc33ff" },
                        { name: "Crimson Red", rgb: [0.9, 0.2, 0.3], hex: "#e6334d" }
                      ].map((preset) => {
                        const isSel = JSON.stringify(ditherColor) === JSON.stringify(preset.rgb);
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => {
                              const col = preset.rgb as [number, number, number];
                              setDitherColor(col);
                              localStorage.setItem("umbrakey_dither_color", JSON.stringify(col));
                              syncAppearanceToBackend({ ditherColor: col });
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: 500,
                              background: isSel ? "var(--bg-tertiary)" : "transparent",
                              border: isSel ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                              color: isSel ? "var(--accent-indigo)" : "var(--text-secondary)",
                              cursor: "pointer"
                            }}
                          >
                            <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: preset.hex }} />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {bgType === "ferrofluid" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                      {language === "es" ? "Paleta de Color Ferrofluid:" : "Ferrofluid Color Palette:"}
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {[
                        { name: "Monochrome White", colors: ["#ffffff", "#ffffff", "#ffffff"], hex: "#ffffff" },
                        { name: "Cyber Indigo", colors: ["#4F46E5", "#06B6D4", "#E0F2FE"], hex: "#4F46E5" },
                        { name: "Emerald Glow", colors: ["#00cc80", "#059669", "#a7f3d0"], hex: "#00cc80" },
                        { name: "Sunset Neon", colors: ["#ff3366", "#f43f5e", "#fecdd3"], hex: "#ff3366" },
                        { name: "Royal Gold", colors: ["#f59e0b", "#d97706", "#fef3c7"], hex: "#f59e0b" }
                      ].map((preset) => {
                        const isSel = JSON.stringify(ferrofluidColors) === JSON.stringify(preset.colors);
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => {
                              setFerrofluidColors(preset.colors);
                              localStorage.setItem("umbrakey_ferrofluid_colors", JSON.stringify(preset.colors));
                              syncAppearanceToBackend({ ferrofluidColors: preset.colors });
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: 500,
                              background: isSel ? "var(--bg-tertiary)" : "transparent",
                              border: isSel ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                              color: isSel ? "var(--accent-indigo)" : "var(--text-secondary)",
                              cursor: "pointer"
                            }}
                          >
                            <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: preset.hex }} />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {bgType === "iridescence" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                      {language === "es" ? "Tinta del Iridescence Mesh:" : "Iridescence Mesh Tint:"}
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {[
                        { name: "Opal White", rgb: [1, 1, 1], hex: "#ffffff" },
                        { name: "Liquid Silk", rgb: [0.3, 0.2, 0.5], hex: "#4d3380" },
                        { name: "Emerald Pearl", rgb: [0.1, 0.8, 0.4], hex: "#1acc66" },
                        { name: "Cyber Neon", rgb: [0.9, 0.1, 0.6], hex: "#e61a99" },
                        { name: "Golden Sunset", rgb: [1.0, 0.6, 0.1], hex: "#ff991a" }
                      ].map((preset) => {
                        const isSel = JSON.stringify(iridescenceColor) === JSON.stringify(preset.rgb);
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => {
                              const col = preset.rgb as [number, number, number];
                              setIridescenceColor(col);
                              localStorage.setItem("umbrakey_iridescence_color", JSON.stringify(col));
                              syncAppearanceToBackend({ iridescenceColor: col });
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: 500,
                              background: isSel ? "var(--bg-tertiary)" : "transparent",
                              border: isSel ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                              color: isSel ? "var(--accent-indigo)" : "var(--text-secondary)",
                              cursor: "pointer"
                            }}
                          >
                            <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: preset.hex }} />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {bgType === "terminal" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                      {language === "es" ? "Tinta del Terminal Glitch:" : "Terminal Glitch Tint:"}
                    </label>
                    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                      {[
                        { name: "Monochrome White", hex: "#ffffff" },
                        { name: "Matrix Green", hex: "#00ff66" },
                        { name: "Cyan Glitch", hex: "#00e5ff" },
                        { name: "Retro Amber", hex: "#ffb000" },
                        { name: "Violet Cyber", hex: "#bd00ff" }
                      ].map((preset) => {
                        const isSel = terminalTint === preset.hex;
                        return (
                          <button
                            key={preset.name}
                            type="button"
                            onClick={() => {
                              setTerminalTint(preset.hex);
                              localStorage.setItem("umbrakey_terminal_tint", preset.hex);
                              syncAppearanceToBackend({ terminalTint: preset.hex });
                            }}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "6px",
                              padding: "6px 12px",
                              borderRadius: "6px",
                              fontSize: "11px",
                              fontWeight: 500,
                              background: isSel ? "var(--bg-tertiary)" : "transparent",
                              border: isSel ? "1px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                              color: isSel ? "var(--accent-indigo)" : "var(--text-secondary)",
                              cursor: "pointer"
                            }}
                          >
                            <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: preset.hex }} />
                            {preset.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {bgType === "image" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid var(--border-color)", marginBottom: "16px" }}>
                    <div className="settings-info">
                      <span className="settings-title" style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>
                        {language === "es" ? "Fondo Multimedia Personalizado (Imagen, GIF o Video)" : "Custom Media Wallpaper (Image, GIF, or Video)"}
                      </span>
                      <span className="settings-desc" style={{ fontSize: "11px", color: "var(--text-muted)", display: "block" }}>
                        {language === "es" ? "Sube cualquier foto (PNG, JPG, WebP), animación GIF o video en bucle (MP4, WebM, MOV, AVI, MKV)." : "Upload any photo (PNG, JPG, WebP), animated GIF, or video (MP4, WebM, MOV, AVI, MKV)."}
                      </span>
                    </div>

                    {bgImage ? (
                      <div style={{ display: "flex", gap: "14px", alignItems: "center", background: "rgba(0,0,0,0.3)", padding: "10px", borderRadius: "8px", border: "1px solid var(--border-color)" }}>
                        <div style={{ width: "100px", height: "60px", borderRadius: "6px", overflow: "hidden", border: "1px solid var(--border-color)", flexShrink: 0 }}>
                          {(bgImage.startsWith("data:video/") || bgImage.endsWith(".mp4") || bgImage.endsWith(".webm") || bgImage.endsWith(".mov") || bgImage.endsWith(".avi") || bgImage.endsWith(".mkv")) ? (
                            <video src={`${bgImage}#t=0.1`} preload="metadata" muted playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                          ) : (
                            <StaticMediaPreview src={bgImage} alt="Custom Background Preview" />
                          )}
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
                          <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--accent-indigo)" }}>
                            {language === "es" ? "Archivo multimedia cargado con éxito" : "Media file uploaded successfully"}
                          </span>
                          <div style={{ display: "flex", gap: "8px" }}>
                            <label className="file-input-label" style={{ fontSize: "11px", padding: "6px 12px", borderRadius: "6px", cursor: "pointer" }}>
                              {language === "es" ? "Cambiar Archivo" : "Change File"}
                              <input 
                                type="file" 
                                accept="image/*,video/*,.gif,.mp4,.webm,.ogg,.mov,.avi,.mkv" 
                                style={{ display: "none" }} 
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (!file) return;
                                  const reader = new FileReader();
                                  reader.onload = (event) => {
                                    const base64 = event.target?.result as string;
                                    if (base64) {
                                      setBgImage(base64);
                                      setBgType("image");
                                      try {
                                        localStorage.setItem("umbrakey_bg_image", base64);
                                        localStorage.setItem("umbrakey_bg_type", "image");
                                      } catch (err) {
                                        console.warn("Storage quota limit reached:", err);
                                      }
                                      showToast(language === "es" ? "¡Fondo multimedia actualizado!" : "Media background updated!");
                                      syncAppearanceToBackend({ bgImage: base64, bgType: "image" });
                                    }
                                  };
                                  reader.readAsDataURL(file);
                                }}
                              />
                            </label>
                            <button 
                              type="button" 
                              className="btn" 
                              onClick={() => {
                                setBgImage(null);
                                localStorage.removeItem("umbrakey_bg_image");
                                showToast(language === "es" ? "Fondo multimedia eliminado" : "Media background removed");
                                syncAppearanceToBackend({ bgImage: null });
                              }}
                              style={{ background: "transparent", border: "1px solid var(--accent-red)", color: "var(--accent-red)", width: "auto", fontSize: "11px", padding: "6px 12px" }}
                            >
                              {t.removeBtn}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", border: "2px dashed var(--border-color)", borderRadius: "8px", background: "rgba(255,255,255,0.01)" }}>
                        <label className="file-input-label" style={{ fontSize: "12px", padding: "8px 16px", cursor: "pointer" }}>
                          {language === "es" ? "📁 Seleccionar Imagen, GIF o Video" : "📁 Select Image, GIF, or Video"}
                          <input 
                            type="file" 
                            accept="image/*,video/*,.gif,.mp4,.webm,.ogg,.mov,.avi,.mkv" 
                            style={{ display: "none" }} 
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (!file) return;
                              const reader = new FileReader();
                              reader.onload = (event) => {
                                const base64 = event.target?.result as string;
                                if (base64) {
                                  setBgImage(base64);
                                  setBgType("image");
                                  try {
                                    localStorage.setItem("umbrakey_bg_image", base64);
                                    localStorage.setItem("umbrakey_bg_type", "image");
                                  } catch (err) {
                                    console.warn("Storage quota limit reached:", err);
                                  }
                                  showToast(language === "es" ? "¡Fondo multimedia cargado!" : "Media background uploaded!");
                                  syncAppearanceToBackend({ bgImage: base64, bgType: "image" });
                                }
                              };
                              reader.readAsDataURL(file);
                            }}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {bgType !== "none" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "12px", background: "rgba(255,255,255,0.01)", padding: "12px 16px", borderRadius: "8px", border: "1px solid var(--border-color)" }}>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                        <span>{t.opacityLabel}</span>
                        <span className="gen-val-badge">{bgOpacity}%</span>
                      </label>
                      <input 
                        type="range" 
                        min="5" 
                        max="100" 
                        value={bgOpacity} 
                        onChange={(e) => {
                          const val = parseInt(e.target.value);
                          setBgOpacity(val);
                          localStorage.setItem("umbrakey_bg_opacity", val.toString());
                          syncAppearanceToBackend({ bgOpacity: val });
                        }} 
                        className="gen-slider" 
                      />
                    </div>
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label style={{ display: "flex", justifyContent: "space-between", marginBottom: "4px" }}>
                        <span>{t.blurLabel}</span>
                        <span className="gen-val-badge">{bgBlur}px</span>
                      </label>
                      <input 
                        type="range" 
                        min="0" 
                        max="40" 
                        value={bgBlur} 
                        onChange={(e) => {
                          const val = parseInt(e.target.value);
                          setBgBlur(val);
                          localStorage.setItem("umbrakey_bg_blur", val.toString());
                          syncAppearanceToBackend({ bgBlur: val });
                        }} 
                        className="gen-slider" 
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

          </div>
          )}

          {/* 4. Data & Backups */}
          {settingsSubTab === "data" && (
            <div className="settings-section">
            <div className="settings-section-header" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
              <div style={{ color: "var(--accent-indigo)" }}><IconDownload /></div>
              <h4 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>{t.dataSection}</h4>
            </div>
            
            <div className="settings-row">
              <div className="settings-info">
                <span className="settings-title">{t.exportTitle}</span>
                <span className="settings-desc">{t.supportedFormatsDesc || "Exporta en 1PUX, 1PIF, ZIP, CSV, JSON, TXT, XML o PGP"}</span>
              </div>
              <button 
                type="button"
                className="btn btn-secondary" 
                style={{ width: "auto", minWidth: "110px", padding: "8px 16px", fontSize: "13px", fontWeight: 500, borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", cursor: "pointer" }} 
                onClick={handleExportBackup}
              >
                <IconDownload /> {t.exportBtn}
              </button>
            </div>

            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title">{t.importTitle}</span>
                <span className="settings-desc">{t.supportedFormatsDesc || "Soporta 1PUX, 1PIF, ZIP, CSV, JSON, TXT, XML y PGP (.asc)"}</span>
              </div>
              <label 
                className="btn btn-secondary" 
                style={{ width: "auto", minWidth: "110px", padding: "8px 16px", fontSize: "13px", fontWeight: 500, borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", cursor: "pointer", margin: 0 }}
              >
                <IconUpload /> {t.importBtn}
                <input
                  type="file"
                  accept=".json,.csv,.txt,.xml,.1pux,.1pif,.zip,.pgp,.asc,.enc"
                  style={{ display: "none" }}
                  onChange={handleImportBackup}
                />
              </label>
            </div>

            <div className="settings-row" style={{ borderTop: "1px solid var(--border-color)", paddingTop: "16px" }}>
              <div className="settings-info">
                <span className="settings-title" style={{ color: "var(--accent-red)" }}>{t.factoryResetTitle}</span>
                <span className="settings-desc">{t.factoryResetDesc}</span>
              </div>
              <button 
                type="button"
                className="btn btn-danger" 
                style={{ width: "auto", minWidth: "110px", padding: "8px 16px", fontSize: "13px", fontWeight: 500, borderRadius: "8px", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "8px", cursor: "pointer" }} 
                onClick={handleFactoryReset}
              >
                <IconTrash /> {t.factoryResetBtn}
              </button>
            </div>
          </div>
        )}

        {/* 5. Email Alias Integrations */}
        {settingsSubTab === "integrations" && (
          <div className="settings-section">
            <div className="settings-section-header" style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
              <div style={{ color: "var(--accent-indigo)" }}><IconMail /></div>
              <h4 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>
                {language === "es" ? "Alias de Correo Desechables" : "Disposable Email Aliases"}
              </h4>
            </div>
            <p style={{ fontSize: "12px", color: "var(--text-secondary)", marginBottom: "20px", marginTop: "4px" }}>
              {language === "es" 
                ? "Configura un proveedor de enmascaramiento de correo electrónico para generar direcciones desechables únicas al registrarte en sitios web."
                : "Configure an email masking provider to generate unique disposable email addresses when registering on websites."}
            </p>

            {/* Helpful Guide Card */}
            <div style={{
              background: "rgba(99, 102, 241, 0.06)",
              border: "1px solid rgba(99, 102, 241, 0.2)",
              borderRadius: "12px",
              padding: "14px 16px",
              marginBottom: "20px"
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: "8px", color: "var(--accent-indigo)", fontWeight: 600, fontSize: "13px", marginBottom: "6px" }}>
                <span style={{ width: "16px", height: "16px", display: "inline-flex", alignItems: "center" }}><IconLightbulb /></span>
                <span>{language === "es" ? "¿Cómo funcionan los alias de correo?" : "How do email aliases work?"}</span>
              </div>
              <p style={{ fontSize: "12px", color: "var(--text-secondary)", lineHeight: "1.5", margin: 0 }}>
                {language === "es"
                  ? "Un alias es un correo desechable (ej. netflix.8a2b@addy.io) que redirige el correo a tu casilla real. Protege tu privacidad y te permite bloquear el spam deshabilitando el alias en 1 clic."
                  : "An alias is a disposable email (e.g. netflix.8a2b@addy.io) that forwards messages to your real inbox, protecting your privacy and letting you block spam in 1 click."}
              </p>
            </div>

            <div className="form-group" style={{ marginBottom: "16px" }}>
              <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)", display: "block", marginBottom: "6px" }}>
                {language === "es" ? "Proveedor Activo" : "Active Provider"}
              </label>
              <CustomSelect
                width="100%"
                value={aliasProvider}
                onChange={(val) => {
                  const prov = val as "addy" | "simplelogin" | "none";
                  setAliasProvider(prov);
                  if (prov === "addy") setAliasHost("https://app.addy.io");
                  else if (prov === "simplelogin") setAliasHost("https://app.simplelogin.io");
                  else setAliasHost("");
                }}
                options={[
                  { value: "none", label: language === "es" ? "Desactivado" : "Disabled" },
                  { value: "addy", label: "Addy.io (AnonAddy)" },
                  { value: "simplelogin", label: "SimpleLogin (Proton)" }
                ]}
              />
            </div>

            {aliasProvider !== "none" && (
              <>
                {/* Step-by-Step Instructions & Direct Links */}
                <div style={{
                  background: "var(--bg-secondary)",
                  border: "1px solid var(--border-color)",
                  borderRadius: "10px",
                  padding: "12px 14px",
                  marginBottom: "16px",
                  fontSize: "12px",
                  color: "var(--text-secondary)"
                }}>
                  <div style={{ fontWeight: 600, color: "var(--text-primary)", marginBottom: "6px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <span>{language === "es" ? "Obtener clave API / Token:" : "Get your API Key / Token:"}</span>
                    <a
                      href={aliasProvider === "addy" ? "https://addy.io" : "https://simplelogin.io"}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: "var(--accent-indigo)", textDecoration: "underline", fontWeight: 500 }}
                    >
                      {aliasProvider === "addy" ? (language === "es" ? "Crear cuenta en Addy.io ↗" : "Create Addy.io Account ↗") : (language === "es" ? "Crear cuenta en SimpleLogin ↗" : "Create SimpleLogin Account ↗")}
                    </a>
                  </div>
                  <ol style={{ paddingLeft: "18px", margin: 0, lineHeight: "1.6" }}>
                    {aliasProvider === "addy" ? (
                      language === "es" ? (
                        <>
                          <li>Inicia sesión en <a href="https://app.addy.io" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-indigo)" }}>app.addy.io</a>.</li>
                          <li>Ve al menú <strong>Settings</strong> $\rightarrow$ pestaña <strong>API</strong>.</li>
                          <li>Haz clic en <strong>Create Token</strong>, ponle un nombre (ej. <em>Umbra Pass</em>) y copia el código generado.</li>
                        </>
                      ) : (
                        <>
                          <li>Log in at <a href="https://app.addy.io" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-indigo)" }}>app.addy.io</a>.</li>
                          <li>Go to <strong>Settings</strong> $\rightarrow$ <strong>API</strong> tab.</li>
                          <li>Click <strong>Create Token</strong>, name it (e.g. <em>Umbra Pass</em>) and copy the generated token.</li>
                        </>
                      )
                    ) : (
                      language === "es" ? (
                        <>
                          <li>Inicia sesión en <a href="https://app.simplelogin.io" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-indigo)" }}>app.simplelogin.io</a>.</li>
                          <li>Ve a <strong>Settings</strong> $\rightarrow$ sección <strong>API Keys</strong>.</li>
                          <li>Haz clic en <strong>New API Key</strong>, ponle nombre (ej. <em>Umbra Pass</em>) y copia la clave.</li>
                        </>
                      ) : (
                        <>
                          <li>Log in at <a href="https://app.simplelogin.io" target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent-indigo)" }}>app.simplelogin.io</a>.</li>
                          <li>Go to <strong>Settings</strong> $\rightarrow$ <strong>API Keys</strong> section.</li>
                          <li>Click <strong>New API Key</strong>, name it (e.g. <em>Umbra Pass</em>) and copy the key.</li>
                        </>
                      )
                    )}
                  </ol>
                </div>

                <div className="form-group" style={{ marginBottom: "16px" }}>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)", display: "block", marginBottom: "6px" }}>
                    {language === "es" ? "Token de API / API Key" : "API Token / API Key"}
                  </label>
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <input 
                      type={showAliasTokenInSettings ? "text" : "password"} 
                      className="input-field" 
                      placeholder={aliasProvider === "addy" ? "addy_..." : "sl_..."}
                      value={dec(aliasToken)}
                      onChange={(e) => setAliasToken(e.target.value)}
                      style={{ width: "100%", padding: "10px", paddingRight: "40px", borderRadius: "8px", background: "var(--bg-secondary)", border: "1px solid var(--border-color)", color: "var(--text-primary)" }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setShowAliasTokenInSettings(!showAliasTokenInSettings)}
                      title={showAliasTokenInSettings ? (language === "es" ? "Ocultar Token" : "Hide Token") : (language === "es" ? "Mostrar Token" : "Show Token")}
                      style={{ position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: "var(--text-secondary)", width: "24px", height: "24px", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}
                    >
                      {showAliasTokenInSettings ? <IconEyeOff /> : <IconEye />}
                    </button>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: "20px" }}>
                  <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)", display: "block", marginBottom: "6px" }}>
                    {language === "es" ? "Servidor API (Host)" : "API Host Server"}
                  </label>
                  <input 
                    type="text" 
                    className="input-field" 
                    placeholder={aliasProvider === "addy" ? "https://app.addy.io" : "https://app.simplelogin.co"}
                    value={aliasHost}
                    onChange={(e) => setAliasHost(e.target.value)}
                    style={{ width: "100%", padding: "10px", borderRadius: "8px", background: "var(--bg-secondary)", border: "1px solid var(--border-color)", color: "var(--text-primary)" }}
                  />
                  <small style={{ fontSize: "11px", color: "var(--text-muted)", display: "block", marginTop: "4px" }}>
                    {language === "es" 
                      ? "Dirección del servidor por defecto. Modifícalo solo si estás alojando una instancia privada (self-hosted) de Addy.io o SimpleLogin."
                      : "Default server host. Only modify this if using a self-hosted instance of Addy.io or SimpleLogin."}
                  </small>
                </div>
              </>
            )}

            <button 
              type="button" 
              className="btn btn-primary"
              onClick={handleSaveAliasConfig}
              style={{ width: "100%", padding: "10px 16px", borderRadius: "8px", fontWeight: 600, cursor: "pointer" }}
            >
              {language === "es" ? "Guardar Configuración" : "Save Settings"}
            </button>
          </div>
        )}
        </div>
        </div>
      )}

      {/* Create / Edit Vault Modal (Proton Pass style) */}
      {showVaultModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)",
            borderRadius: "16px", padding: "24px", width: "380px", boxShadow: "0 12px 32px rgba(0,0,0,0.6)"
          }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "18px", fontFamily: "var(--font-display)" }}>
              {editingVault ? t.editVault : t.newVault}
            </h3>

            <div className="form-group" style={{ marginBottom: "16px" }}>
              <label>{t.vaultName}</label>
              <input
                type="text"
                className="input-field"
                placeholder="Ej. Personal, Trabajo, Finanzas..."
                value={vaultNameInput}
                onChange={(e) => setVaultNameInput(e.target.value)}
                autoFocus
              />
            </div>

            <div className="form-group" style={{ marginBottom: "16px" }}>
              <label>{t.vaultIcon}</label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "10px", marginTop: "8px" }}>
                {VAULT_ICONS.map(item => {
                  const isSelected = (vaultIconInput || "user") === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => setVaultIconInput(item.id)}
                      title={item.label}
                      style={{
                        height: "44px",
                        borderRadius: "10px",
                        background: isSelected ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.02)",
                        border: isSelected ? `1.5px solid ${vaultColorInput || "var(--border-focus)"}` : "1px solid var(--border-color)",
                        color: isSelected ? (vaultColorInput || "var(--text-primary)") : "var(--text-muted)",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        transition: "all 0.15s ease",
                        boxShadow: isSelected ? `0 0 10px ${vaultColorInput || "rgba(255, 255, 255, 0.05)"}` : "none"
                      }}
                    >
                      <div style={{ width: "20px", height: "20px", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        {item.icon}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: "20px" }}>
              <label>{t.vaultColor || "Color de Identificación"}</label>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginTop: "8px", flexWrap: "wrap" }}>
                {/* Default / No color option */}
                <div
                  onClick={() => setVaultColorInput("")}
                  title="Sin color (Por defecto)"
                  style={{
                    width: "28px",
                    height: "28px",
                    borderRadius: "50%",
                    background: "var(--bg-tertiary)",
                    border: (!vaultColorInput) ? "2px solid #ffffff" : "1px dashed var(--border-color)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--text-secondary)",
                    fontSize: "12px",
                    fontWeight: 700,
                    boxShadow: (!vaultColorInput) ? "0 0 10px rgba(255, 255, 255, 0.2)" : "none",
                    transform: (!vaultColorInput) ? "scale(1.15)" : "scale(1)",
                    transition: "all 0.15s ease"
                  }}
                >
                  ✕
                </div>

                {VAULT_PRESET_COLORS.map(color => {
                  const isSelected = vaultColorInput && vaultColorInput.toLowerCase() === color.toLowerCase();
                  return (
                    <div
                      key={color}
                      onClick={() => setVaultColorInput(color)}
                      style={{
                        width: "28px",
                        height: "28px",
                        borderRadius: "50%",
                        background: color,
                        cursor: "pointer",
                        border: isSelected ? "2px solid #ffffff" : "2px solid transparent",
                        boxShadow: isSelected ? `0 0 10px ${color}` : "none",
                        transform: isSelected ? "scale(1.15)" : "scale(1)",
                        transition: "all 0.15s ease"
                      }}
                    />
                  );
                })}
                <input
                  type="color"
                  value={vaultColorInput || "#8b5cf6"}
                  onChange={(e) => setVaultColorInput(e.target.value)}
                  style={{
                    width: "30px",
                    height: "30px",
                    borderRadius: "50%",
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    padding: 0
                  }}
                  title="Color personalizado"
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowVaultModal(false)}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px" }}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleSaveVault}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px" }}
              >
                {t.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PIN Setup / Change Modal */}
      {showPinSetupModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.75)", backdropFilter: "blur(8px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)",
            borderRadius: "16px", padding: "24px", width: "380px", boxShadow: "0 12px 32px rgba(0,0,0,0.6)"
          }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "18px", fontFamily: "var(--font-display)" }}>
              {pinEnabled ? t.changePin : t.setupPin}
            </h3>

            <form onSubmit={handleSavePinSetup}>
              <div className="form-group" style={{ marginBottom: "12px" }}>
                <label>{t.oldPass}</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Para confirmar tu identidad..."
                  value={pinSetupMasterInput}
                  onChange={(e) => setPinSetupMasterInput(e.target.value)}
                  autoFocus
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: "12px" }}>
                <label>Nuevo PIN (4 a 6 dígitos)</label>
                <input
                  type="password"
                  maxLength={6}
                  className="input-field"
                  style={{ textAlign: "center", fontSize: "20px", letterSpacing: "6px", fontFamily: "monospace" }}
                  placeholder="••••••"
                  value={pinSetupInput}
                  onChange={(e) => setPinSetupInput(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: "20px" }}>
                <label>Confirmar PIN</label>
                <input
                  type="password"
                  maxLength={6}
                  className="input-field"
                  style={{ textAlign: "center", fontSize: "20px", letterSpacing: "6px", fontFamily: "monospace" }}
                  placeholder="••••••"
                  value={pinSetupConfirmInput}
                  onChange={(e) => setPinSetupConfirmInput(e.target.value.replace(/\D/g, ''))}
                  required
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowPinSetupModal(false)}
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px" }}
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px" }}
                >
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* High-Security Factory Reset Verification Modal */}
      {showFactoryResetModal && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.85)", backdropFilter: "blur(12px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2500
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid rgba(239, 68, 68, 0.4)",
            borderRadius: "16px", padding: "28px", width: "440px", maxWidth: "92vw",
            boxShadow: "0 20px 50px rgba(239, 68, 68, 0.25)"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px" }}>
              <div style={{
                width: "42px", height: "42px", borderRadius: "12px",
                background: "rgba(239, 68, 68, 0.2)", color: "#ef4444",
                display: "flex", alignItems: "center", justifyContent: "center"
              }}>
                <IconTrash />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: "18px", fontFamily: "var(--font-display)", color: "#ef4444", fontWeight: 700 }}>
                  {t.confirmFactoryResetTitle}
                </h3>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)", textTransform: "uppercase", letterSpacing: "1px" }}>
                  Confirmación de Seguridad Avanzada
                </span>
              </div>
            </div>

            <div style={{
              background: "rgba(239, 68, 68, 0.08)", border: "1px solid rgba(239, 68, 68, 0.2)",
              padding: "12px 14px", borderRadius: "10px", color: "#fca5a5", fontSize: "13px",
              lineHeight: "1.5", marginBottom: "20px"
            }}>
              {t.confirmFactoryResetDesc}
            </div>

            <form onSubmit={handleConfirmFactoryResetSubmit}>
              <div className="form-group" style={{ marginBottom: "14px" }}>
                <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                  {t.enterMasterPassToConfirm}
                </label>
                <div className="input-container">
                  <input
                    type={showResetMasterPass ? "text" : "password"}
                    className="input-field"
                    placeholder="Contraseña Maestra..."
                    value={resetMasterPasswordInput}
                    onChange={(e) => setResetMasterPasswordInput(e.target.value)}
                    autoFocus
                    required
                  />
                  {showPasswordToggleEye && (
                    <button
                      type="button"
                      className="password-toggle-btn"
                      onClick={() => setShowResetMasterPass(!showResetMasterPass)}
                    >
                      {showResetMasterPass ? <IconEyeOff /> : <IconEye />}
                    </button>
                  )}
                </div>
              </div>

              <div className="form-group" style={{ marginBottom: "24px" }}>
                <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>
                  {t.typeToConfirmNotice}
                </label>
                <input
                  type="text"
                  className="input-field"
                  placeholder={t.confirmPhrase || "BORRAR MI BOVEDA"}
                  style={{ fontFamily: "monospace", fontSize: "14px", letterSpacing: "1px" }}
                  value={resetConfirmPhraseInput}
                  onChange={(e) => setResetConfirmPhraseInput(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowFactoryResetModal(false)}
                  style={{ width: "auto", fontSize: "13px", padding: "10px 18px", borderRadius: "8px" }}
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={!resetMasterPasswordInput || !resetConfirmPhraseInput}
                  style={{
                    width: "auto", fontSize: "13px", padding: "10px 18px", borderRadius: "8px",
                    display: "inline-flex", alignItems: "center", gap: "6px",
                    opacity: (!resetMasterPasswordInput || !resetConfirmPhraseInput) ? 0.5 : 1
                  }}
                >
                  <IconTrash /> {t.factoryResetBtn}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Custom Theme-Matched Confirmation Modal */}
      {confirmModal?.isOpen && (
        <div style={{
          position: "fixed", top: 0, left: 0, right: 0, bottom: 0,
          background: "rgba(0,0,0,0.75)", backdropFilter: "blur(10px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 2000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)",
            borderRadius: "16px", padding: "24px", width: "400px", maxWidth: "90vw",
            boxShadow: "0 16px 40px rgba(0,0,0,0.7)"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "12px" }}>
              <div style={{
                width: "36px", height: "36px", borderRadius: "10px",
                background: confirmModal.isDanger ? "rgba(239, 68, 68, 0.15)" : "rgba(255, 255, 255, 0.08)",
                color: confirmModal.isDanger ? "var(--accent-red)" : "var(--text-primary)",
                display: "flex", alignItems: "center", justifyContent: "center"
              }}>
                <IconTrash />
              </div>
              <h3 style={{ margin: 0, fontSize: "17px", fontFamily: "var(--font-display)", fontWeight: 600 }}>
                {confirmModal.title || (confirmModal.isDanger ? t.delete : t.confirm)}
              </h3>
            </div>

            <p style={{ color: "var(--text-secondary)", fontSize: "14px", lineHeight: "1.5", margin: "0 0 20px 0" }}>
              {confirmModal.message}
            </p>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setConfirmModal(null)}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                className={`btn ${confirmModal.isDanger ? 'btn-danger' : 'btn-primary'}`}
                onClick={confirmModal.onConfirm}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
              >
                {confirmModal.confirmText || (confirmModal.isDanger ? t.delete : t.save)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SaaS Subscriptions Breakdown Modal */}
      {showSaasModal && (
        <div style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0, 0, 0, 0.75)",
          backdropFilter: "blur(6px)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 11000
        }}>
          <div style={{
            background: "var(--bg-secondary)",
            border: "1px solid var(--border-color)",
            borderRadius: "16px",
            padding: "24px",
            width: "90%",
            maxWidth: "520px",
            maxHeight: "85vh",
            display: "flex",
            flexDirection: "column",
            boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ width: "36px", height: "36px", borderRadius: "10px", background: "rgba(16, 185, 129, 0.15)", border: "1px solid rgba(16, 185, 129, 0.3)", display: "flex", alignItems: "center", justifyContent: "center", color: "#10b981" }}>
                  <IconCard />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "17px", fontFamily: "var(--font-display)", fontWeight: 700 }}>
                    {t.saasBreakdownTitle}
                  </h3>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                    {t.saasBreakdownDesc}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setShowSaasModal(false)}
                style={{ fontSize: "16px", padding: "4px 8px" }}
              >
                ✕
              </button>
            </div>

            {/* Total Spending Banner */}
            <div style={{
              background: "rgba(16, 185, 129, 0.1)",
              border: "1px solid rgba(16, 185, 129, 0.25)",
              borderRadius: "10px",
              padding: "12px 16px",
              marginBottom: "16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between"
            }}>
              <span style={{ fontSize: "12px", color: "var(--text-secondary)", fontWeight: 600 }}>
                {t.totalSaasExpenditure}
              </span>
              <span style={{ fontSize: "18px", fontWeight: "bold", color: "#10b981" }}>
                ${totalSaasMonthlyCost.toFixed(2)} <span style={{ fontSize: "12px", fontWeight: 500 }}>/ {t.monthly.toLowerCase()}</span>
              </span>
            </div>

            {/* Subscriptions List */}
            <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: "8px", paddingRight: "4px" }}>
              {items.filter(it => !it.deleted_at && it.is_subscription).length === 0 ? (
                <div style={{ textAlign: "center", padding: "32px 16px", color: "var(--text-muted)", fontSize: "13px" }}>
                  {t.noSubscriptionsYet}
                </div>
              ) : (
                items.filter(it => !it.deleted_at && it.is_subscription).map(sub => {
                  const monthlyCost = sub.subscription_cycle === "yearly" ? (Number(sub.subscription_cost || 0) / 12) : Number(sub.subscription_cost || 0);
                  return (
                    <div
                      key={sub.id}
                      onClick={() => {
                        setSelectedVaultFilter("all");
                        setSelectedItem(deobfuscateItem(sub));
                        setShowSaasModal(false);
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "10px 14px",
                        background: "rgba(255, 255, 255, 0.03)",
                        border: "1px solid var(--border-color)",
                        borderRadius: "10px",
                        cursor: "pointer",
                        transition: "all 0.15s ease"
                      }}
                      className="subscription-item-row"
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <div style={{ width: "32px", height: "32px", borderRadius: "8px", background: "var(--bg-tertiary)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", border: "1px solid var(--border-color)", flexShrink: 0 }}>
                          {sub.custom_icon ? (
                            <img src={sub.custom_icon} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                          ) : sub.url ? (
                            <img src={`https://www.google.com/s2/favicons?domain=${getDomain(sub.url)}&sz=64`} alt="" style={{ width: "20px", height: "20px" }} />
                          ) : (
                            <IconCard />
                          )}
                        </div>
                        <div>
                          <div style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-primary)" }}>{sub.title}</div>
                          {sub.username && (
                            <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{sub.username}</div>
                          )}
                        </div>
                      </div>

                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                        <div style={{ fontSize: "14px", fontWeight: "bold", color: "#10b981" }}>
                          ${monthlyCost.toFixed(2)} <span style={{ fontSize: "10px", fontWeight: "normal", color: "var(--text-muted)" }}>/ mo</span>
                        </div>
                        {sub.subscription_cycle === "yearly" && (
                          <div style={{ fontSize: "10px", color: "var(--text-muted)" }}>
                            (${sub.subscription_cost} / yr)
                          </div>
                        )}
                        {sub.subscription_renewal_date && (
                          <div style={{ fontSize: "10px", color: "var(--text-secondary)", marginTop: "2px" }}>
                            Renueva: {sub.subscription_renewal_date}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>


          </div>
        </div>
      )}

      {/* Multi-Format Export Selection Modal */}
      {showExportModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <form
            onSubmit={executeExport}
            style={{
              background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "16px",
              padding: "24px", width: "90%", maxWidth: "540px", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <div style={{ width: "36px", height: "36px", borderRadius: "10px", background: "rgba(99, 102, 241, 0.15)", border: "1px solid rgba(99, 102, 241, 0.3)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent-indigo)" }}>
                  <IconDownload />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: "17px", fontFamily: "var(--font-display)", fontWeight: 700 }}>
                    {t.exportTitle}
                  </h3>
                  <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                    {t.supportedFormatsDesc}
                  </span>
                </div>
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowExportModal(false)} style={{ fontSize: "16px", padding: "4px 8px" }}>✕</button>
            </div>

            <div className="form-group" style={{ marginBottom: "16px" }}>
              <label style={{ fontSize: "12px", fontWeight: 600 }}>{t.exportFormatLabel}</label>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "8px", marginTop: "8px" }}>
                {[
                  { id: "json", label: "JSON", desc: "Nativo / Universal" },
                  { id: "csv", label: "CSV", desc: "Hoja de Cálculo" },
                  { id: "txt", label: "TXT", desc: "Texto Legible" },
                  { id: "xml", label: "XML", desc: "Estructura XML" },
                  { id: "1pux", label: "1PUX", desc: "1Password 8" },
                  { id: "1pif", label: "1PIF", desc: "1Password Format" },
                  { id: "zip", label: "ZIP", desc: "Paquete Multiformato" },
                  { id: "pgp", label: "PGP", desc: "Cifrado con Clave" }
                ].map(fmt => {
                  const isSelected = exportFormat === fmt.id;
                  return (
                    <div
                      key={fmt.id}
                      onClick={() => setExportFormat(fmt.id as any)}
                      style={{
                        padding: "10px 8px",
                        borderRadius: "10px",
                        background: isSelected ? "rgba(99, 102, 241, 0.12)" : "rgba(255, 255, 255, 0.02)",
                        border: isSelected ? "1.5px solid var(--accent-indigo)" : "1px solid var(--border-color)",
                        color: isSelected ? "var(--text-primary)" : "var(--text-secondary)",
                        cursor: "pointer",
                        textAlign: "center",
                        transition: "all 0.15s ease"
                      }}
                    >
                      <div style={{ fontWeight: 700, fontSize: "13px" }}>{fmt.label}</div>
                      <div style={{ fontSize: "9px", color: "var(--text-muted)", marginTop: "2px" }}>{fmt.desc}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {exportFormat === "pgp" && (
              <div className="form-group" style={{ marginBottom: "16px", animation: "fadeIn 0.2s ease" }}>
                <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--accent-indigo)" }}>{t.exportPassphrasePrompt}</label>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Introduce una contraseña de cifrado..."
                  value={exportPassphrase}
                  onChange={(e) => setExportPassphrase(e.target.value)}
                  style={{ marginTop: "4px" }}
                />
              </div>
            )}

            {/* Master Password Security Verification Input */}
            <div className="form-group" style={{ marginBottom: "16px" }}>
              <label style={{ fontSize: "12px", fontWeight: 600, color: "var(--accent-indigo)", display: "flex", alignItems: "center", gap: "6px" }}>
                <IconLock style={{ width: "14px", height: "14px" }} />
                {language === "es" ? "Verificación de Seguridad (Clave Maestra):" : "Security Verification (Master Password):"}
              </label>
              <input
                type="password"
                className="input-field"
                placeholder={language === "es" ? "Introduce tu Clave Maestra para autorizar..." : "Enter your Master Password to authorize..."}
                value={exportMasterPassword}
                onChange={(e) => setExportMasterPassword(e.target.value)}
                autoFocus
                style={{ marginTop: "4px" }}
              />
            </div>

            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end", marginTop: "8px" }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowExportModal(false)}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!exportMasterPassword.trim() || (exportFormat === "pgp" && !exportPassphrase.trim()) || isExporting}
                style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
              >
                <IconDownload /> {isExporting ? (language === "es" ? "Verificando..." : "Verifying...") : t.exportBtn}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PGP Import Decrypt Modal */}
      {importPgpModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "16px",
            padding: "24px", width: "90%", maxWidth: "420px", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" }}>
              <div style={{ color: "var(--accent-indigo)" }}><IconLock /></div>
              <h3 style={{ margin: 0, fontSize: "17px", fontFamily: "var(--font-display)", fontWeight: 700 }}>
                Archivo Cifrado PGP / AES-256
              </h3>
            </div>

            <p style={{ fontSize: "13px", color: "var(--text-secondary)", margin: "0 0 14px 0", lineHeight: "1.4" }}>
              {t.importPassphrasePrompt}
            </p>

            <form onSubmit={(e) => {
              e.preventDefault();
              const modal = importPgpModal;
              setImportPgpModal(null);
              processImportFile(modal.file, modal.passphrase);
            }}>
              <div className="form-group" style={{ marginBottom: "20px" }}>
                <input
                  type="password"
                  className="input-field"
                  placeholder="Contraseña de desencriptación..."
                  value={importPgpModal.passphrase}
                  onChange={(e) => setImportPgpModal({ ...importPgpModal, passphrase: e.target.value })}
                  autoFocus
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setImportPgpModal(null)}
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!importPgpModal.passphrase.trim()}
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
                >
                  <IconUnlock /> Desencriptar e Importar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Vault Deletion Security Password Modal */}
      {deleteVaultModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "16px",
            padding: "24px", width: "90%", maxWidth: "420px", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
              <div style={{ color: "var(--accent-red)", display: "flex", alignItems: "center" }}><IconTrash /></div>
              <h3 style={{ margin: 0, fontSize: "17px", fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--text-primary)" }}>
                {t.deleteVaultModalTitle || "¿Eliminar Bóveda?"}
              </h3>
            </div>

            <p style={{ fontSize: "13px", color: "var(--text-secondary)", margin: "0 0 14px 0", lineHeight: "1.4" }}>
              {t.confirmDeleteVault} {t.deleteVaultModalDesc}
            </p>

            <form onSubmit={confirmDeleteVaultAction}>
              <div className="form-group" style={{ marginBottom: "20px" }}>
                <input
                  type="password"
                  className="input-field"
                  placeholder={t.confirmMasterPasswordPlaceholder || "Contraseña Maestra..."}
                  value={deleteVaultModal.password}
                  onChange={(e) => setDeleteVaultModal({ ...deleteVaultModal, password: e.target.value })}
                  autoFocus
                />
              </div>

              <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setDeleteVaultModal(null)}
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  className="btn btn-danger"
                  disabled={!deleteVaultModal.password}
                  style={{ width: "auto", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
                >
                  <IconTrash /> {t.deleteVault}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Honey-Token Intrusion Alert Modal */}
      {honeytokenAlertModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.85)", backdropFilter: "blur(8px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 12000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "2px solid var(--accent-red)", borderRadius: "16px",
            padding: "28px", width: "90%", maxWidth: "480px", display: "flex", flexDirection: "column", boxShadow: "0 0 40px rgba(239, 68, 68, 0.4)"
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "14px" }}>
              <div style={{ width: "26px", height: "26px", color: "var(--accent-red)", display: "inline-flex", alignItems: "center" }}>
                <IconShieldAlert />
              </div>
              <h3 style={{ margin: 0, fontSize: "18px", fontFamily: "var(--font-display)", fontWeight: 700, color: "var(--accent-red)" }}>
                {t.honeytokenAlertTitle}
              </h3>
            </div>

            <p style={{ fontSize: "13px", color: "var(--text-primary)", margin: "0 0 8px 0", lineHeight: "1.4" }}>
              {t.honeytokenAlertDesc}
            </p>

            <div style={{ background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.3)", borderRadius: "10px", padding: "12px 16px", marginBottom: "16px" }}>
              <div style={{ fontSize: "14px", fontWeight: 700, color: "var(--accent-red)", display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ width: "16px", height: "16px", display: "inline-flex", alignItems: "center" }}><IconShieldAlert /></span> {honeytokenAlertModal.title}
              </div>
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", marginTop: "4px" }}>
                Fecha/Hora: {honeytokenAlertModal.timestamp}
              </div>
            </div>

            <p style={{ fontSize: "12px", color: "var(--text-secondary)", margin: "0 0 20px 0", lineHeight: "1.4" }}>
              {t.honeytokenAlertFooter}
            </p>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setHoneytokenAlertModal(null)}
                style={{ width: "auto", fontSize: "12px", padding: "10px 20px", background: "var(--accent-red)", border: "none" }}
              >
                Entendido y Confirmado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2FA TOTP QR Code Modal */}
      {showQrModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "16px",
            padding: "24px", width: "90%", maxWidth: "360px", display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center"
          }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "16px", fontFamily: "var(--font-display)", fontWeight: 700 }}>
              {t.qrModalTitle || "Código QR para 2FA / TOTP"}
            </h3>
            <img
              src={generateQrSvgDataUrl(`otpauth://totp/UmbraKey?secret=${showQrModal}&issuer=UmbraKey`)}
              alt="2FA QR Code"
              style={{ width: "180px", height: "180px", borderRadius: "12px", border: "4px solid #ffffff", marginBottom: "16px" }}
            />
            <div style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--text-secondary)", wordBreak: "break-all", background: "var(--bg-tertiary)", padding: "8px 12px", borderRadius: "8px", width: "100%", marginBottom: "16px" }}>
              Secret: {showQrModal}
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowQrModal(null)}
              style={{ width: "100%", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}

      {/* SaaS Cost Analytics Dashboard Modal */}
      {showSaaSAnalyticsModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <div style={{
            background: "var(--bg-secondary)", border: "1px solid var(--border-color)", borderRadius: "16px",
            padding: "24px", width: "90%", maxWidth: "480px", display: "flex", flexDirection: "column"
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "16px" }}>
              <h3 style={{ margin: 0, fontSize: "16px", fontFamily: "var(--font-display)", fontWeight: 700, display: "flex", alignItems: "center", gap: "8px" }}>
                <span style={{ color: "var(--accent-indigo)" }}><IconCard /></span> {t.saasAnalyticsTitle || "Análisis de Gastos SaaS"}
              </h3>
              <button className="icon-btn" onClick={() => setShowSaaSAnalyticsModal(false)}><IconClose /></button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "16px" }}>
              <div style={{ background: "rgba(99, 102, 241, 0.1)", border: "1px solid rgba(99, 102, 241, 0.3)", borderRadius: "12px", padding: "14px" }}>
                <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{t.saasMonthlyTotal || "Gasto Mensual"}</div>
                <div style={{ fontSize: "20px", fontWeight: 800, color: "var(--accent-indigo)", marginTop: "4px" }}>
                  ${totalSaasMonthlyCost.toFixed(2)}
                </div>
              </div>
              <div style={{ background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.3)", borderRadius: "12px", padding: "14px" }}>
                <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{t.saasYearlyTotal || "Gasto Anual Proyectado"}</div>
                <div style={{ fontSize: "20px", fontWeight: 800, color: "#10b981", marginTop: "4px" }}>
                  ${(totalSaasMonthlyCost * 12).toFixed(2)}
                </div>
              </div>
            </div>

            <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--text-primary)", marginBottom: "8px" }}>
              Suscripciones Activas ({items.filter(it => !it.deleted_at && it.is_subscription).length})
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "200px", overflowY: "auto", marginBottom: "16px" }}>
              {items.filter(it => !it.deleted_at && it.is_subscription).length === 0 ? (
                <div style={{ fontSize: "11px", color: "var(--text-muted)", fontStyle: "italic", textAlign: "center", padding: "16px" }}>
                  No tienes suscripciones registradas.
                </div>
              ) : (
                items.filter(it => !it.deleted_at && it.is_subscription).map(sub => (
                  <div key={sub.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-tertiary)", padding: "10px 14px", borderRadius: "8px", border: "1px solid var(--border-color)" }}>
                    <div>
                      <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-primary)" }}>{sub.title}</div>
                      {sub.subscription_renewal_date && (
                        <div style={{ fontSize: "10px", color: "var(--text-secondary)" }}>Renueva: {sub.subscription_renewal_date}</div>
                      )}
                    </div>
                    <div style={{ fontSize: "13px", fontWeight: 700, color: "#10b981" }}>
                      ${sub.subscription_cost || 0} / {sub.subscription_cycle === "yearly" ? "Año" : "Mes"}
                    </div>
                  </div>
                ))
              )}
            </div>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowSaaSAnalyticsModal(false)}
              style={{ width: "100%", fontSize: "12px", padding: "8px 16px", borderRadius: "8px" }}
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}

      {/* Printable Emergency Kit Modal */}
      {showEmergencyKitModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(6px)",
          display: "flex", alignItems: "center", justifyContent: "center", zIndex: 11000
        }}>
          <div className="printable-emergency-kit" style={{
            background: "var(--bg-secondary)", color: "var(--text-primary)", borderRadius: "16px",
            border: "1px solid var(--border-color)", padding: "28px", width: "90%", maxWidth: "520px", display: "flex", flexDirection: "column", gap: "16px",
            boxShadow: "0 20px 40px rgba(0,0,0,0.5)"
          }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--border-color)", paddingBottom: "12px" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: "18px", fontWeight: 800, color: "var(--accent-indigo)", fontFamily: "var(--font-display)", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ width: "18px", height: "18px", display: "inline-flex" }}><IconShield /></span> {t.emergencyKitTitle || "Umbra Key — Kit de Emergencia"}
                </h3>
                <span style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{t.emergencyKitDesc || "Documento de Recuperación Físico Confidencial"}</span>
              </div>
              <button className="icon-btn no-print" onClick={() => setShowEmergencyKitModal(false)}><IconClose /></button>
            </div>

            <div style={{ background: "var(--bg-tertiary)", border: "1px solid var(--border-color)", borderRadius: "10px", padding: "14px" }}>
              <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent-indigo)", textTransform: "uppercase", marginBottom: "6px", display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "14px", height: "14px", display: "inline-flex" }}><IconKey /></span> {t.recoveryKeyTitle || "Clave Maestra de Recuperación Secreta"}
              </div>
              <div style={{ fontFamily: "monospace", fontSize: "15px", fontWeight: 700, color: "var(--text-primary)", wordBreak: "break-all", letterSpacing: "1px" }}>
                {getOrCreateRecoveryKey()}
              </div>
            </div>

            <div style={{ background: "var(--bg-tertiary)", border: "1px solid var(--border-color)", borderRadius: "10px", padding: "14px" }}>
              <div style={{ fontSize: "11px", fontWeight: 700, color: "var(--text-secondary)", textTransform: "uppercase", marginBottom: "6px", display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "14px", height: "14px", display: "inline-flex" }}><IconEdit /></span> {t.writtenPasswordTitle || "Contraseña Maestra Escrita (Para guardar a mano)"}
              </div>
              <div style={{ borderBottom: "2px dashed var(--border-color)", height: "24px", marginTop: "4px" }}></div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "16px", background: "rgba(99, 102, 241, 0.08)", border: "1px solid rgba(99, 102, 241, 0.25)", borderRadius: "10px", padding: "14px" }}>
              <img
                src={generateQrSvgDataUrl(`UMBRAKEY-RECOVERY:${getOrCreateRecoveryKey()}`)}
                alt="QR Code"
                style={{ width: "110px", height: "110px", borderRadius: "8px", border: "4px solid #ffffff" }}
              />
              <div style={{ fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.5 }}>
                <strong style={{ color: "var(--accent-indigo)", display: "flex", alignItems: "center", gap: "4px", marginBottom: "4px" }}>
                  <span style={{ width: "14px", height: "14px", display: "inline-flex" }}><IconShieldAlert /></span> {t.physicalInstructionsTitle || "INSTRUCCIONES DE SEGURIDAD FÍSICA:"}
                </strong>
                {t.physicalInstruction1 || "1. Guarde este kit impreso en un lugar seguro (caja fuerte o archivador bajo llave)."}<br/>
                {t.physicalInstruction2 || "2. Si olvida su Contraseña Maestra, use la clave superior o escanee el QR para restablecer el acceso."}
              </div>
            </div>

            <div className="no-print" style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => window.print()}
                style={{ flex: 1, fontSize: "12px", padding: "10px", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
              >
                <IconDownload /> {t.printPdfBtn || "Imprimir Documento / PDF"}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowEmergencyKitModal(false)}
                style={{ fontSize: "12px", padding: "10px 16px" }}
              >
                {t.cancel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spotlight Quick Search Overlay Modal (Ctrl + Shift + U) */}
      {showSpotlightModal && (
        <div 
          onClick={() => setShowSpotlightModal(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0, 0, 0, 0.75)", backdropFilter: "blur(8px)",
            display: "flex", alignItems: "flex-start", justifyContent: "center", paddingTop: "120px", zIndex: 12000
          }}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--bg-secondary)", border: "1px solid var(--border-focus)",
              borderRadius: "16px", width: "90%", maxWidth: "560px", padding: "20px", display: "flex", flexDirection: "column", gap: "14px",
              boxShadow: "0 20px 50px rgba(0,0,0,0.7)"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--accent-indigo)", textTransform: "uppercase", letterSpacing: "0.5px", display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "14px", height: "14px", display: "inline-flex" }}><IconSearch /></span> {t.spotlightSearchTitle || "Búsqueda Rápida Spotlight (Ctrl + Shift + U)"}
              </span>
              <button className="icon-btn" onClick={() => setShowSpotlightModal(false)}><IconClose /></button>
            </div>

            <div className="search-wrapper" style={{ width: "100%" }}>
              <IconSearch />
              <input
                type="text"
                className="search-input"
                placeholder="Busca cualquier credencial, tarjeta o nota al instante..."
                value={spotlightQuery}
                onChange={(e) => setSpotlightQuery(e.target.value)}
                autoFocus
                style={{ fontSize: "14px", padding: "12px 14px 12px 38px" }}
              />
            </div>

            <div style={{ maxHeight: "300px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "6px" }}>
              {items
                .filter(it => !it.deleted_at && fuzzySearchMatch(spotlightQuery, [it.title, it.username || "", it.url || "", ...(it.tags || [])].join(" ")))
                .slice(0, 8)
                .map(it => (
                  <div key={it.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", background: "var(--bg-tertiary)", padding: "10px 14px", borderRadius: "10px", border: "1px solid var(--border-color)" }}>
                    <div>
                      <div style={{ fontSize: "13px", fontWeight: 600, color: "var(--text-primary)" }}>{it.title}</div>
                      <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>{it.username || it.url || it.category}</div>
                    </div>
                    <div style={{ display: "flex", gap: "6px" }}>
                      {it.username && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => copyToClipboard(it.username || "", `sp-u-${it.id}`)}
                          style={{ fontSize: "11px", padding: "4px 8px" }}
                        >
                          {copiedField === `sp-u-${it.id}` ? <IconCheck /> : <IconCopy />} usuario
                        </button>
                      )}
                      {it.password && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => copyToClipboard(it.password || "", `sp-p-${it.id}`)}
                          style={{ fontSize: "11px", padding: "4px 8px" }}
                        >
                          {copiedField === `sp-p-${it.id}` ? <IconCheck /> : <IconCopy />} contraseña
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
            
            <div style={{ fontSize: "10px", color: "var(--text-muted)", textAlign: "center", paddingTop: "4px", borderTop: "1px solid var(--border-color)" }}>
              {t.spotlightHint || "Presiona Ctrl + Shift + U en cualquier momento para abrir el buscador flotante"}
            </div>
          </div>
        </div>
      )}

      {/* Global Toast Alerts */}
      {toast && (
        <div className="toast-container">
          <div className={`toast ${toast.type}`}>
            <div className="toast-icon">
              {toast.type === "success" ? <IconCheck /> : <IconLock />}
            </div>
            {toast.message}
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

export default App;
