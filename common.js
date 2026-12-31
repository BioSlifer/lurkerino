// Código compartilhado entre o popup e o painel do Lurkerino.

async function send(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    return { error: String(error) };
  }
}
function isValidState(state) {
  return state && !state.error && Array.isArray(state.channels) &&
    state.settings;
}

function avatarColor(login) {
  let hash = 0;
  for (const ch of login) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  return "hsl(" + hash + ", 55%, 42%)";
}

function channelName(channel) {
  return String(channel.displayName || channel.login || "?");
}
function isTwitchCdnUrl(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password &&
      (url.hostname === "twitchcdn.net" ||
        url.hostname.endsWith(".twitchcdn.net") ||
        url.hostname === "jtvnw.net" ||
        url.hostname.endsWith(".jtvnw.net"));
  } catch { return false; }
}

function makeAvatar(channel, className) {
  const login = typeof channel === "string" ? channel : channel.login;
  const avatarUrl = typeof channel === "string" ? null : channel.avatarUrl;
  const el = document.createElement("div");
  el.className = "avatar " + (className || "");
  el.style.background = avatarColor(login);
  el.setAttribute("aria-hidden", "true");
  el.textContent = [...channelName(
    typeof channel === "string" ? { login } : channel
  )][0].toUpperCase();
  if (isTwitchCdnUrl(avatarUrl)) {
    const img = document.createElement("img");
    img.src = avatarUrl;
    img.alt = "";
    img.loading = "lazy";
    img.addEventListener("error", () => img.remove());
    el.append(img);
  }
  return el;
}

function statusInfo(channel, state) {
  if (!channel.enabled) return { dot: "paused", text: t("paused") };
  if ((channel.failCount || 0) >= 3) {
    return {
      dot: "unknown",
      text: t("statusUnknown", { count: channel.failCount }),
    };
  }
  if (state.pendingMove && state.pendingMove.login === channel.login) {
    return { dot: "loading", text: t("loadingPreload") };
  }
  if ((state.deferredQueue || []).some((item) => item.login === channel.login)) {
    return {
      dot: "loading",
      text: t("waitingFullscreen"),
    };
  }
  if ((state.preloadQueue || []).some((item) => item.login === channel.login)) {
    return { dot: "loading", text: t("queuedLurk") };
  }
  if (channel.lastLive === true) {
    let text = channel.lastUptime
      ? t("liveFor", { uptime: channel.lastUptime })
      : t("live");
    if (channel.mode === "main") text += t("mainMode");
    else if (channel.tabId != null) text += t("lurkOpen");
    else if (channel.mode === "notify") text += t("notifyOnly");
    else if ((channel.suppressedUntil || 0) > Date.now())
      text += t("closedToday");
    else if (channel.wantsOpen) text += t("waitingSlot");
    return { dot: "live", text };
  }
  if (channel.lastLive === false) {
    const suppressed = (channel.suppressedUntil || 0) > Date.now();
    return {
      dot: "offline",
      text: suppressed ? t("offlineTomorrow") : t("offline"),
    };
  }
  return { dot: "loading", text: t("checking") };
}

// Selo de estado (v3.8.0): cor + forma + rótulo, nunca só cor.
// A forma muda por estado no CSS (.state-badge.state-*::before).
function makeStateBadge(info) {
  const badge = document.createElement("span");
  badge.className = "state-badge state-" + info.dot;
  badge.textContent = {
    live: t("stateLive"), paused: t("statePaused"),
    unknown: t("stateUnknown"), offline: t("stateOffline"),
    loading: t("stateLoading"),
  }[info.dot] || t("stateLoading");
  return badge;
}

function sortedChannels(state) {
  return [...state.channels].sort((a, b) => {
    // Favoritos primeiro (online ou offline), depois ao vivo, depois o resto.
    const rank = (c) =>
      (c.favorite ? 0 : 3) + (c.enabled && c.lastLive ? 0 : c.enabled ? 1 : 2);
    return rank(a) - rank(b) || a.login.localeCompare(b.login);
  });
}

function summaryText(state) {
  const total = state.channels.length;
  const live = state.channels.filter((c) => c.enabled && c.lastLive && (c.failCount || 0) < 3).length;
  if (!state.settings.enabled) return t("monitoringOff");
  if (total === 0) return t("noChannels");
  return t("summaryLive", {
    live,
    total,
    canal: total === 1 ? t("channelSingular") : t("channelPlural"),
  });
}

// Paradas do slider de intervalo: de 5s até 4h, com passos curtos no
// começo (onde faz diferença) e longos no fim.
const INTERVAL_STOPS = [
  5, 10, 15, 20, 25, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1800, 3600,
  7200, 14400,
];

function formatInterval(sec) {
  if (sec < 60) return sec + "s";
  if (sec < 3600) {
    const min = sec / 60;
    return (Number.isInteger(min) ? min : min.toLocaleString(undefined, { maximumFractionDigits: 1 })) + "min";
  }
  const hours = sec / 3600;
  return (Number.isInteger(hours) ? hours : hours.toLocaleString(undefined, { maximumFractionDigits: 1 })) + "h";
}

function nearestIntervalIndex(sec) {
  let best = 0;
  for (let i = 0; i < INTERVAL_STOPS.length; i++) {
    if (Math.abs(INTERVAL_STOPS[i] - sec) < Math.abs(INTERVAL_STOPS[best] - sec)) {
      best = i;
    }
  }
  return best;
}

const SETTING_IDS = [
  "enabled",
  "preloadWindow",
  "pinTab",
  "closeOnOffline",
  "notifications",
  "defaultMode",
  "chatMessageMode",
  "quietEnabled",
  "quietStart",
  "quietEnd",
  "diagnosticEnabled",
  "deferOnFullscreen",
  "maxTabs",
  "claimBonus",
  "claimDrops",
  "claimDropsInventory",
  "rewardsPaused",
];

function renderSettings(state) {
  for (const id of SETTING_IDS) {
    const el = document.getElementById(id);
    if (!el || document.activeElement === el) continue;
    if (el.type === "checkbox") el.checked = !!state.settings[id];
    else el.value = state.settings[id];
  }
  const chatText = document.getElementById("chatMessageText");
  if (chatText && document.activeElement !== chatText) {
    const stored = String(state.settings.chatMessageText || "").trim();
    chatText.value = stored || t("suggestedChatMessage");
    chatText.placeholder = t("suggestedChatMessage");
  }
  const slider = document.getElementById("checkInterval");
  const label = document.getElementById("checkIntervalLabel");
  if (slider && document.activeElement !== slider) {
    slider.value = nearestIntervalIndex(state.settings.checkIntervalSec || 30);
    if (label) {
      label.textContent = formatInterval(
        INTERVAL_STOPS[Number(slider.value)]
      );
    }
    slider.setAttribute("aria-valuetext",
      formatInterval(INTERVAL_STOPS[Number(slider.value)]));
  }
}

function bindSettings(onState) {
  let saveSeq = 0;
  const save = async (settings) => {
    const seq = ++saveSeq;
    const state = await send({ type: "saveSettings", settings });
    if (seq === saveSeq && isValidState(state)) onState(state);
  };
  for (const id of SETTING_IDS) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.addEventListener("change", () => {
      // Ligar resgate automático pede confirmação com aviso de Termos.
      if (["claimBonus", "claimDrops", "claimDropsInventory"].includes(id) &&
          el.checked && !confirm(t("rewardsTermsConfirm"))) {
        el.checked = false;
        return;
      }
      const value =
        el.type === "checkbox" ? el.checked
        : el.type === "number"
          ? Math.min(50, Math.max(0, parseInt(el.value, 10) || 0))
          : el.value;
      save({ [id]: value });
    });
  }
  const chatText = document.getElementById("chatMessageText");
  if (chatText) {
    chatText.addEventListener("change", () =>
      save({ chatMessageText: chatText.value }));
  }
  const slider = document.getElementById("checkInterval");
  const label = document.getElementById("checkIntervalLabel");
  if (slider) {
    slider.addEventListener("input", () => {
      const text = formatInterval(INTERVAL_STOPS[Number(slider.value)]);
      if (label) label.textContent = text;
      slider.setAttribute("aria-valuetext", text);
    });
    slider.addEventListener("change", () =>
      save({ checkIntervalSec: INTERVAL_STOPS[Number(slider.value)] }));
  }
}

// Atualiza a interface sozinha quando o background muda alguma coisa
// (canal entrou ao vivo, aba abriu, fila andou...).
function watchStorage(onState) {
  let timer = null;
  let seq = 0;
  chrome.storage.onChanged.addListener((changes) => {
    const relevant = ["channels", "settings", "pendingMove", "preloadQueue", "deferredQueue", "rewardsHistory", "rewardsState"];
    if (!Object.keys(changes).some((key) => relevant.includes(key))) return;
    clearTimeout(timer);
    const mine = ++seq;
    timer = setTimeout(async () => {
      const state = await send({ type: "getState" });
      if (mine === seq && isValidState(state)) onState(state);
    }, 300);
  });
}

function makeButton(text, className, onClick, title) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  if (className) button.className = className;
  if (title) {
    button.title = title;
    button.setAttribute("aria-label", title);
  }
  button.addEventListener("click", onClick);
  return button;
}


// Download de texto (backup e log) — v3.8.1.
// Antes era Blob + link.click() solto e o sucesso era exibido sem
// confirmação: no Vivaldi o arquivo não aparecia (o log ainda revogava
// o blob URL na mesma hora do clique, antes do navegador começar a
// baixar). Agora quem baixa é o navegador, via chrome.downloads, e o
// sucesso só é dito depois do onChanged "complete".
// O conteúdo vai como data URL base64 gerada aqui na página (painel/
// popup): o service worker MV3 não tem URL.createObjectURL confiável,
// e um blob URL morreria se o popup fechasse antes do download pegar
// o arquivo — a data URL é uma string entregue ao navegador, então
// sobrevive ao popup/painel fechar. Backup e log são pequenos
// (log tem teto de 1000 eventos), bem abaixo de qualquer limite.
// saveAs:false mantém o comportamento combinado (sem escolher arquivo,
// vai direto pra pasta Downloads); nome repetido vira " (1)", " (2)"…
// (conflictAction "uniquify"), nunca sobrescreve um backup anterior.
// Retorna { ok, via, downloadId?, unconfirmed?, error? }:
// - ok:true só com download confirmado completo;
// - unconfirmed:true = download começou (ou fallback clicado) mas sem
//   confirmação — quem chama avisa pra conferir a pasta Downloads;
// - ok:false sem unconfirmed = falhou de verdade, erro honesto.
function textToDataUrl(text, mime) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return "data:" + mime + ";charset=utf-8;base64," + btoa(binary);
}

function downloadViaAnchor(text, filename, mime) {
  // Fallback sem chrome.downloads: link de verdade no DOM (o antigo
  // nem entrava na página) e revoke só bem depois — revogar na hora
  // era o bug do log. Não dá pra confirmar, então nunca diz sucesso.
  try {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.append(link);
    link.click();
    setTimeout(() => link.remove(), 1000);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { ok: false, via: "anchor", unconfirmed: true };
  } catch (error) {
    return { ok: false, via: "anchor", error: String(error) };
  }
}

async function downloadTextFile(text, filename, mime) {
  if (chrome.downloads && chrome.downloads.download) {
    const result = await new Promise((resolve) => {
      let settled = false;
      let downloadId = null;
      let timer = null;
      const onChanged = (delta) => {
        if (downloadId == null || delta.id !== downloadId) return;
        if (delta.state && delta.state.current === "complete") {
          done({ ok: true, via: "downloads", downloadId });
        } else if (delta.state && delta.state.current === "interrupted") {
          done({
            ok: false, via: "downloads", downloadId,
            error: (delta.error && delta.error.current) || "interrupted",
          });
        }
      };
      const done = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { chrome.downloads.onChanged.removeListener(onChanged); }
        catch { /* sem listener, sem problema */ }
        resolve(value);
      };
      try { chrome.downloads.onChanged.addListener(onChanged); }
      catch { /* confirmação vem do search abaixo */ }
      try {
        chrome.downloads.download({
          url: textToDataUrl(text, mime),
          filename,
          saveAs: false,
          conflictAction: "uniquify",
        }, (id) => {
          const lastError = chrome.runtime.lastError;
          if (lastError || id == null) {
            done({
              ok: false, via: "downloads",
              error: lastError ? lastError.message : "sem downloadId",
            });
            return;
          }
          downloadId = id;
          // Corrida: arquivo pequeno pode completar antes do callback
          // entregar o id — confere o estado atual uma vez.
          if (chrome.downloads.search) {
            chrome.downloads.search({ id }, (items) => {
              void chrome.runtime.lastError;
              const item = items && items[0];
              if (item && item.state === "complete") {
                done({ ok: true, via: "downloads", downloadId });
              } else if (item && item.state === "interrupted") {
                done({
                  ok: false, via: "downloads", downloadId,
                  error: item.error || "interrupted",
                });
              }
            });
          }
          timer = setTimeout(() => done({
            ok: false, via: "downloads", downloadId, unconfirmed: true,
          }), 30000);
        });
      } catch (error) {
        done({ ok: false, via: "downloads", error: String(error) });
      }
    });
    // Só cai pro fallback se o navegador nem começou o download
    // (sem downloadId). Começou e interrompeu/sem confirmar: erro
    // honesto, sem baixar uma segunda cópia escondida.
    if (result.ok || result.unconfirmed || result.downloadId != null) {
      return result;
    }
  }
  return downloadViaAnchor(text, filename, mime);
}

// Texto honesto pro resultado de downloadTextFile (backup e log).
function downloadStatusText(result, filename, successText) {
  if (result.ok) return successText;
  if (result.unconfirmed && result.via === "anchor") {
    return t("downloadFallback", { filename });
  }
  if (result.unconfirmed) return t("downloadUnconfirmed", { filename });
  return t("downloadFailed", {
    filename,
    error: String(result.error || "?").slice(0, 120),
  });
}

// Backup (exportar/importar), usado no painel e no popup.
function setupBackup(els, onState) {
  if (!els.exportBackup) return;
  const say = (text) => {
    if (els.backupStatus) els.backupStatus.textContent = text;
  };
  let keepOpenCount = 0;
  // Segura o popup aberto (não recolhe no Vivaldi) por ms ou até a
  // função retornada ser chamada — o export usa a segunda forma pra
  // esperar a confirmação do download sem prazo chutado.
  const keepOpen = (ms) => {
    keepOpenCount += 1;
    window.__lurkerinoKeepOpen = true;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      keepOpenCount -= 1;
      window.__lurkerinoKeepOpen = keepOpenCount > 0;
    };
    if (ms) setTimeout(release, ms);
    return release;
  };
  const buildBackup = (state) => ({
    app: "lurkerino",
    schemaVersion: 1,
    version: chrome.runtime.getManifest().version,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    channels: state.channels.map((c) => ({
      login: c.login,
      mode: c.mode,
      enabled: c.enabled,
      favorite: c.favorite === true,
      rewards: ["on", "off"].includes(c.rewards) ? c.rewards : "inherit",
      addedAt: c.addedAt,
      displayName: c.displayName,
      avatarUrl: isTwitchCdnUrl(c.avatarUrl) ? c.avatarUrl : null,
    })),
  });
  els.exportBackup.addEventListener("click", async () => {
    if (els.exportBackup.disabled) return;
    els.exportBackup.disabled = true;
    const release = keepOpen();
    try {
      const state = await send({ type: "getState" });
      if (!isValidState(state)) { say(t("backupFailed")); return; }
      const backup = buildBackup(state);
      const filename = "lurkerino-backup-" +
        new Date().toISOString().slice(0, 10) + ".json";
      say(t("downloadStarting", { filename }));
      const result = await downloadTextFile(
        JSON.stringify(backup, null, 2), filename, "application/json");
      say(downloadStatusText(result, filename, t("backupExported", {
        count: backup.channels.length,
        canal: backup.channels.length === 1
          ? t("channelSingular") : t("channelPlural"),
      })));
    } finally {
      els.exportBackup.disabled = false;
      release();
    }
  });

  const doImport = async (backup) => {
    const state = await send({ type: "importBackup", backup });
    if (isValidState(state)) {
      onState(state);
      say(t("backupRestored"));
    } else {
      say(t("backupFailed"));
    }
  };

  // Popup: confirmação em dois cliques no mesmo botão, com o arquivo
  // já guardado em memória — sem re-escolher (e sem trocar de arquivo).
  let armedBackup = null;
  let armedTimer = null;
  els.importReplace.addEventListener("click", async () => {
    if (armedBackup) {
      const backup = armedBackup;
      armedBackup = null;
      clearTimeout(armedTimer);
      await doImport(backup);
      return;
    }
    keepOpen(60000);
    els.backupFile.click();
  });

  els.backupFile.addEventListener("change", async () => {
    const file = els.backupFile.files[0];
    els.backupFile.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { say(t("backupInvalid")); return; }
    let backup;
    try {
      backup = JSON.parse(await file.text());
    } catch {
      say(t("backupInvalidJson"));
      return;
    }
    if (
      !backup || backup.app !== "lurkerino" ||
      !Array.isArray(backup.channels) || backup.channels.length > 1000 ||
      (backup.schemaVersion != null &&
        (!Number.isFinite(backup.schemaVersion) || backup.schemaVersion > 1))
    ) {
      say(t("backupInvalid"));
      return;
    }
    const currentState = await send({ type: "getState" });
    if (!isValidState(currentState)) { say(t("backupFailed")); return; }
    const validLogins = new Set(
      backup.channels
        .map((c) => c && typeof c.login === "string"
          ? c.login.trim().toLowerCase() : "")
        .filter((login) => /^[a-z0-9_]{4,25}$/.test(login))
    );
    let message = t("backupReplaceConfirm", {
      count: validLogins.size,
      current: currentState.channels.length,
    });
    // DA-01: prévia lista tudo que é sensível no arquivo; recompensas
    // e chat importam desligados de qualquer forma (import forte).
    const bs = backup.settings || {};
    const sensitive = [];
    const rewardNames = [
      ["claimBonus", "baú"], ["claimDrops", "Drops"],
      ["claimDropsInventory", "inventário"],
    ].filter(([key]) => bs[key] === true).map(([, name]) => name);
    if (rewardNames.length) {
      sensitive.push(t("backupSensitiveRewards", {
        list: rewardNames.join(", "),
      }));
    }
    const channelRewardsOn = backup.channels
      .filter((c) => c && c.rewards === "on" &&
        typeof c.login === "string")
      .map((c) => c.login.trim().toLowerCase());
    if (channelRewardsOn.length) {
      const shown = channelRewardsOn.slice(0, 5).join(", ") +
        (channelRewardsOn.length > 5
          ? " +" + (channelRewardsOn.length - 5) : "");
      sensitive.push(t("backupSensitiveChannelRewards", {
        count: channelRewardsOn.length, list: shown,
      }));
    }
    if (["fill", "send"].includes(bs.chatMessageMode) ||
        bs.chatMessageEnabled === true) {
      sensitive.push(t("backupSensitiveChat", {
        mode: bs.chatMessageMode || "send",
        text: String(bs.chatMessageText || "").slice(0, 80),
      }));
    }
    if (bs.diagnosticEnabled === true) {
      sensitive.push(t("backupSensitiveDiagnostic"));
    }
    if (["notify", "main"].includes(bs.defaultMode)) {
      sensitive.push(t("backupSensitiveDefaultMode", {
        mode: bs.defaultMode,
      }));
    }
    const mainCount = backup.channels.filter(
      (c) => c && c.mode === "main").length;
    const notifyCount = backup.channels.filter(
      (c) => c && c.mode === "notify").length;
    if (mainCount || notifyCount) {
      sensitive.push(t("backupSensitiveModes", {
        main: mainCount, notify: notifyCount,
      }));
    }
    if (Number.isFinite(bs.checkIntervalSec) &&
        bs.checkIntervalSec < 30) {
      sensitive.push(t("backupSensitiveInterval", {
        sec: Math.max(5, Math.round(bs.checkIntervalSec)),
      }));
    }
    if (bs.maxTabs != null) {
      sensitive.push(t("backupSensitiveMaxTabs", {
        value: bs.maxTabs === 0 ? "∞" : bs.maxTabs,
      }));
    }
    const flags = [
      ["pinTab", "fixar abas"], ["closeOnOffline", "fechar ao acabar"],
    ].filter(([key]) => bs[key] === true).map(([, name]) => name);
    if (flags.length) {
      sensitive.push(t("backupSensitiveFlags", { list: flags.join(", ") }));
    }
    if (sensitive.length) message += "\n\n" + sensitive.join("\n");
    message += "\n\n" + t("backupImportOff");
    if (location.pathname.endsWith("popup.html")) {
      armedBackup = backup;
      say(message + " " + t("backupConfirmAgain"));
      clearTimeout(armedTimer);
      armedTimer = setTimeout(() => { armedBackup = null; }, 30000);
    } else if (confirm(message)) {
      await doImport(backup);
    }
  });
}

applyStaticI18n();

// Mostra o resultado de adicionar canais: adicionados, duplicados, rejeitados.
function addFeedback(state) {
  const parts = [];
  if (state.added && state.added.length) {
    parts.push(t("addedChannels", { list: state.added.join(", ") }));
  }
  if (state.duplicates && state.duplicates.length) {
    parts.push(t("duplicateChannels", { list: state.duplicates.join(", ") }));
  }
  if (state.rejected && state.rejected.length) {
    parts.push(t("rejectedChannels", { list: state.rejected.join(", ") }));
  }
  return parts.join(" · ");
}
