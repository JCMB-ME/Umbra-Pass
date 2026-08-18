import { PasswordItem } from "./App";

// Utility: CRC32 computation for ZIP generation
function crc32(str: Uint8Array): number {
  let crc = -1;
  for (let i = 0; i < str.length; i++) {
    let c = (crc ^ str[i]) & 0xff;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ -1) >>> 0;
}

// Utility: Build a simple uncompressed Store-mode ZIP archive
function createZipArchive(files: { filename: string; content: Uint8Array }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const cdEntries: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const filenameBytes = new TextEncoder().encode(file.filename);
    const content = file.content;
    const fileCrc = crc32(content);
    const size = content.length;

    // Local Header (30 bytes + filename length + content size)
    const lh = new Uint8Array(30 + filenameBytes.length);
    const view = new DataView(lh.buffer);
    view.setUint32(0, 0x04034b50, true); // Local Header signature
    view.setUint16(4, 20, true);         // Version needed
    view.setUint16(6, 0, true);          // Flags
    view.setUint16(8, 0, true);          // Compression (0 = Store)
    view.setUint16(10, 0, true);         // Mod Time
    view.setUint16(12, 0, true);         // Mod Date
    view.setUint32(14, fileCrc, true);   // CRC32
    view.setUint32(18, size, true);      // Compressed Size
    view.setUint32(22, size, true);      // Uncompressed Size
    view.setUint16(26, filenameBytes.length, true);
    view.setUint16(28, 0, true);         // Extra field length
    lh.set(filenameBytes, 30);

    parts.push(lh);
    parts.push(content);

    // Central Directory Entry (46 bytes + filename length)
    const cd = new Uint8Array(46 + filenameBytes.length);
    const cdView = new DataView(cd.buffer);
    cdView.setUint32(0, 0x02014b50, true); // Central Directory signature
    cdView.setUint16(4, 20, true);
    cdView.setUint16(6, 20, true);
    cdView.setUint16(8, 0, true);
    cdView.setUint16(10, 0, true);
    cdView.setUint16(12, 0, true);
    cdView.setUint16(14, 0, true);
    cdView.setUint32(16, fileCrc, true);
    cdView.setUint32(20, size, true);
    cdView.setUint32(24, size, true);
    cdView.setUint16(28, filenameBytes.length, true);
    cdView.setUint16(30, 0, true);
    cdView.setUint16(32, 0, true);
    cdView.setUint16(34, 0, true);
    cdView.setUint16(36, 0, true);
    cdView.setUint32(38, 0, true);
    cdView.setUint32(42, offset, true); // Local header offset
    cd.set(filenameBytes, 46);
    cdEntries.push(cd);

    offset += lh.length + content.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const cd of cdEntries) {
    parts.push(cd);
    cdSize += cd.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, cdEntries.length, true);
  eocdView.setUint16(10, cdEntries.length, true);
  eocdView.setUint32(12, cdSize, true);
  eocdView.setUint32(16, cdOffset, true);
  eocdView.setUint16(20, 0, true);
  parts.push(eocd);

  // Combine total length
  const totalLength = parts.reduce((acc, p) => acc + p.length, 0);
  const result = new Uint8Array(totalLength);
  let pos = 0;
  for (const p of parts) {
    result.set(p, pos);
    pos += p.length;
  }
  return result;
}

// Utility: Read files from an uncompressed or standard ZIP Uint8Array
function extractZipFiles(buffer: Uint8Array): { filename: string; text: string }[] {
  const results: { filename: string; text: string }[] = [];
  let pos = 0;

  while (pos < buffer.length - 30) {
    // Check Local File Header magic 0x04034b50 (PK\x03\x04)
    if (buffer[pos] === 0x50 && buffer[pos + 1] === 0x4b && buffer[pos + 2] === 0x03 && buffer[pos + 3] === 0x04) {
      const view = new DataView(buffer.buffer, buffer.byteOffset + pos);
      const compression = view.getUint16(8, true);
      const compSize = view.getUint32(18, true);
      const uncompSize = view.getUint32(22, true);
      const filenameLen = view.getUint16(26, true);
      const extraLen = view.getUint16(28, true);

      const nameStart = pos + 30;
      const nameBytes = buffer.slice(nameStart, nameStart + filenameLen);
      const filename = new TextDecoder().decode(nameBytes);

      const contentStart = nameStart + filenameLen + extraLen;
      const contentBytes = buffer.slice(contentStart, contentStart + (compression === 0 ? uncompSize : compSize));

      // Attempt decoding text
      try {
        const text = new TextDecoder("utf-8").decode(contentBytes);
        results.push({ filename, text });
      } catch {
        // Skip binary files
      }

      pos = contentStart + (compression === 0 ? uncompSize : compSize);
    } else {
      pos++;
    }
  }

  return results;
}

// PGP / AES-256-GCM Encryption Helper
async function encryptPGP(text: string, passphrase: string): Promise<string> {
  const enc = new TextEncoder();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const key = await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );

  const encrypted = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv },
    key,
    enc.encode(text)
  );

  // Combine Salt (16) + IV (12) + Ciphertext
  const combined = new Uint8Array(16 + 12 + encrypted.byteLength);
  combined.set(salt, 0);
  combined.set(iv, 16);
  combined.set(new Uint8Array(encrypted), 28);

  const base64 = btoa(String.fromCharCode(...combined));
  
  // Format as PGP Armor Message
  return `-----BEGIN PGP MESSAGE-----
Version: UmbraKey Security Vault v0.1.0
Comment: Encrypted Vault Backup

${base64.match(/.{1,64}/g)?.join("\n") || base64}
-----END PGP MESSAGE-----`;
}

// PGP / AES-256-GCM Decryption Helper
async function decryptPGP(pgpText: string, passphrase: string): Promise<string> {
  let cleanBase64 = pgpText;
  if (pgpText.includes("-----BEGIN PGP MESSAGE-----")) {
    cleanBase64 = pgpText
      .replace(/-----BEGIN PGP MESSAGE-----[\s\S]*?\n\n/, "")
      .replace(/-----END PGP MESSAGE-----/, "")
      .replace(/\s/g, "");
  }

  const binaryString = atob(cleanBase64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }

  if (bytes.length < 28) {
    throw new Error("Payload cifrado inválido o corrupto.");
  }

  const salt = bytes.slice(0, 16);
  const iv = bytes.slice(16, 28);
  const ciphertext = bytes.slice(28);

  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const key = await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );

  const decrypted = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv },
    key,
    ciphertext
  );

  return new TextDecoder().decode(decrypted);
}

// CSV Parser helper
function parseCSV(text: string): PasswordItem[] {
  const lines = text.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length === 0) return [];

  // Helper to split CSV row respecting quotes
  const parseRow = (row: string): string[] => {
    const res: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < row.length; i++) {
      const char = row[i];
      if (char === '"' || char === "'") {
        if (inQuotes && row[i + 1] === char) {
          current += char;
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === ',' && !inQuotes) {
        res.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    res.push(current.trim());
    return res;
  };

  const headers = parseRow(lines[0]).map(h => h.toLowerCase());
  
  const titleIdx = headers.findIndex(h => h.includes("title") || h.includes("name") || h.includes("nombre") || h.includes("servicio"));
  const userIdx = headers.findIndex(h => h.includes("username") || h.includes("login_username") || h.includes("email") || h.includes("user") || h.includes("usuario"));
  const passIdx = headers.findIndex(h => h.includes("password") || h.includes("login_password") || h.includes("pass") || h.includes("contraseña") || h.includes("secret"));
  const urlIdx = headers.findIndex(h => h.includes("url") || h.includes("website") || h.includes("site") || h.includes("link"));
  const notesIdx = headers.findIndex(h => h.includes("note") || h.includes("extra") || h.includes("comentario"));
  const catIdx = headers.findIndex(h => h.includes("category") || h.includes("tipo") || h.includes("type"));

  const items: PasswordItem[] = [];
  const now = new Date().toISOString();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseRow(lines[i]);
    if (cols.length === 0) continue;

    const title = (titleIdx >= 0 && cols[titleIdx]) ? cols[titleIdx] : (cols[0] || "Imported Credential");
    const username = (userIdx >= 0 && cols[userIdx]) ? cols[userIdx] : "";
    const password = (passIdx >= 0 && cols[passIdx]) ? cols[passIdx] : "";
    const url = (urlIdx >= 0 && cols[urlIdx]) ? cols[urlIdx] : "";
    const notes = (notesIdx >= 0 && cols[notesIdx]) ? cols[notesIdx] : "";
    const category = (catIdx >= 0 && cols[catIdx]) ? cols[catIdx] : "login";

    items.push({
      id: "imp-" + Date.now() + "-" + Math.random().toString(36).substr(2, 6),
      title,
      category: ["card", "note", "passkey", "api"].includes(category.toLowerCase()) ? category.toLowerCase() : "login",
      username: username || undefined,
      password: password || undefined,
      url: url || undefined,
      notes: notes || undefined,
      created_at: now,
      updated_at: now
    });
  }

  return items;
}

// Generate CSV String from Items
function generateCSV(items: PasswordItem[]): string {
  const rows = [
    ["title", "username", "password", "url", "notes", "category", "created_at"]
  ];

  for (const item of items) {
    rows.push([
      `"${(item.title || "").replace(/"/g, '""')}"`,
      `"${(item.username || "").replace(/"/g, '""')}"`,
      `"${(item.password || "").replace(/"/g, '""')}"`,
      `"${(item.url || "").replace(/"/g, '""')}"`,
      `"${(item.notes || "").replace(/"/g, '""')}"`,
      `"${(item.category || "login")}"`,
      `"${(item.created_at || "")}"`
    ]);
  }

  return rows.map(r => r.join(",")).join("\n");
}

// TXT Formatted Generator
function generateTXT(items: PasswordItem[]): string {
  let txt = `==================================================\n`;
  txt += `UMBRA KEY VAULT BACKUP DOCUMENT\n`;
  txt += `Exported: ${new Date().toLocaleString()}\n`;
  txt += `Total Items: ${items.length}\n`;
  txt += `==================================================\n\n`;

  items.forEach((item, idx) => {
    txt += `[ITEM ${idx + 1}] ${item.title.toUpperCase()}\n`;
    txt += `Category: ${item.category}\n`;
    if (item.username) txt += `Username: ${item.username}\n`;
    if (item.password) txt += `Password: ${item.password}\n`;
    if (item.url) txt += `URL: ${item.url}\n`;
    if (item.two_factor_secret) txt += `2FA Seed: ${item.two_factor_secret}\n`;
    if (item.subscription_renewal_date) txt += `Expiration / Renewal: ${item.subscription_renewal_date}\n`;
    if (item.notes) txt += `Notes: ${item.notes}\n`;
    txt += `--------------------------------------------------\n\n`;
  });

  return txt;
}

// TXT Parser
function parseTXT(text: string): PasswordItem[] {
  const blocks = text.split(/--------------------------------------------------|\[ITEM \d+\]/i).filter(b => b.trim().length > 0);
  const items: PasswordItem[] = [];
  const now = new Date().toISOString();

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let title = "";
    let username = "";
    let password = "";
    let url = "";
    let notes = "";
    let category = "login";

    for (const line of lines) {
      if (line.toLowerCase().startsWith("title:")) title = line.substring(6).trim();
      else if (line.toLowerCase().startsWith("username:")) username = line.substring(9).trim();
      else if (line.toLowerCase().startsWith("password:")) password = line.substring(9).trim();
      else if (line.toLowerCase().startsWith("url:")) url = line.substring(4).trim();
      else if (line.toLowerCase().startsWith("notes:")) notes = line.substring(6).trim();
      else if (line.toLowerCase().startsWith("category:")) category = line.substring(9).trim();
      else if (!title && !line.includes(":")) title = line;
    }

    if (title || password || username) {
      items.push({
        id: "imp-txt-" + Date.now() + "-" + Math.random().toString(36).substr(2, 6),
        title: title || "Imported Text Entry",
        category: category.toLowerCase(),
        username: username || undefined,
        password: password || undefined,
        url: url || undefined,
        notes: notes || undefined,
        created_at: now,
        updated_at: now
      });
    }
  }

  return items;
}

// XML Generator & Parser
function generateXML(items: PasswordItem[]): string {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<umbrakey_vault total="${items.length}" exported="${new Date().toISOString()}">\n`;

  for (const item of items) {
    xml += `  <item>\n`;
    xml += `    <id>${escapeXml(item.id)}</id>\n`;
    xml += `    <title>${escapeXml(item.title)}</title>\n`;
    xml += `    <category>${escapeXml(item.category)}</category>\n`;
    if (item.username) xml += `    <username>${escapeXml(item.username)}</username>\n`;
    if (item.password) xml += `    <password>${escapeXml(item.password)}</password>\n`;
    if (item.url) xml += `    <url>${escapeXml(item.url)}</url>\n`;
    if (item.notes) xml += `    <notes>${escapeXml(item.notes)}</notes>\n`;
    xml += `  </item>\n`;
  }

  xml += `</umbrakey_vault>`;
  return xml;
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseXML(xmlText: string): PasswordItem[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "text/xml");
  const nodes = doc.querySelectorAll("item, entry, pwitem, dict");
  const items: PasswordItem[] = [];
  const now = new Date().toISOString();

  nodes.forEach(node => {
    const title = node.querySelector("title, name, label")?.textContent || "XML Entry";
    const username = node.querySelector("username, user, email, login")?.textContent || "";
    const password = node.querySelector("password, pass, secret")?.textContent || "";
    const url = node.querySelector("url, website, link")?.textContent || "";
    const notes = node.querySelector("notes, note, comment")?.textContent || "";
    const category = node.querySelector("category, type")?.textContent || "login";

    items.push({
      id: "imp-xml-" + Date.now() + "-" + Math.random().toString(36).substr(2, 6),
      title,
      category: category.toLowerCase(),
      username: username || undefined,
      password: password || undefined,
      url: url || undefined,
      notes: notes || undefined,
      created_at: now,
      updated_at: now
    });
  });

  return items;
}

// 1PUX (1Password 8 Export) Parser & Generator
function generate1PUX(items: PasswordItem[]): string {
  const pux = {
    system: "UmbraKey",
    version: 80000,
    accounts: [
      {
        name: "Umbra Key Vault Account",
        vaults: [
          {
            name: "Personal Vault",
            items: items.map(item => ({
              id: item.id,
              title: item.title,
              category: item.category === "card" ? "CREDIT_CARD" : item.category === "note" ? "SECURE_NOTE" : "LOGIN",
              fields: [
                { id: "username", label: "username", value: item.username || "" },
                { id: "password", label: "password", value: item.password || "" }
              ],
              urls: item.url ? [{ href: item.url, primary: true }] : [],
              notesPlain: item.notes || ""
            }))
          }
        ]
      }
    ]
  };
  return JSON.stringify(pux, null, 2);
}

function parse1PUX(puxText: string): PasswordItem[] {
  const data = JSON.parse(puxText);
  const items: PasswordItem[] = [];
  const now = new Date().toISOString();

  // Traverse accounts -> vaults -> items
  const accounts = data.accounts || [data];
  for (const acc of accounts) {
    const vaults = acc.vaults || [acc];
    for (const vault of vaults) {
      const itemList = vault.items || vault.entries || [];
      for (const item of itemList) {
        let username = "";
        let password = "";
        if (Array.isArray(item.fields)) {
          for (const f of item.fields) {
            if (f.id === "username" || f.label?.toLowerCase() === "username" || f.type === "U") username = f.value || "";
            if (f.id === "password" || f.label?.toLowerCase() === "password" || f.type === "P") password = f.value || "";
          }
        }
        const url = (Array.isArray(item.urls) && item.urls[0]?.href) || item.url || "";
        const notes = item.notesPlain || item.notes || "";

        items.push({
          id: item.id || ("pux-" + Date.now() + "-" + Math.random().toString(36).substr(2, 6)),
          title: item.title || "1Password Entry",
          category: item.category?.toLowerCase().includes("card") ? "card" : item.category?.toLowerCase().includes("note") ? "note" : "login",
          username: username || undefined,
          password: password || undefined,
          url: url || undefined,
          notes: notes || undefined,
          created_at: now,
          updated_at: now
        });
      }
    }
  }

  return items;
}

// 1PIF (1Password Interchange Format) Parser & Generator
function generate1PIF(items: PasswordItem[]): string {
  const lines: string[] = [];
  items.forEach(item => {
    const entry = {
      title: item.title,
      typeName: item.category === "card" ? "wallet.financial.CreditCard" : item.category === "note" ? "securenotes.SecureNote" : "webcredentials.WebCredential",
      secureContents: {
        fields: [
          { name: "username", value: item.username || "" },
          { name: "password", value: item.password || "" }
        ],
        URLs: item.url ? [{ url: item.url }] : [],
        notesPlain: item.notes || ""
      }
    };
    lines.push(JSON.stringify(entry));
  });
  return lines.join("\n***\n");
}

function parse1PIF(pifText: string): PasswordItem[] {
  const chunks = pifText.split(/[\r\n]*\*\*\*[\r\n]*/).filter(c => c.trim().length > 0);
  const items: PasswordItem[] = [];
  const now = new Date().toISOString();

  for (const chunk of chunks) {
    try {
      const entry = JSON.parse(chunk.trim());
      let username = "";
      let password = "";
      const fields = entry.secureContents?.fields || [];
      for (const f of fields) {
        if (f.name === "username" || f.designation === "username") username = f.value || "";
        if (f.name === "password" || f.designation === "password") password = f.value || "";
      }
      const url = entry.secureContents?.URLs?.[0]?.url || entry.location || "";
      const notes = entry.secureContents?.notesPlain || "";

      items.push({
        id: "pif-" + Date.now() + "-" + Math.random().toString(36).substr(2, 6),
        title: entry.title || "1PIF Entry",
        category: entry.typeName?.includes("CreditCard") ? "card" : entry.typeName?.includes("SecureNote") ? "note" : "login",
        username: username || undefined,
        password: password || undefined,
        url: url || undefined,
        notes: notes || undefined,
        created_at: now,
        updated_at: now
      });
    } catch {
      // Skip bad chunks
    }
  }

  return items;
}

// Primary Export Router
export async function exportVault(
  items: PasswordItem[],
  format: 'json' | 'csv' | 'txt' | 'xml' | '1pux' | '1pif' | 'zip' | 'pgp',
  passphrase?: string
): Promise<{ blob: Blob; filename: string }> {
  const dateStr = new Date().toISOString().split("T")[0];

  switch (format) {
    case 'json': {
      const content = JSON.stringify(items, null, 2);
      return { blob: new Blob([content], { type: "application/json" }), filename: `umbrakey_backup_${dateStr}.json` };
    }
    case 'csv': {
      const content = generateCSV(items);
      return { blob: new Blob([content], { type: "text/csv;charset=utf-8;" }), filename: `umbrakey_backup_${dateStr}.csv` };
    }
    case 'txt': {
      const content = generateTXT(items);
      return { blob: new Blob([content], { type: "text/plain" }), filename: `umbrakey_backup_${dateStr}.txt` };
    }
    case 'xml': {
      const content = generateXML(items);
      return { blob: new Blob([content], { type: "application/xml" }), filename: `umbrakey_backup_${dateStr}.xml` };
    }
    case '1pux': {
      const content = generate1PUX(items);
      return { blob: new Blob([content], { type: "application/json" }), filename: `umbrakey_backup_${dateStr}.1pux` };
    }
    case '1pif': {
      const content = generate1PIF(items);
      return { blob: new Blob([content], { type: "text/plain" }), filename: `umbrakey_backup_${dateStr}.1pif` };
    }
    case 'zip': {
      const jsonBytes = new TextEncoder().encode(JSON.stringify(items, null, 2));
      const csvBytes = new TextEncoder().encode(generateCSV(items));
      const txtBytes = new TextEncoder().encode(generateTXT(items));

      const zipBuffer = createZipArchive([
        { filename: `umbrakey_vault_${dateStr}.json`, content: jsonBytes },
        { filename: `umbrakey_vault_${dateStr}.csv`, content: csvBytes },
        { filename: `README_${dateStr}.txt`, content: txtBytes }
      ]);

      return { blob: new Blob([zipBuffer], { type: "application/zip" }), filename: `umbrakey_backup_${dateStr}.zip` };
    }
    case 'pgp': {
      if (!passphrase || passphrase.trim().length === 0) {
        throw new Error("Se requiere una contraseña para el cifrado PGP / AES-256.");
      }
      const jsonContent = JSON.stringify(items, null, 2);
      const encryptedPgp = await encryptPGP(jsonContent, passphrase);
      return { blob: new Blob([encryptedPgp], { type: "text/plain" }), filename: `umbrakey_backup_${dateStr}.asc` };
    }
    default:
      throw new Error("Formato no soportado.");
  }
}

// Primary Import Router
export async function parseImportFile(file: File, passphrase?: string): Promise<PasswordItem[]> {
  const filename = file.name.toLowerCase();
  
  // 1. Handle ZIP archive
  if (filename.endsWith(".zip") || filename.endsWith(".1pux")) {
    const arrayBuffer = await file.arrayBuffer();
    const extracted = extractZipFiles(new Uint8Array(arrayBuffer));
    if (extracted.length > 0) {
      // Find JSON or CSV inside ZIP
      const jsonFile = extracted.find(f => f.filename.endsWith(".json") || f.filename.endsWith("export.data"));
      if (jsonFile) {
        try {
          return parse1PUX(jsonFile.text);
        } catch {
          return JSON.parse(jsonFile.text);
        }
      }
      const csvFile = extracted.find(f => f.filename.endsWith(".csv"));
      if (csvFile) {
        return parseCSV(csvFile.text);
      }
    }
  }

  // 2. Read as text for other formats
  const text = await file.text();

  // Handle PGP Encrypted
  if (text.includes("-----BEGIN PGP MESSAGE-----") || filename.endsWith(".pgp") || filename.endsWith(".asc") || filename.endsWith(".enc")) {
    if (!passphrase) {
      throw new Error("PGP_PASSPHRASE_REQUIRED");
    }
    const decryptedJson = await decryptPGP(text, passphrase);
    return JSON.parse(decryptedJson);
  }

  // Handle 1PIF
  if (filename.endsWith(".1pif") || text.includes("webcredentials.WebCredential") || text.includes("secureContents")) {
    return parse1PIF(text);
  }

  // Handle 1PUX (direct JSON)
  if (filename.endsWith(".1pux") || text.includes('"system": "1Password"') || text.includes('"accounts":')) {
    return parse1PUX(text);
  }

  // Handle XML
  if (filename.endsWith(".xml") || text.trim().startsWith("<?xml") || text.includes("<umbrakey_vault>") || text.includes("<item>")) {
    return parseXML(text);
  }

  // Handle CSV
  if (filename.endsWith(".csv") || (text.includes(",") && (text.toLowerCase().includes("title") || text.toLowerCase().includes("username") || text.toLowerCase().includes("password")))) {
    return parseCSV(text);
  }

  // Handle TXT
  if (filename.endsWith(".txt") || text.includes("[ITEM 1]") || text.includes("Title:")) {
    return parseTXT(text);
  }

  // Default: Parse JSON (Umbra Key, Bitwarden, KeePass, Proton Pass JSON)
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed;
    } else if (parsed.encryptedItems || parsed.items) {
      return parsed.items || parsed.encryptedItems;
    } else {
      return [parsed];
    }
  } catch (err: any) {
    throw new Error("No se pudo interpretar el formato del archivo: " + err.message);
  }
}
