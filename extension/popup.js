// popup.js for Umbra Pass Extension

let activeDomain = "";
let allCredentials = [];
let pinDigits = [];
let currentPinInput = "";
let expectedPinLen = 6;
let pinSubmitInProgress = false;

document.addEventListener("DOMContentLoaded", async () => {
  // Determine active tab domain
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0] && tabs[0].url) {
      activeDomain = getDomainFromUrl(tabs[0].url);
    }
  } catch (err) {
    console.error("Error getting active tab:", err);
  }

  // Check connection status
  checkStatus();

  // Event Listeners
  document.getElementById("btn-save-token").addEventListener("click", saveToken);
  document.getElementById("btn-retry").addEventListener("click", checkStatus);
  document.getElementById("btn-refresh").addEventListener("click", checkStatus);
  document.getElementById("btn-unlink-icon").addEventListener("click", unlinkToken);
  document.getElementById("btn-lock-icon").addEventListener("click", lockExtension);
  
  // Custom Modal Confirmation Listeners
  document.getElementById("btn-confirm-cancel").addEventListener("click", () => {
    document.getElementById("modal-confirm").classList.add("hidden");
  });
  
  document.getElementById("btn-confirm-ok").addEventListener("click", async () => {
    await chrome.storage.local.remove("umbrakey_extension_token");
    document.getElementById("modal-confirm").classList.add("hidden");
    checkStatus();
  });
  
  const searchInput = document.getElementById("search-input");
  searchInput.addEventListener("input", (e) => {
    handleSearch(e.target.value);
  });
});

function getDomainFromUrl(urlStr) {
  try {
    const url = new URL(urlStr);
    return url.hostname;
  } catch {
    return "";
  }
}

function showView(viewId) {
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  document.getElementById(viewId).classList.remove("hidden");

  // Show unlink and lock buttons only when in the main unlocked view
  const unlinkBtn = document.getElementById("btn-unlink-icon");
  const lockBtn = document.getElementById("btn-lock-icon");

  if (viewId === "view-main") {
    unlinkBtn.classList.remove("hidden");
    lockBtn.classList.remove("hidden");
  } else if (viewId === "view-pin" || viewId === "view-locked") {
    // Let them unlink from lock screen if needed
    unlinkBtn.classList.remove("hidden");
    lockBtn.classList.add("hidden");
  } else {
    unlinkBtn.classList.add("hidden");
    lockBtn.classList.add("hidden");
  }
}

function checkStatus() {
  chrome.runtime.sendMessage({ action: "checkStatus" }, (response) => {
    if (!response) {
      showView("view-offline");
      return;
    }

    if (response.status === "no_token") {
      showView("view-setup");
    } else if (response.status === "offline") {
      showView("view-offline");
    } else if (response.status === "locked") {
      if (response.pin_enabled) {
        expectedPinLen = response.pin_len || 6;
        setupPinUnlock();
      } else {
        showView("view-locked");
      }
    } else if (response.status === "unlocked") {
      showView("view-main");
      loadCredentials();
    } else {
      showView("view-setup");
    }
  });
}

async function saveToken() {
  const token = document.getElementById("input-token").value.trim();
  if (!token) return;
  await chrome.storage.local.set({ umbrakey_extension_token: token });
  checkStatus();
}

function unlinkToken() {
  document.getElementById("modal-confirm").classList.remove("hidden");
}

function lockExtension() {
  chrome.runtime.sendMessage({ action: "lockExtension" }, (response) => {
    checkStatus();
  });
}

// PIN pad unlock setup
function setupPinUnlock() {
  currentPinInput = "";
  pinSubmitInProgress = false;
  updatePinDisplay();
  
  // Shuffle numbers 0-9 using Fisher-Yates
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = digits.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [digits[i], digits[j]] = [digits[j], digits[i]];
  }
  pinDigits = digits;

  renderPinPad();
  showView("view-pin");
}

function renderPinPad() {
  const grid = document.getElementById("pin-pad-grid");
  grid.innerHTML = "";

  // Render first 9 digits (0-8 in shuffled list)
  for (let i = 0; i < 9; i++) {
    const num = pinDigits[i];
    grid.appendChild(createPinButton(num, () => handlePinPress(num)));
  }

  // Clear button
  grid.appendChild(createPinButton("✕", () => handlePinPress("clear"), true));

  // 10th digit
  const lastNum = pinDigits[9];
  grid.appendChild(createPinButton(lastNum, () => handlePinPress(lastNum)));

  // Backspace button
  grid.appendChild(createPinButton("⌫", () => handlePinPress("backspace"), true));
}

function createPinButton(label, onClick, isAction = false) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pin-btn-ext" + (isAction ? " pin-action-ext" : "");
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function handlePinPress(action) {
  if (pinSubmitInProgress) return;

  const displayEl = document.getElementById("pin-input-display");
  displayEl.classList.remove("shake"); // Reset shake class

  if (action === "clear") {
    currentPinInput = "";
  } else if (action === "backspace") {
    currentPinInput = currentPinInput.slice(0, -1);
  } else if (typeof action === "number") {
    if (currentPinInput.length < expectedPinLen) {
      currentPinInput += action;
    }
  }

  updatePinDisplay();

  // If PIN reached expected length, submit it!
  if (currentPinInput.length >= expectedPinLen) {
    submitPin();
  }
}

function updatePinDisplay() {
  const displayEl = document.getElementById("pin-input-display");
  // Set dots matching input length
  displayEl.value = "•".repeat(currentPinInput.length);
}

function submitPin() {
  pinSubmitInProgress = true;
  chrome.runtime.sendMessage({ action: "unlockWithPin", pin: currentPinInput }, (response) => {
    pinSubmitInProgress = false;
    if (response && response.success) {
      currentPinInput = "";
      showView("view-main");
      loadCredentials();
    } else {
      // Shaking animation on incorrect PIN
      const displayEl = document.getElementById("pin-input-display");
      displayEl.classList.add("shake");
      currentPinInput = "";
      setTimeout(() => {
        updatePinDisplay();
        // Reshuffle keyboard on failed attempt
        setupPinUnlock();
      }, 500);
    }
  });
}

function loadCredentials() {
  // Load suggestions matching the active domain
  chrome.runtime.sendMessage({ action: "getCredentials", domain: activeDomain }, (response) => {
    const listDiv = document.getElementById("suggestions-list");
    listDiv.innerHTML = "";

    const hasCreds = response && response.credentials && response.credentials.length > 0;
    const hasAlias = response && response.hasAliasProvider;

    if (hasCreds) {
      document.getElementById("suggestions-section").classList.remove("hidden");
      response.credentials.forEach(item => {
        listDiv.appendChild(createItemCard(item));
      });
    }

    if (hasAlias && activeDomain) {
      document.getElementById("suggestions-section").classList.remove("hidden");
      const aliasCard = document.createElement("div");
      aliasCard.className = "item-card";
      aliasCard.style.border = "1px solid var(--accent-indigo, #6366f1)";
      aliasCard.style.background = "rgba(99, 102, 241, 0.08)";
      aliasCard.style.cursor = "pointer";
      aliasCard.style.marginTop = hasCreds ? "8px" : "0px";

      aliasCard.innerHTML = `
        <div style="display: flex; alignItems: center; gap: 10px; padding: 10px 12px;">
          <svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" stroke="var(--accent-indigo, #6366f1)" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" style="width:20px;height:20px;flex-shrink:0;">
            <circle cx="45.09" cy="43.43" r="7.48" />
            <circle cx="19.3" cy="43.7" r="7.48" />
            <line x1="7.19" y1="28.67" x2="56.81" y2="28.67" />
            <polygon points="47.55 28.67 15.07 28.67 25.42 12.82 38.68 12.82 47.55 28.67" />
            <path d="M26.66,43.7l.94-.42a11,11,0,0,1,9.07,0l.94.42" />
          </svg>
          <div style="display: flex; flex-direction: column; flex: 1; min-width: 0;">
            <span style="font-size: 12px; font-weight: 700; color: var(--text-primary);">Generar alias de correo</span>
            <span style="font-size: 10px; color: var(--text-secondary);">Para ${escapeHtml(activeDomain)}</span>
          </div>
        </div>
      `;

      aliasCard.addEventListener("click", () => {
        const titleSpan = aliasCard.querySelector("span");
        titleSpan.textContent = "Generando alias...";
        aliasCard.style.opacity = "0.7";
        aliasCard.style.pointerEvents = "none";

        chrome.runtime.sendMessage({ action: "generateEmailAlias", domain: activeDomain }, (res) => {
          if (res && res.success && res.email) {
            titleSpan.textContent = "¡Alias generado!";
            // Copy email to clipboard
            navigator.clipboard.writeText(res.email);
            // Autofill active tab
            chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
              if (tabs && tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, {
                  action: "fillCredentials",
                  username: res.email,
                  password: res.password
                });
              }
            });
            setTimeout(() => loadCredentials(), 1200);
          } else {
            aliasCard.style.opacity = "1";
            aliasCard.style.pointerEvents = "auto";
            titleSpan.textContent = "Error al generar alias";
          }
        });
      });

      listDiv.appendChild(aliasCard);
    }

    if (!hasCreds && !hasAlias) {
      document.getElementById("suggestions-section").classList.add("hidden");
    }
  });

  // Load all credentials in the background for local search caching
  chrome.runtime.sendMessage({ action: "getCredentials", domain: "all" }, (response) => {
    if (response && response.credentials) {
      allCredentials = response.credentials;
      const listDiv = document.getElementById("suggestions-list");
      if (listDiv.children.length === 0) {
        listDiv.innerHTML = `
          <div style="text-align: center; color: var(--text-muted); font-size: 11px; padding: 12px 0;">
            No hay sugerencias para ${activeDomain || "este sitio"}.<br>Usa el buscador para ver otras credenciales.
          </div>
        `;
        document.getElementById("suggestions-section").classList.remove("hidden");
      }
    }
  });
}

function createItemCard(item) {
  const card = document.createElement("div");
  card.className = "item-card";

  card.innerHTML = `
    <div class="item-header">
      <div class="item-info">
        <span class="item-title">${escapeHtml(item.title)}</span>
        <span class="item-username">${escapeHtml(item.username || "Sin usuario")}</span>
      </div>
      <div class="item-actions">
        <button class="action-btn fill-btn" data-id="${item.id}">Rellenar</button>
        <button class="action-btn copy-btn" data-field="pass">Contraseña</button>
      </div>
    </div>
  `;

  // Add click handlers
  card.querySelector(".fill-btn").addEventListener("click", () => {
    fillInTab(item);
  });

  card.querySelector(".copy-btn").addEventListener("click", () => {
    navigator.clipboard.writeText(item.password);
    const btn = card.querySelector(".copy-btn");
    const originalText = btn.textContent;
    btn.textContent = "Copiado!";
    btn.style.color = "#10b981";
    setTimeout(() => {
      btn.textContent = originalText;
      btn.style.color = "";
    }, 1500);
  });

  return card;
}

function fillInTab(item) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (tabs && tabs[0]) {
      chrome.tabs.sendMessage(tabs[0].id, {
        action: "fillCredentials",
        username: item.username,
        password: item.password
      }, () => {
        // Close popup after filling
        window.close();
      });
    }
  });
}

function handleSearch(query) {
  const searchSection = document.getElementById("search-section");
  const suggestionsSection = document.getElementById("suggestions-section");
  const searchList = document.getElementById("search-list");

  const cleanQuery = query.toLowerCase().trim();

  if (!cleanQuery) {
    searchSection.classList.add("hidden");
    suggestionsSection.classList.remove("hidden");
    return;
  }

  suggestionsSection.classList.add("hidden");
  searchSection.classList.remove("hidden");
  searchList.innerHTML = "";

  const filtered = allCredentials.filter(it => 
    (it.title && it.title.toLowerCase().includes(cleanQuery)) ||
    (it.username && it.username.toLowerCase().includes(cleanQuery))
  );

  if (filtered.length === 0) {
    searchList.innerHTML = `
      <div style="text-align: center; color: var(--text-muted); font-size: 12px; padding: 16px 0;">
        No se encontraron coincidencias.
      </div>
    `;
  } else {
    filtered.slice(0, 10).forEach(item => {
      searchList.appendChild(createItemCard(item));
    });
  }
}

function escapeHtml(str) {
  if (!str) return "";
  return str.replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
}
