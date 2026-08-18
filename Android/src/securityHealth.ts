// Security Health & Vulnerability Audit Engine for Umbra Pass
export interface VaultItem {
  id: string;
  vault_id?: string;
  title: string;
  username?: string;
  password?: string;
  url?: string;
  category?: "login" | "card" | "note" | "passkey" | "api";
  is_favorite?: boolean;
  is_pinned?: boolean;
  tags?: string[];
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
  card_number?: string;
  card_expiry?: string;
  api_key_identifier?: string;
  api_secret?: string;
  api_expiration?: string;
  access_logs?: { action: string; timestamp: string }[];
  [key: string]: any;
}

export interface ReusedPasswordGroup {
  password: string;
  items: VaultItem[];
}

export interface WeakPasswordIssue {
  item: VaultItem;
  reason: string;
  score: number; // 0 - 100
}

export interface ExpiringItemIssue {
  item: VaultItem;
  type: "card" | "api";
  expiryDate: string;
  daysRemaining: number;
  isExpired: boolean;
}

export interface VaultHealthReport {
  healthScore: number; // 0 - 100
  totalAnalyzed: number;
  reusedGroups: ReusedPasswordGroup[];
  weakIssues: WeakPasswordIssue[];
  expiringIssues: ExpiringItemIssue[];
  safeCount: number;
}

// Calculate SHA-1 Hash in Hex format for k-Anonymity (HaveIBeenPwned)
export async function calculateSha1Hex(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-1", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

// Query HaveIBeenPwned API using k-Anonymity (or offline fallback)
export async function checkPwnedPassword(password: string): Promise<{ count: number; isPwned: boolean; prefix: string; fullHash: string }> {
  if (!password) return { count: 0, isPwned: false, prefix: "", fullHash: "" };
  
  const fullHash = await calculateSha1Hex(password);
  const prefix = fullHash.substring(0, 5);
  const suffix = fullHash.substring(5);
  
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true" }
    });
    if (res.ok) {
      const text = await res.text();
      const lines = text.split("\n");
      for (const line of lines) {
        const [hSuffix, countStr] = line.trim().split(":");
        if (hSuffix && hSuffix.toUpperCase() === suffix) {
          const count = parseInt(countStr, 10);
          return { count, isPwned: true, prefix, fullHash };
        }
      }
      return { count: 0, isPwned: false, prefix, fullHash };
    }
  } catch (e) {
    // Offline fallback dictionary for common top passwords
    const commonBreached: Record<string, number> = {
      "123456": 24198394,
      "password": 9654128,
      "123456789": 8412953,
      "12345678": 4120934,
      "12345": 3819201,
      "1234567": 3120945,
      "login": 2109432,
      "admin": 1940192,
      "qwerty": 1820491
    };
    if (commonBreached[password.toLowerCase()]) {
      return { count: commonBreached[password.toLowerCase()], isPwned: true, prefix, fullHash };
    }
  }
  return { count: 0, isPwned: false, prefix, fullHash };
}

// Calculate password strength entropy (0 to 100)
export function calculatePasswordEntropy(password: string): { score: number; label: string; color: string } {
  if (!password) return { score: 0, label: "Vacía", color: "#ef4444" };
  
  let score = 0;
  const len = password.length;
  
  // Length contribution
  if (len >= 8) score += 20;
  if (len >= 12) score += 20;
  if (len >= 16) score += 15;
  if (len >= 20) score += 10;
  
  // Character set diversity
  if (/[a-z]/.test(password)) score += 10;
  if (/[A-Z]/.test(password)) score += 10;
  if (/[0-9]/.test(password)) score += 10;
  if (/[^a-zA-Z0-9]/.test(password)) score += 10;

  // Penalize common patterns
  if (/^[0-9]+$/.test(password)) score = Math.min(score, 30);
  if (/^[a-zA-Z]+$/.test(password)) score = Math.min(score, 45);
  if (/(1234|qwerty|password|admin|letmein|123456)/i.test(password)) score = Math.min(score, 15);

  score = Math.min(100, Math.max(0, score));

  if (score < 40) return { score, label: "Débil", color: "#ef4444" };
  if (score < 75) return { score, label: "Moderada", color: "#f59e0b" };
  return { score, label: "Fuerte", color: "#10b981" };
}

// Comprehensive Vault Security Audit
export function auditVaultHealth(items: VaultItem[]): VaultHealthReport {
  const activeItems = items.filter(it => !it.deleted_at);
  const passwordMap = new Map<string, VaultItem[]>();
  const weakIssues: WeakPasswordIssue[] = [];
  const expiringIssues: ExpiringItemIssue[] = [];
  const today = new Date();

  activeItems.forEach(item => {
    // 1. Check Passwords & Reused Passwords
    const pwd = item.password || item.api_secret;
    if (pwd && pwd.trim().length > 0) {
      const existing = passwordMap.get(pwd) || [];
      existing.push(item);
      passwordMap.set(pwd, existing);

      const strength = calculatePasswordEntropy(pwd);
      if (strength.score < 60) {
        let reason = "Contraseña corta o predecible";
        if (pwd.length < 10) reason = "Menos de 10 caracteres";
        else if (/^[0-9]+$/.test(pwd)) reason = "Solo contiene números";
        else if (/^[a-z]+$/i.test(pwd)) reason = "Falta variedad de caracteres y símbolos";
        weakIssues.push({ item, reason, score: strength.score });
      }
    }

    // 2. Check Expiring Credit Cards
    if (item.category === "card" && item.card_expiry) {
      try {
        const parts = item.card_expiry.split("/");
        if (parts.length === 2) {
          let month = parseInt(parts[0], 10);
          let year = parseInt(parts[1], 10);
          if (year < 100) year += 2000;
          
          // Expiry date is last day of the month
          const expiryDate = new Date(year, month, 0);
          const diffTime = expiryDate.getTime() - today.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          
          if (diffDays <= 60) {
            expiringIssues.push({
              item,
              type: "card",
              expiryDate: item.card_expiry,
              daysRemaining: diffDays,
              isExpired: diffDays <= 0
            });
          }
        }
      } catch (e) {
        // ignore date parse error
      }
    }

    // 3. Check Expiring API / SSH Keys
    if (item.category === "api" && item.api_expiration) {
      try {
        const expiryDate = new Date(item.api_expiration);
        if (!isNaN(expiryDate.getTime())) {
          const diffTime = expiryDate.getTime() - today.getTime();
          const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
          
          if (diffDays <= 60) {
            expiringIssues.push({
              item,
              type: "api",
              expiryDate: item.api_expiration,
              daysRemaining: diffDays,
              isExpired: diffDays <= 0
            });
          }
        }
      } catch (e) {
        // ignore date parse error
      }
    }
  });

  // Filter reused password groups (count >= 2)
  const reusedGroups: ReusedPasswordGroup[] = [];
  passwordMap.forEach((groupItems, pwd) => {
    if (groupItems.length >= 2) {
      reusedGroups.push({ password: pwd, items: groupItems });
    }
  });

  // Calculate Health Score (0 - 100)
  let healthScore = 100;
  if (activeItems.length > 0) {
    const totalReused = reusedGroups.reduce((acc, g) => acc + g.items.length, 0);
    const reusedPenalty = (totalReused / activeItems.length) * 35;
    const weakPenalty = (weakIssues.length / activeItems.length) * 35;
    const expiredPenalty = (expiringIssues.filter(i => i.isExpired).length / activeItems.length) * 20;

    healthScore = Math.max(0, Math.round(100 - (reusedPenalty + weakPenalty + expiredPenalty)));
  }

  const safeCount = Math.max(0, activeItems.length - (weakIssues.length + reusedGroups.reduce((a, g) => a + g.items.length, 0)));

  return {
    healthScore,
    totalAnalyzed: activeItems.length,
    reusedGroups,
    weakIssues,
    expiringIssues,
    safeCount
  };
}
