const SERVER_URL = "http://127.0.0.1:28228";
const SESSION_KEY = [0x55, 0x6d, 0x62, 0x72, 0x61, 0x50, 0x61, 0x73, 0x73, 0x53, 0x65, 0x63, 0x75, 0x72, 0x65, 0x4b, 0x65, 0x79, 0x32, 0x30, 0x32, 0x36, 0x21, 0x21];

function decryptRAM(val) {
  if (!val) return "";
  try {
    const raw = atob(val);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i) ^ SESSION_KEY[i % SESSION_KEY.length];
    }
    return new TextDecoder().decode(bytes);
  } catch (e) {
    return val;
  }
}

function dec(val) {
  if (!val) return "";
  if (typeof val === "string" && val.startsWith("RAM_ENC:")) {
    return decryptRAM(val.substring(8));
  }
  return val;
}

async function getToken() {
  const data = await chrome.storage.local.get(["umbrakey_extension_token"]);
  return data.umbrakey_extension_token || "";
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "checkStatus") {
    getToken().then(token => {
      if (!token) {
        sendResponse({ status: "no_token" });
        return;
      }
      fetch(`${SERVER_URL}/status`, {
        headers: {
          "Authorization": `Bearer ${token}`
        }
      })
      .then(res => {
        if (res.status === 200) {
          return res.json().then(data => {
            if (data.unlocked) {
              sendResponse({ status: "unlocked", pin_enabled: data.pin_enabled, pin_len: data.pin_len });
            } else {
              sendResponse({ status: "locked", pin_enabled: data.pin_enabled, pin_len: data.pin_len });
            }
          });
        } else if (res.status === 401) {
          sendResponse({ status: "no_token" });
        } else {
          sendResponse({ status: "offline" });
        }
      })
      .catch(err => {
        sendResponse({ status: "offline", error: err.message });
      });
    });
    return true; // Keep message channel open for async response
  }

  if (message.action === "unlockWithPin") {
    getToken().then(token => {
      if (!token) {
        sendResponse({ success: false, error: "no_token" });
        return;
      }
      fetch(`${SERVER_URL}/unlock-pin`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ pin: message.pin })
      })
      .then(res => {
        if (res.status === 200) {
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false });
        }
      })
      .catch(err => {
        sendResponse({ success: false, error: err.message });
      });
    });
    return true;
  }

  if (message.action === "lockExtension") {
    getToken().then(token => {
      if (!token) {
        sendResponse({ success: false, error: "no_token" });
        return;
      }
      fetch(`${SERVER_URL}/lock-extension`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`
        }
      })
      .then(res => {
        if (res.status === 200) {
          sendResponse({ success: true });
        } else {
          sendResponse({ success: false });
        }
      })
      .catch(err => {
        sendResponse({ success: false, error: err.message });
      });
    });
    return true;
  }

  if (message.action === "getCredentials") {
    getToken().then(token => {
      if (!token) {
        sendResponse({ error: "no_token" });
        return;
      }
      
      const fetchCreds = fetch(`${SERVER_URL}/credentials?domain=${encodeURIComponent(message.domain)}`, {
        headers: { "Authorization": `Bearer ${token}` }
      }).then(res => {
        if (res.status === 200) return res.json();
        else if (res.status === 423) throw new Error("locked");
        else throw new Error("unauthorized");
      });

      const fetchAppearance = fetch(`${SERVER_URL}/appearance`, {
        headers: { "Authorization": `Bearer ${token}` }
      }).then(res => {
        if (res.status === 200) return res.json();
        return {};
      }).catch(() => ({}));

      const fetchLanguage = chrome.storage.local.get("umbrakey_language")
        .then(data => data["umbrakey_language"] || "en")
        .catch(() => "en");

      const fetchAliasConfig = fetch(`${SERVER_URL}/api/invoke`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ cmd: "get_items" })
      }).then(res => {
        if (res.status === 200) return res.json();
        return { result: [] };
      }).then(data => {
        const items = data.result || [];
        const configItem = items.find(it => it.id === "email_alias_config");
        if (configItem && configItem.username !== "none" && configItem.password) {
          return {
            provider: configItem.username,
            token: configItem.password,
            host: configItem.url
          };
        }
        return null;
      }).catch(() => null);

      Promise.all([fetchCreds, fetchAppearance, fetchLanguage, fetchAliasConfig])
        .then(async ([credsData, appData, activeLang, aliasConfig]) => {
          const creds = credsData.credentials || [];
          const credentialsWithFavicons = await Promise.all(
            creds.map(async (item) => {
              const domain = extractDomain(item.url);
              const favicon = domain ? await getCachedFavicon(domain) : null;
              return { ...item, favicon };
            })
          );
          sendResponse({
            credentials: credentialsWithFavicons,
            appearance: appData || {},
            language: activeLang,
            hasAliasProvider: aliasConfig !== null
          });
        })
        .catch(err => {
          sendResponse({ error: err.message });
        });
    });
    return true;
  }

  if (message.action === "generateEmailAlias") {
    getToken().then(async token => {
      if (!token) {
        sendResponse({ success: false, error: "no_token" });
        return;
      }
      try {
        const configRes = await fetch(`${SERVER_URL}/api/invoke`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cmd: "get_items" })
        });
        if (configRes.status !== 200) throw new Error("Could not get items config");
        const configData = await configRes.json();
        const items = configData.result || [];
        const configItem = items.find(it => it.id === "email_alias_config");
        if (!configItem || configItem.username === "none" || !configItem.password) {
          throw new Error("Alias provider not configured");
        }

        const provider = configItem.username;
        const apiToken = dec(configItem.password || "").trim();
        const aliasHost = (configItem.url || "").trim();
        const domain = message.domain || "mybitlock.app";

        let generatedEmail = "";
        let aliasId = "";

        if (provider === "addy") {
          const host = aliasHost || "https://app.addy.io";
          let targetDomain = "anonaddy.me";
          let targetFormat = "random_characters";

          try {
            const domainOptsRes = await fetch(`${host}/api/v1/domain-options`, {
              headers: {
                "Authorization": `Bearer ${apiToken}`,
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

          const apiRes = await fetch(`${host}/api/v1/aliases`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${apiToken}`,
              "Content-Type": "application/json",
              "X-Requested-With": "XMLHttpRequest"
            },
            body: JSON.stringify({
              domain: targetDomain,
              format: targetFormat,
              description: `Umbra Pass: ${domain}`
            })
          });

          if (!apiRes.ok) {
            let errMsg = `Addy.io error ${apiRes.status}`;
            try {
              const errData = await apiRes.json();
              if (errData.message) errMsg = errData.message;
            } catch {}
            throw new Error(errMsg);
          }

          const apiData = await apiRes.json();
          generatedEmail = apiData.data.email;
          aliasId = apiData.data.id;
        } else if (provider === "simplelogin") {
          let host = aliasHost || "https://app.simplelogin.io";
          if (host.includes("simplelogin.co")) {
            host = host.replace("simplelogin.co", "simplelogin.io");
          }

          let apiRes = null;
          const endpoints = [
            `${host}/api/alias/random/new?hostname=${encodeURIComponent(domain)}`,
            `${host}/api/v1/alias/random/new?hostname=${encodeURIComponent(domain)}`,
            `${host}/api/v1/aliases/random/new?hostname=${encodeURIComponent(domain)}`
          ];

          let lastErr = null;
          for (const ep of endpoints) {
            try {
              const res = await fetch(ep, {
                method: "POST",
                headers: {
                  "Authentication": apiToken,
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
            } catch (e) {
              lastErr = e;
            }
          }

          if (!apiRes) {
            throw lastErr || new Error("Failed to generate SimpleLogin alias");
          }

          const apiData = await apiRes.json();
          generatedEmail = apiData.alias;
          aliasId = apiData.id ? apiData.id.toString() : "";
        }

        if (!generatedEmail) throw new Error("Failed to generate email alias");

        const pwdRes = await fetch(`${SERVER_URL}/api/invoke`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cmd: "generate_secure_password", args: { length: 16 } })
        });
        const pwdData = await pwdRes.json();
        const generatedPassword = pwdData.result || "Passwd_" + Math.random().toString(36).slice(-8);

        const newItem = {
          id: Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15),
          title: domain.charAt(0).toUpperCase() + domain.slice(1) + " (Alias)",
          category: "login",
          username: generatedEmail,
          password: generatedPassword,
          url: domain,
          notes: `Alias enmascarado generado por Umbra Pass.\nID: ${aliasId}\nProveedor: ${provider}`,
          is_alias_email: true,
          alias_id: aliasId,
          alias_provider: provider,
          alias_status: "active",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        };

        const updatedItems = [...items, newItem];
        const saveRes = await fetch(`${SERVER_URL}/api/invoke`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cmd: "save_items", args: { items: updatedItems } })
        });
        if (saveRes.status !== 200) throw new Error("Failed to save new alias to database");

        sendResponse({ success: true, email: generatedEmail, password: generatedPassword });
      } catch (err) {
        console.error(err);
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  if (message.action === "generatePassword") {
    getToken().then(async token => {
      let pwd = "";
      if (token) {
        try {
          const res = await fetch(`${SERVER_URL}/api/invoke`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ cmd: "generate_secure_password", args: { length: 18 } })
          });
          if (res.ok) {
            const data = await res.json();
            pwd = data.result || "";
          }
        } catch {}
      }
      if (!pwd) {
        const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=";
        const array = new Uint8Array(18);
        crypto.getRandomValues(array);
        pwd = Array.from(array, byte => chars[byte % chars.length]).join("");
      }
      sendResponse({ success: true, password: pwd });
    });
    return true;
  }

  if (message.action === "saveCredential") {
    getToken().then(async token => {
      if (!token) {
        sendResponse({ success: false, error: "no_token" });
        return;
      }
      try {
        const getRes = await fetch(`${SERVER_URL}/api/invoke`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cmd: "get_items" })
        });
        if (getRes.status !== 200) throw new Error("Could not fetch items");
        const getData = await getRes.json();
        const items = getData.result || [];

        const domain = message.domain || "";
        const cleanDomain = domain.replace(/^www\./, "").toLowerCase();
        const title = message.title || (cleanDomain ? cleanDomain.charAt(0).toUpperCase() + cleanDomain.slice(1) : "Nuevo Login");
        const username = message.username || "";
        const password = message.password || "";

        const existingIndex = items.findIndex(it => {
          if (it.category !== "login") return false;
          const itDomain = (it.url || "").replace(/^(https?:\/\/)?(www\.)?/, "").split('/')[0].toLowerCase();
          return itDomain === cleanDomain && (it.username || "").toLowerCase() === username.toLowerCase();
        });

        let updatedItems;
        if (existingIndex >= 0) {
          items[existingIndex] = {
            ...items[existingIndex],
            password: password,
            updated_at: new Date().toISOString()
          };
          updatedItems = items;
        } else {
          const newItem = {
            id: Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15),
            title: title,
            category: "login",
            username: username,
            password: password,
            url: cleanDomain,
            notes: "Guardado automáticamente por Umbra Pass Extension",
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          };
          updatedItems = [...items, newItem];
        }

        const saveRes = await fetch(`${SERVER_URL}/api/invoke`, {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ cmd: "save_items", args: { items: updatedItems } })
        });

        if (saveRes.status !== 200) throw new Error("Failed to save credential");
        sendResponse({ success: true });
      } catch (err) {
        console.error("Save credential error:", err);
        sendResponse({ success: false, error: err.message });
      }
    });
    return true;
  }

  if (message.action === "setPendingSaveCredential") {
    const cred = message.credential;
    if (cred && cred.domain) {
      const key = `pending_save_${cred.domain.replace(/^www\./, "").toLowerCase()}`;
      chrome.storage.local.set({ [key]: cred });
    }
    sendResponse({ success: true });
    return true;
  }

  if (message.action === "getPendingSaveCredential") {
    const cleanDom = (message.domain || "").replace(/^www\./, "").toLowerCase();
    const key = `pending_save_${cleanDom}`;
    chrome.storage.local.get([key, "umbrakey_user_token"], async (data) => {
      const pending = data[key] || null;
      let appearance = {};
      try {
        const token = data.umbrakey_user_token;
        if (token) {
          const configRes = await fetch(`${SERVER_URL}/api/invoke`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ cmd: "load_appearance", args: {} })
          });
          if (configRes.ok) {
            const configData = await configRes.json();
            appearance = configData.result || {};
          }
        }
      } catch (e) {}
      sendResponse({ pending: pending, appearance: appearance });
    });
    return true;
  }

  if (message.action === "clearPendingSaveCredential") {
    const cleanDom = (message.domain || "").replace(/^www\./, "").toLowerCase();
    const key = `pending_save_${cleanDom}`;
    chrome.storage.local.remove([key]);
    sendResponse({ success: true });
    return true;
  }
});

// Listen for popup connections to detect when it closes/exits
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "popup-connection") {
    port.onDisconnect.addListener(() => {
      // Check if auto-lock is set to "-1" (lock on exit)
      chrome.storage.local.get(["umbrakey_autolock_time"], (data) => {
        if (data.umbrakey_autolock_time === "-1") {
          getToken().then(token => {
            if (token) {
              fetch(`${SERVER_URL}/lock-extension`, {
                method: "POST",
                headers: {
                  "Authorization": `Bearer ${token}`
                }
              }).catch(() => {});
            }
          });
        }
      });
    });
  }
});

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

async function getCachedFavicon(domain) {
  if (!domain) return null;
  const key = `fav_${domain}`;
  try {
    const cached = await chrome.storage.local.get(key);
    if (cached[key]) {
      return cached[key];
    }
    const base64 = await fetchFaviconAsBase64(domain);
    if (base64) {
      await chrome.storage.local.set({ [key]: base64 });
    }
    return base64;
  } catch (err) {
    console.warn("Storage/Fetch error in getCachedFavicon:", err);
    return null;
  }
}

async function fetchFaviconAsBase64(domain) {
  if (!domain) return null;
  try {
    const response = await fetch(`https://www.google.com/s2/favicons?domain=${domain}&sz=64`);
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    const base64 = btoa(binary);
    const contentType = response.headers.get("content-type") || "image/png";
    return `data:${contentType};base64,${base64}`;
  } catch (err) {
    console.warn("Failed to fetch favicon for", domain, err);
    return null;
  }
}
