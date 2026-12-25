// Lurkerino — lurk automático na Twitch
try {
  importScripts("i18n.js", "lib.js");
} catch (error) {
  console.error("Lurkerino: falha ao importar scripts", error);
}
// Vigia uma lista de canais a cada ~30s. Quando um canal entra ao vivo,
// abre a live em modo lurk: aba mutada (player com som), menor qualidade,
// carregando primeiro numa janelinha visível sem foco e depois movida
// pra janela principal, em segundo plano.

const DEFAULT_SETTINGS = {
  enabled: true, // monitoramento ligado
  preloadWindow: true, // carregar numa janelinha sem foco antes de mover a aba
  pinTab: false, // fixar as abas de lurk
  closeOnOffline: false, // fechar a aba quando a live acabar
  notifications: true, // avisar também quando um lurk abrir
  defaultMode: "lurk", // modo dos canais novos: "lurk" | "notify" | "main"
  maxTabs: 0, // 0 = sem limite de abas de lurk abertas ao mesmo tempo
  checkIntervalSec: 30, // de quanto em quanto tempo checa as lives (5s a 4h)
  chatMessageMode: "off", // "off" | "fill" (só preencher) | "send" (enviar)
  // Texto já vem escrito (v3.7.3) no idioma do navegador; o MODO
  // continua desligado — usuário só altera o texto se quiser.
  chatMessageText: typeof t === "function"
    ? t("suggestedChatMessage")
    : "Oi, {canal}! Passando pra deixar o lurk 💜",
  deferOnFullscreen: true, // esperar sair do fullscreen pra abrir/notificar
  quietEnabled: false, // horário de silêncio: não abre nem notifica
  diagnosticEnabled: false, // log do analisador (opt-in; quem já ligou mantém)
  quietStart: "23:00",
  quietEnd: "07:00",
  // Recompensas (v3.7.0): tudo opt-in, desligado por padrão.
  claimBonus: false, // resgatar o baú de pontos do canal
  claimDrops: false, // resgatar Drop na aba da live
  claimDropsInventory: false, // varrer o inventário de Drops
  rewardsPaused: false, // pausa geral das recompensas
};



const ALARM_NAME = "lurkerino-check-live";
let activeCheck = null;

// Abas que a própria extensão está fechando (live acabou): fechar essas
// não conta como "o usuário não quer lurk hoje".
const autoClosingTabIds = new Set();
function markAutoClosing(tabId) {
  autoClosingTabIds.add(tabId);
  // storage.session sobrevive ao service worker dormir entre o
  // fechamento e o onRemoved (senão vira "fechou na mão" indevido).
  try {
    if (chrome.storage.session) {
      chrome.storage.session.get("autoClosing").then((stored) => {
        const ids = new Set(stored.autoClosing || []);
        ids.add(tabId);
        return chrome.storage.session.set({
          autoClosing: [...ids].slice(-50),
        });
      }).catch(() => {});
    }
  } catch {}
}
async function consumeAutoClosing(tabId) {
  let was = autoClosingTabIds.delete(tabId);
  try {
    if (chrome.storage.session) {
      const stored = await chrome.storage.session.get("autoClosing");
      const ids = stored.autoClosing || [];
      if (ids.includes(tabId)) {
        was = true;
        await chrome.storage.session.set({
          autoClosing: ids.filter((id) => id !== tabId),
        });
      }
    }
  } catch {}
  return was;
}
// Espera a checagem em andamento (com teto) antes de mutar estado,
// pra escrita velha da checagem não desfazer supressão/fechamento.
async function waitForCheck(timeoutMs = 20000) {
  if (!activeCheck) return;
  await Promise.race([
    activeCheck.catch(() => {}),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
}
// Mutex de abertura: processQueue/dispatch/cheque não abrem duas
// janelinhas ao mesmo tempo (pendingMove é slot único).
let openQueue = Promise.resolve();
function withOpenLock(fn) {
  const run = () => fn();
  openQueue = openQueue.then(run, run);
  return openQueue;
}

// Meia-noite local do dia seguinte: fechou o lurk na mão, ele só volta
// a abrir amanhã, mesmo se a live cair e voltar hoje.



// ---------- analisador de recursos/desempenho (fase de testes) ----------
// Cada evento vira uma linha de log com horário e memória do service
// worker. O log fica guardado dentro da extensão (últimos 1000 eventos,
// os velhos são descartados) e o painel baixa o .txt quando o usuário
// clica em "Baixar log" — sem escolher arquivo antes (v3.7.3).

let logQueue = Promise.resolve();

let diagnosticCache = false;
let checkCounter = 0;
function logEvent(type, details = {}) {
  if (!diagnosticCache) return;
  const entry = { at: new Date().toISOString(), type, ...details };
  if (performance && performance.memory) {
    entry.heapMB = Math.round(performance.memory.usedJSHeapSize / 1048576);
  }
  logQueue = logQueue
    .then(async () => {
      const stored = await chrome.storage.local.get("debugLog");
      const log = Array.isArray(stored.debugLog) ? stored.debugLog : [];
      log.push(entry);
      await chrome.storage.local.set({ debugLog: log.slice(-1000) });
    })
    .catch(() => {});
  return logQueue;
}

// REW-06: diagnóstico de recompensas vindo do content — só campos
// conhecidos, escalares planos e sanitizados (o log é chave=valor sem
// escape; nada de texto cru de modal/chat/conta).
const DIAG_KEYS = [
  "motivo", "msClique", "msScan", "esperaPreMs", "confirmacaoMs",
  "rotulo", "rotuloPos", "ariaDisabledPre", "ariaDisabledPos",
  "disabledPre", "disabledPos", "visivelPos", "presentePos",
  "modalNovo", "toastNovo", "modalPre", "readyState", "oculta",
  "msAteMain", "candidatos", "indice", "tentados", "confirmados",
  "falhas", "pendentes", "duracaoMs", "abaCriada", "campanhaHash",
  "seletor", "alvo", "temFilho", "mesmoNo",
  // v3.7.4: modal expirado/conectar — texto sanitizado pelo
  // content (sanitizeDiagText) e resanitizado aqui.
  "modalTexto", "modalTipo", "chaveIgnorada", "ignorados",
  "modalFechado", "confirmouModal",
];
function diagFields(message) {
  const diag = message && message.diag;
  if (!diag || typeof diag !== "object") return {};
  const out = {};
  for (const key of DIAG_KEYS) {
    const value = diag[key];
    if (value == null) continue;
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = Math.round(value);
    } else if (typeof value === "boolean") {
      out[key] = value;
    } else if (typeof value === "string") {
      const clean = value.replace(/[|=\r\n]+/g, " ")
        .replace(/\s+/g, " ").trim()
        .slice(0, key === "modalTexto" ? 140 : 60);
      if (clean) out[key] = clean;
    }
  }
  return out;
}

// Histórico de eventos (dashboard): últimos 500, só local.
let historyQueue = Promise.resolve();
function recordHistory(type, login) {
  historyQueue = historyQueue
    .then(async () => {
      const stored = await chrome.storage.local.get("history");
      const history = Array.isArray(stored.history) ? stored.history : [];
      history.push({ at: Date.now(), type, login });
      await chrome.storage.local.set({ history: history.slice(-500) });
    })
    .catch(() => {});
}

// Notificações com fallback: Vivaldi/Brave podem não exibir sem
// lançar erro; se falhar, registra no log/histórico e guarda aviso
// pra interface mostrar.
async function safeNotify(id, options, meta = {}) {
  try {
    if (!chrome.notifications) throw new Error("notifications indisponível");
    return await chrome.notifications.create(id, options);
  } catch (error) {
    logEvent("notify-falhou", { titulo: options.title, erro: String(error) });
    if (meta.login) recordHistory("notify-falhou", meta.login);
    await updateStorageObject("notifyFallback", (obj) => {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      for (const key of Object.keys(obj)) {
        if (Number(key) < cutoff) delete obj[key];
      }
      obj[Date.now() + Math.random()] = {
        title: options.title, message: options.message, at: Date.now(),
      };
      const keys = Object.keys(obj).sort((a, b) => Number(a) - Number(b));
      while (keys.length > 20) delete obj[keys.shift()];
    }).catch(() => {});
    return null;
  }
}

// ---------- dados ----------

function newChannel(login, mode = "lurk") {
  return {
    login,
    mode: ["notify", "main"].includes(mode) ? mode : "lurk",
    enabled: true,
    favorite: false, // favorito: fica no topo da lista, online ou offline
    addedAt: Date.now(),
    lastLive: null, // null = ainda não sabemos
    lastUptime: null,
    lastCheck: null,
    tabId: null,
    openedByExt: false,
    assumedTabId: null, // aba de lurk que o usuário assumiu pra assistir
    formerAssumedTabId: null, // aba assumida de live anterior: não readotar sozinho (BG-01)
    muteFailCount: 0, // falhas de mute nesta live (BG-06)
    muteRetryAt: 0, // próxima tentativa de abertura após mute falhar
    wantsOpen: false, // ao vivo, mas esperando vaga/fila pra abrir
    suppressedUntil: 0, // fechou o lurk na mão: só reabre depois disso
    rewards: "inherit", // recompensas neste canal: inherit | on | off
    displayName: null, // nome como aparece na Twitch, com maiúsculas
    avatarUrl: null,
    profileFetchedAt: 0,
  };
}

async function getData() {
  const stored = await chrome.storage.local.get([
    "settings",
    "channels",
    "pendingMove",
    "preloadQueue",
    "deferredQueue",
  ]);
  const rawSettings = stored.settings || {};
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  diagnosticCache = settings.diagnosticEnabled === true;
  settings.checkIntervalSec = clampInterval(settings.checkIntervalSec);
  // Migração (CH-03): testar o valor BRUTO salvo — o misturado com o
  // padrão já vem "off" válido e a migração nunca disparava.
  if (!["off", "fill", "send"].includes(rawSettings.chatMessageMode)) {
    settings.chatMessageMode =
      rawSettings.chatMessageEnabled === true ? "send" : "off";
  }
  delete settings.chatMessageEnabled;
  if (!String(settings.chatMessageText || "").trim()) {
    settings.chatMessageText = DEFAULT_SETTINGS.chatMessageText;
  }
  let channels = stored.channels;
  if (!Array.isArray(channels)) {
    // Migração da versão antiga (um canal só): o canal vira o primeiro da lista.
    const legacy = stored.settings && stored.settings.channel;
    channels = legacy ? [newChannel(legacy)] : [];
    await chrome.storage.local.set({ channels });
  }
  {
    const seen = new Set();
    channels = channels.filter((channel) => {
      if (!channel || typeof channel.login !== "string") return false;
      channel.login = channel.login.trim().toLowerCase();
      if (!/^[a-z0-9_]{4,25}$/.test(channel.login)) return false;
      if (seen.has(channel.login)) return false;
      seen.add(channel.login);
      if (!["notify", "main"].includes(channel.mode)) channel.mode = "lurk";
      if (!["on", "off"].includes(channel.rewards)) channel.rewards = "inherit";
      if (channel.assumedTabId !== channel.tabId) channel.assumedTabId = null;
      if (!Number.isFinite(channel.formerAssumedTabId) ||
          channel.formerAssumedTabId === channel.tabId) {
        channel.formerAssumedTabId = null;
      }
      channel.muteFailCount = Number.isFinite(channel.muteFailCount)
        ? Math.max(0, Math.min(5, channel.muteFailCount)) : 0;
      channel.muteRetryAt = Number.isFinite(channel.muteRetryAt)
        ? channel.muteRetryAt : 0;
      channel.enabled = channel.enabled !== false;
      channel.favorite = channel.favorite === true;
      if (!isTwitchCdnUrl(channel.avatarUrl)) channel.avatarUrl = null;
      return true;
    });
  }
  const rewardsSummary = await loadRewardsSummary().catch(() => null);
  return {
    settings,
    channels,
    rewardsSummary,
    pendingMove:
      stored.pendingMove && Number.isFinite(stored.pendingMove.tabId)
        ? stored.pendingMove : null,
    preloadQueue: Array.isArray(stored.preloadQueue)
      ? stored.preloadQueue.filter((i) => i && i.login) : [],
    deferredQueue: Array.isArray(stored.deferredQueue)
      ? stored.deferredQueue.filter((i) => i && i.login) : [],
  };
}

let channelsQueue = Promise.resolve();
function saveChannels(channels) {
  const snapshot = JSON.parse(JSON.stringify(channels));
  channelsQueue = channelsQueue
    .then(() => chrome.storage.local.set({ channels: snapshot }))
    .catch(() => {});
  return channelsQueue;
}

// Atualiza a lista sobre o estado fresco, numa fila serial: quem
// favoritou/pausou/removeu durante uma checagem não é desfeito por
// um array velho gravado por cima.
function updateChannels(mutator) {
  const run = async () => {
    const data = await getData();
    const result = await mutator(data.channels, data);
    await chrome.storage.local.set({ channels: data.channels });
    return result;
  };
  channelsQueue = channelsQueue.then(run, run);
  return channelsQueue;
}

let storageObjectQueue = Promise.resolve();
function updateStorageObject(key, mutator) {
  const run = async () => {
    const stored = await chrome.storage.local.get(key);
    const obj = stored[key] || {};
    const result = await mutator(obj);
    await chrome.storage.local.set({ [key]: obj });
    return result;
  };
  storageObjectQueue = storageObjectQueue.then(run, run);
  return storageObjectQueue;
}

async function saveSettings(settings) {
  const clean = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) clean[key] = settings[key];
  clean.checkIntervalSec = clampInterval(clean.checkIntervalSec);
  if (!["off", "fill", "send"].includes(clean.chatMessageMode)) {
    clean.chatMessageMode = "off";
  }
  clean.chatMessageText = String(clean.chatMessageText || "")
    .replace(/[\r\n]+/g, " ")
    .slice(0, 200);
  if (!clean.chatMessageText.trim()) {
    clean.chatMessageText = DEFAULT_SETTINGS.chatMessageText;
  }
  clean.quietEnabled = clean.quietEnabled === true;
  clean.diagnosticEnabled = clean.diagnosticEnabled === true;
  for (const key of ["quietStart", "quietEnd"]) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clean[key] || "")) {
      clean[key] = key === "quietStart" ? "23:00" : "07:00";
    }
  }
  clean.deferOnFullscreen = clean.deferOnFullscreen !== false;
  clean.claimBonus = clean.claimBonus === true;
  clean.claimDrops = clean.claimDrops === true;
  clean.claimDropsInventory = clean.claimDropsInventory === true;
  clean.rewardsPaused = clean.rewardsPaused === true;
  clean.enabled = clean.enabled !== false;
  clean.preloadWindow = clean.preloadWindow !== false;
  clean.notifications = clean.notifications !== false;
  clean.pinTab = clean.pinTab === true;
  clean.closeOnOffline = clean.closeOnOffline === true;
  clean.maxTabs = clampMaxTabs(clean.maxTabs);
  if (!["lurk", "notify", "main"].includes(clean.defaultMode)) {
    clean.defaultMode = "lurk";
  }
  await chrome.storage.local.set({ settings: clean });
  return clean;
}

function publicState(data) {
  return {
    settings: data.settings,
    channels: data.channels,
    pendingMove: data.pendingMove,
    preloadQueue: data.preloadQueue,
    deferredQueue: data.deferredQueue || [],
    rewards: data.rewardsSummary || null,
  };
}

// ---------- status ao vivo ----------




// Circuit-breaker por fonte: 429/5xx pausa a fonte (respeitando
// Retry-After) em vez de dobrar a carga no fallback a cada canal.
const sourceDownUntil = { decapi: 0, ivr: 0 };
function markSourceDown(source, response) {
  const retry = response
    ? parseRetryAfterMs(response.headers.get("retry-after")) : null;
  sourceDownUntil[source] = Date.now() + (retry || 5 * 60 * 1000);
}
function sourceDown(source) { return Date.now() < sourceDownUntil[source]; }

async function fetchLiveStatus(login) {
  if (sourceDown("decapi")) return fetchLiveStatusIvr(login);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const url =
      "https://decapi.me/twitch/uptime/" +
      encodeURIComponent(login) +
      "?offline_msg=__OFFLINE__";
    const response = await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        markSourceDown("decapi", response);
      }
      throw new Error("decapi " + response.status);
    }
    const text = (await response.text()).trim();
    if (text.includes("__OFFLINE__") || /is offline/i.test(text)) {
      return { live: false, uptime: null };
    }
    // Só é "ao vivo" se parecer tempo de live; texto de erro do
    // DecAPI (canal renomeado/banido) cai na fonte secundária.
    if (!/\d+\s*(second|minute|hour|day|segundo|minuto|hora|dia)/i.test(text)) {
      throw new Error("decapi resposta inesperada");
    }
    return { live: true, uptime: text };
  } catch (error) {
    return fetchLiveStatusIvr(login, error);
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchLiveStatusIvr(login, originalError) {
  if (sourceDown("ivr")) throw originalError || new Error("ivr em pausa");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(
      "https://api.ivr.fi/v2/twitch/user?login=" + encodeURIComponent(login),
      { cache: "no-store", signal: controller.signal }
    );
    if (response.status === 429 || response.status >= 500) {
      markSourceDown("ivr", response);
    }
    if (!response.ok) throw originalError || new Error("ivr " + response.status);
    const data = await response.json();
    const user = Array.isArray(data) ? data[0] : data;
    if (!user) throw new Error("canal não encontrado no ivr.fi");
    const stream = user.stream;
    return {
      live: !!stream,
      uptime: null,
      fallback: true,
      ...normalizeStreamMeta(stream),
    };
  } finally {
    clearTimeout(timeout);
  }
}
// Nome de exibição (com as maiúsculas que o canal usa) e avatar.
// Fonte principal: api.ivr.fi (API pública da comunidade); se falhar,
// tenta pelo menos o avatar no DecAPI. Cache de 7 dias por canal.
const PROFILE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function fetchProfile(channel) {
  try {
    if (sourceDown("ivr")) throw new Error("ivr em pausa");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    let response;
    try {
      response = await fetch(
        "https://api.ivr.fi/v2/twitch/user?login=" +
          encodeURIComponent(channel.login),
        { cache: "no-store", signal: controller.signal }
      );
    } finally { clearTimeout(timer); }
    if (response.status === 429 || response.status >= 500) {
      markSourceDown("ivr", response);
    }
    if (!response.ok) throw new Error("ivr " + response.status);
    const data = await response.json();
    const user = Array.isArray(data) ? data[0] : data;
    if (user) {
      const displayName =
        user.displayName || user.display_name || user.name || null;
      const avatarUrl =
        user.logo || user.profileImageURL || user.profile_image_url || null;
      if (displayName) channel.displayName = String(displayName);
      if (isTwitchCdnUrl(avatarUrl)) channel.avatarUrl = avatarUrl;
    }
  } catch {
    // segue pro fallback
  }
  if (!channel.avatarUrl) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      let response;
      try {
        response = await fetch(
          "https://decapi.me/twitch/avatar/" + encodeURIComponent(channel.login),
          { cache: "no-store", signal: controller.signal }
        );
      } finally { clearTimeout(timer); }
      if (!response.ok) throw new Error("decapi avatar");
      const text = (await response.text()).trim();
      if (isTwitchCdnUrl(text)) channel.avatarUrl = text;
    } catch {
      // sem avatar por enquanto; a interface usa a letra colorida
    }
  }
  // Cache negativo: sem dados, tenta de novo em ~1h, não a cada checagem.
  channel.profileFetchedAt =
    channel.displayName || channel.avatarUrl
      ? Date.now()
      : Date.now() - PROFILE_TTL_MS + 60 * 60 * 1000;
}

let profileRefreshBusy = false;
async function refreshProfiles(channels) {
  if (profileRefreshBusy) return false;
  const stale = channels
    .filter(
      (c) => !c.profileFetchedAt ||
        Date.now() - c.profileFetchedAt > PROFILE_TTL_MS
    )
    .sort((a, b) => (a.profileFetchedAt || 0) - (b.profileFetchedAt || 0));
  if (stale.length === 0) return false;
  profileRefreshBusy = true;
  try {
    await Promise.all(stale.slice(0, 5).map((c) => fetchProfile(c)));
  } finally { profileRefreshBusy = false; }
  return true;
}

async function setBadge(settings, channels) {
  if (!settings.enabled) {
    await chrome.action.setBadgeText({ text: "OFF" });
    await chrome.action.setBadgeBackgroundColor({ color: "#555555" });
    return;
  }
  const liveCount = channels.filter(
    (c) => c.enabled && c.lastLive && (c.failCount || 0) < 3
  ).length;
  await chrome.action.setBadgeText({
    text: liveCount > 0 ? String(liveCount) : "",
  });
  await chrome.action.setBadgeBackgroundColor({ color: "#e91916" });
}

// ---------- abas de lurk ----------

function channelUrl(login, { preload = false, mode = "lurk", chat = false, openChat = false } = {}) {
  return (
    "https://www.twitch.tv/" +
    encodeURIComponent(login) +
    "?lurkerino_ext=" +
    (mode === "main" ? "principal" : "lurk") +
    (preload ? "&lurkerino_preload=1" : "") +
    (chat ? "&lurkerino_chat=1" : "") +
    (openChat ? "&lurkerino_openchat=1" : "")
  );
}

// Mensagem automática no chat: fica guardada por aba até o content
// script daquela aba pedir (uma vez só, quando o chat carregar).
function chatMessageFor(channel, settings) {
  if (!["fill", "send"].includes(settings.chatMessageMode)) return null;
  const rawText = String(settings.chatMessageText || "").trim();
  const suggested = [
    "Oi, {canal}! Passando pra deixar o lurk 💜",
    "Hi, {canal}! Just dropping by to lurk 💜",
    "¡Hola, {canal}! Paso a dejar el lurk 💜",
  ];
  const text = (rawText && !suggested.includes(rawText)
    ? rawText : t("suggestedChatMessage"))
    .replace(/\{(?:canal|nome)\}/gi, displayNameOf(channel))
    .replace(/\{login\}/gi, channel.login)
    .trim();
  return text || null;
}

async function queueChatMessage(tabId, channel, settings) {
  const text = chatMessageFor(channel, settings);
  if (!text) return false;
  await queueChatText(tabId, channel.login, text, settings.chatMessageMode);
  return true;
}

async function queueChatText(tabId, login, text, mode, extra = {}) {
  await updateStorageObject("pendingChats", (pendingChats) => {
    pendingChats[tabId] = {
      login,
      text,
      mode,
      createdAt: Date.now(),
      ...extra,
    };
  });
}

async function findChannelTab(login, excludeTabId = null) {
  const tabs = await chrome.tabs.query({
    url: ["*://www.twitch.tv/" + login + "*", "*://twitch.tv/" + login + "*"],
  });
  return (
    tabs.find((tab) => {
      if (excludeTabId != null && tab.id === excludeTabId) return false;
      try {
        const url = new URL(tab.url);
        const pathname = url.pathname.toLowerCase();
        // Aceita /canal e /canal/chat (lurk manual com chat aberto),
        return pathname === "/" + login || pathname === "/" + login + "/chat";
      } catch {
        return false;
      }
    }) || null
  );
}

async function getMainWindow() {
  try {
    const win = await chrome.windows.getLastFocused({
      windowTypes: ["normal"],
    });
    if (win && win.state !== "minimized") return win;
  } catch {}
  try {
    const all = await chrome.windows.getAll({ windowTypes: ["normal"] });
    return all.find((w) => w.state !== "minimized") || all[0] || null;
  } catch {
    return null;
  }
}

function displayNameOf(channel) {
  return channel.displayName || channel.login;
}

function notifyLive(channel, preloading) {
  safeNotify("lurkerino-live-lurk-" + channel.login, {
    type: "basic",
    iconUrl: isTwitchCdnUrl(channel.avatarUrl) ? channel.avatarUrl : "icons/icon128.png",
    title: t("notifyLiveTitle", { name: displayNameOf(channel) }),
    message: preloading ? t("notifyPreloading") : t("notifyLurkOpened"),
    buttons: [{ title: t("goToTabButton") }],
  }, { login: channel.login });
}

// Modo notificação: avisa que a live tá online, sem abrir aba nenhuma.
function notifyOnly(channel, settings) {
  if (settings && !settings.notifications) return;
  if (isSuppressed(channel)) return;
  safeNotify("lurkerino-live-notify-" + channel.login, {
    type: "basic",
    iconUrl: isTwitchCdnUrl(channel.avatarUrl) ? channel.avatarUrl : "icons/icon128.png",
    title: t("notifyOnlyTitle", { name: displayNameOf(channel) }),
    message: t("notifyOnlyBody"),
    buttons: [{ title: t("watchButton") }, { title: t("openLurkButton") }],
  }, { login: channel.login });
}

// Abre a live numa janela pequena, visível (não minimizada, pra página e o
// player carregarem de verdade), mas atrás da janela principal: o navegador
// traz a janelinha pra frente ao criar, então logo em seguida trazemos a
// janela principal de volta pra frente dela. Quando o content.js avisa que
// carregou, movePendingTab() leva a aba pra janela principal.
// Fail-safe de mute (v3.6.1): o player só é desmutado/forçado depois de
// confirmar que a ABA está mutada (mutedInfo.muted === true). Se o mute
// falhar, tenta de novo; se continuar falhando, quem chamou não move a
// aba e fecha a janelinha com segurança — som vazando é o pior acidente.
const lastMuteFailLog = {};

// Aba recém-movida da janelinha pode disparar onActivated ao entrar na
// janela principal; isso não é o usuário assumindo a aba.
const recentlyMovedTabAt = new Map();

// Marca a aba de lurk como assumida pelo usuário (ativou, desmutou na
// mão, clicou nela, "Ir pra aba"): a partir daí a extensão não remuta,
// não mexe na qualidade, não fecha e não reprepara essa aba. Vale até
// a aba fechar ou a live acabar.
async function markTabAssumed(tabId, reason) {
  if (tabId == null) return false;
  await waitForCheck();
  let login = null;
  await updateChannels((channels) => {
    const channel = channels.find(
      (c) => c.tabId === tabId && c.openedByExt && c.mode === "lurk");
    if (!channel || channel.assumedTabId === tabId) return;
    channel.assumedTabId = tabId;
    login = channel.login;
  });
  if (!login) return false;
  logEvent("aba-assumida", { canal: login, motivo: reason });
  chrome.tabs.sendMessage(tabId, { type: "tabAssumed" }).catch(() => {});
  return true;
}

async function ensureTabMuted(tabId, login, context) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await chrome.tabs.update(tabId, { muted: true });
      const tab = await chrome.tabs.get(tabId);
      if (tab.mutedInfo && tab.mutedInfo.muted === true) return true;
    } catch {
      // aba pode ter fechado; tenta de novo abaixo
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, 300));
  }
  const now = Date.now();
  if (now - (lastMuteFailLog[login] || 0) > 60000) {
    lastMuteFailLog[login] = now;
    logEvent("mute-falhou", { canal: login, contexto: context });
    recordHistory("mute-falhou", login);
  }
  return false;
}

async function openInPreloadWindow(channel, settings, { chat = false, openChat = false } = {}) {
  const mainWindow = await getMainWindow();
  if (!mainWindow) return null;
  const mainWasFocused = !!mainWindow.focused;

  const width = 520;
  const height = 400;
  const createOptions = {
    url: channelUrl(channel.login, { preload: true, chat, openChat }),
    type: "normal",
    focused: false,
    state: "normal",
    width,
    height,
  };
  if (mainWindow.left != null && mainWindow.width != null) {
    createOptions.left = Math.max(
      0,
      mainWindow.left + mainWindow.width - width - 16
    );
    createOptions.top = Math.max(
      0,
      mainWindow.top + mainWindow.height - height - 16
    );
  }

  // Nasce sem foco e sem minimizar: visível pra carregar tudo, mas atrás.
  createOptions.focused = false;
  const smallWindow = await chrome.windows.create(createOptions);
  const tab = smallWindow.tabs && smallWindow.tabs[0];
  if (!tab) return null;

  // Volta pra janela principal imediatamente (a janelinha fica aberta,
  // sem minimizar, carregando atrás dela). Só faz isso se a janela
  // principal era a que estava em foco — se o usuário está no jogo/OBS,
  // focar o navegador roubaria o foco de lá.
  if (mainWasFocused || smallWindow.focused) {
    const focusMain = async () => {
      try {
        // Garante a janelinha aberta (não minimizada), atrás da principal.
        await chrome.windows.update(smallWindow.id, { state: "normal" });
        await chrome.windows.update(mainWindow.id, { focused: true });
      } catch {
        // Janela principal fechou no meio; segue sem ela.
      }
    };
    await focusMain();
    // Alguns navegadores trazem a janelinha pra frente com atraso;
    // devolve a principal pra frente de novo nos instantes seguintes.
    setTimeout(focusMain, 50);
    setTimeout(focusMain, 200);
    setTimeout(focusMain, 700);
    setTimeout(focusMain, 1500);
  }

  if (!(await ensureTabMuted(tab.id, channel.login, "janelinha"))) {
    // Sem mute confirmado: fecha a janelinha sem vazar som e não move.
    markAutoClosing(tab.id);
    try { await chrome.windows.remove(smallWindow.id); } catch {}
    return false;
  }
  await chrome.storage.local.set({
    pendingMove: {
      tabId: tab.id,
      login: channel.login,
      mainWindowId: mainWindow.id,
      smallWindowId: smallWindow.id,
      createdAt: Date.now(),
    },
  });
  channel.tabId = tab.id;
  channel.openedByExt = true;
  channel.wantsOpen = false;
  keepTabAwake(tab.id);

  // Rede de segurança: se o aviso de "tudo carregou" nunca chegar, move
  // a aba mesmo assim — 25s, ou 55s quando tem mensagem no chat pra
  // esperar enviar antes de mover.
  const moveDelay = chat ? 55000 : 25000;
  setTimeout(() => movePendingTab(tab.id), moveDelay);
  chrome.alarms.create("lurkerino-move-" + tab.id, {
    when: Date.now() + moveDelay,
  });
  return tab;
}

async function openDirectTab(channel, settings, { chat = false, openChat = false } = {}) {
  const mainWindow = await getMainWindow();
  const tab = await chrome.tabs.create({
    url: channelUrl(channel.login, { chat, openChat }),
    active: false,
    pinned: settings.pinTab,
    ...(mainWindow ? { windowId: mainWindow.id } : {}),
  });
  if (!(await ensureTabMuted(tab.id, channel.login, "aba-direta"))) {
    markAutoClosing(tab.id);
    try { await chrome.tabs.remove(tab.id); } catch {}
    return false;
  }
  channel.tabId = tab.id;
  channel.openedByExt = true;
  channel.wantsOpen = false;
  keepTabAwake(tab.id);
  return tab;
}

// Modo principal: aba ativa na janela principal, com som e qualidade
// automática, pra assistir de verdade assim que a live começa.
async function openMainTab(channel, { chat = false } = {}) {
  const mainWindow = await getMainWindow();
  const tab = await chrome.tabs.create({
    url: channelUrl(channel.login, { mode: "main", chat }),
    active: true,
    ...(mainWindow ? { windowId: mainWindow.id } : {}),
  });
  channel.tabId = tab.id;
  channel.openedByExt = true;
  channel.wantsOpen = false;
  try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
  return tab;
}

// BG-06: mute falhou na abertura automática — agenda nova tentativa
// com espera crescente e teto de 5 por live, em vez de perder o lurk
// em silêncio. Sucesso zera o contador.
function registerOpenResult(channel, result, manual = false) {
  if (!result) return;
  if (["existing", "main", "preloading", "opened"].includes(result.status)) {
    channel.muteFailCount = 0;
    channel.muteRetryAt = 0;
    return;
  }
  if (result.status !== "mute-failed" || manual) return;
  channel.muteFailCount = (channel.muteFailCount || 0) + 1;
  if (channel.muteFailCount >= 5) {
    channel.wantsOpen = false;
    channel.muteRetryAt = 0;
    logEvent("mute-retry-esgotado", { canal: channel.login });
  } else {
    const waits = [30, 60, 120, 240];
    channel.muteRetryAt =
      Date.now() + waits[channel.muteFailCount - 1] * 1000;
    channel.wantsOpen = true;
  }
}

// Tenta abrir o canal no modo dele. Lurk respeita fila da janelinha (uma
// por vez) e o limite de abas simultâneas; principal abre direto na
// frente. Muta o objeto channel; quem chama salva.
async function attemptOpen(channel, settings, channels, { manual = false } = {}) {
  const effectiveMode = channel.mode === "notify" ? "lurk" : channel.mode;
  const wantsChat =
    !manual &&
    channel.mode === "lurk" &&
    !!chatMessageFor(channel, settings) &&
    !(
      settings.chatMessageMode === "send" &&
      channel.lastChatMessageOk &&
      Date.now() - (channel.lastChatMessageAt || 0) < 24 * 60 * 60 * 1000
    );
  const existing = await findChannelTab(
    channel.login, manual ? null : channel.formerAssumedTabId);
  if (existing) {
    const wasOurs = channel.tabId === existing.id && channel.openedByExt;
    let markedOurs = false;
    try {
      markedOurs = new URL(existing.url).searchParams
        .get("lurkerino_ext") === "lurk";
    } catch {}
    channel.tabId = existing.id;
    channel.openedByExt = wasOurs || markedOurs;
    channel.wantsOpen = false;
    channel.formerAssumedTabId = null;
    // Aba de lurk ativa ou desmutada = usuário assistindo nela:
    // marca como assumida pra nunca remutar/repreparar.
    if (channel.openedByExt && effectiveMode === "lurk" &&
        (existing.active ||
         !(existing.mutedInfo && existing.mutedInfo.muted))) {
      const storedPending = await chrome.storage.local.get("pendingMove");
      if (!storedPending.pendingMove ||
          storedPending.pendingMove.tabId !== existing.id) {
        channel.assumedTabId = existing.id;
        // Avisa já, pra recompensa reler a config da aba assumida.
        chrome.tabs.sendMessage(existing.id, { type: "tabAssumed" })
          .catch(() => {});
      }
    }
    if (effectiveMode === "main") {
      // Principal quer assistir: traz a aba que já existe pra frente.
      await chrome.tabs.update(existing.id, { active: true, muted: false });
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    // Aba já aberta pelo usuário: não duplica nem manda mensagem nela.
    return { status: "existing", tabId: existing.id };
  }

  logEvent("abrir", { canal: channel.login, modo: effectiveMode, manual, chat: wantsChat });
  if (effectiveMode === "main") {
    const tab = await openMainTab(channel);
    channel.formerAssumedTabId = null;
    recordHistory("lurk", channel.login);
    return { status: "main", tabId: tab.id };
  }

  if (!manual && settings.maxTabs > 0) {
    const openCount = channels.filter(
      (c) => c.tabId != null && c.mode === "lurk"
    ).length;
    if (openCount >= settings.maxTabs) {
      channel.wantsOpen = true;
      return { status: "limit" };
    }
  }

  if (settings.preloadWindow) {
    const stored = await chrome.storage.local.get([
      "pendingMove",
      "preloadQueue",
    ]);
    if (stored.pendingMove) {
      const queue = stored.preloadQueue || [];
      if (!queue.some((item) => item.login === channel.login)) {
        queue.push({ login: channel.login, manual });
        await chrome.storage.local.set({ preloadQueue: queue });
      }
      channel.wantsOpen = true;
      return { status: "queued" };
    }
    const tab = await openInPreloadWindow(channel, settings, { chat: wantsChat, openChat: manual });
    if (tab === false) return { status: "mute-failed" };
    if (tab) {
      channel.formerAssumedTabId = null;
      if (wantsChat) await queueChatMessage(tab.id, channel, settings);
      recordHistory("lurk", channel.login);
      if (!manual && settings.notifications) notifyLive(channel, true);
      return { status: "preloading", tabId: tab.id };
    }
    // Sem janela principal utilizável: cai pro caminho direto.
  }

  const tab = await openDirectTab(channel, settings, { chat: wantsChat, openChat: manual });
  if (tab === false) return { status: "mute-failed" };
  channel.formerAssumedTabId = null;
  if (wantsChat) await queueChatMessage(tab.id, channel, settings);
  recordHistory("lurk", channel.login);
  if (!manual && settings.notifications) notifyLive(channel, false);
  return { status: "opened", tabId: tab.id };
}

// Depois que uma aba sai da janelinha, abre o próximo canal da fila.
async function processQueue() {
  return withOpenLock(async () => {
    const data = await getData();
    const queue = [...data.preloadQueue];
    while (queue.length > 0) {
      const next = queue.shift();
      const channel = data.channels.find((c) => c.login === next.login);
      if (!channel || !channel.enabled || channel.tabId != null) continue;
      if (!next.manual) {
        if (!data.settings.enabled || channel.mode !== "lurk" ||
            channel.lastLive !== true || isSuppressed(channel)) {
          channel.wantsOpen = channel.lastLive === true;
          continue;
        }
        if (inQuietHours(data.settings)) {
          channel.wantsOpen = true;
          continue;
        }
        if (data.settings.deferOnFullscreen &&
            (await isBrowserFullscreen())) {
          channel.wantsOpen = true;
          await enqueueDeferred(channel.login);
          continue;
        }
      }
      await chrome.storage.local.set({ preloadQueue: queue });
      const result = await attemptOpen(channel, data.settings, data.channels, {
        manual: next.manual,
      });
      registerOpenResult(channel, result, next.manual);
      await saveChannels(data.channels);
      if (result.status === "limit") return;
      if (["preloading", "opened", "main"].includes(result.status)) return;
      // existing/mute-failed: tenta o próximo da fila.
    }
    await chrome.storage.local.set({ preloadQueue: [] });
    await saveChannels(data.channels);
  });
}

// Move a aba pré-carregada pra janela principal, sem ativar ela lá.
const movingTabIds = new Set();
async function movePendingTab(tabId, { fromCheck = false } = {}) {
  if (movingTabIds.has(tabId)) return false;
  movingTabIds.add(tabId);
  try {
    return await movePendingTabInner(tabId, { fromCheck });
  } finally {
    movingTabIds.delete(tabId);
    chrome.alarms.clear("lurkerino-move-" + tabId).catch(() => {});
  }
}
async function movePendingTabInner(tabId, { fromCheck = false } = {}) {
  if (!fromCheck && activeCheck) {
    try {
      await activeCheck;
    } catch {
      // segue mesmo assim
    }
  }
  const stored = await chrome.storage.local.get("pendingMove");
  const pending = stored.pendingMove;
  if (!pending || pending.tabId !== tabId) return false;
  await chrome.storage.local.set({ pendingMove: null });

  const data = await getData();
  let moved = false;
  // Usuário assumiu a aba ainda na janelinha (clicou/desmutou nela):
  // não move, não remuta — a aba é dele agora.
  const assumedChannel = data.channels.find(
    (c) => c.login === pending.login && isUserAssumedTab(c, tabId));
  if (assumedChannel) {
    logEvent("mover-aba", { canal: pending.login, ok: false, motivo: "assumida" });
    await processQueue();
    return false;
  }
  // Fail-safe: sem mute da aba confirmado, não move pra janela principal;
  // fecha a janelinha com segurança (sem som vazando).
  if (!(await ensureTabMuted(tabId, pending.login, "antes-de-mover"))) {
    markAutoClosing(tabId);
    try { await chrome.tabs.remove(tabId); } catch {}
    const ch = data.channels.find((c) => c.login === pending.login);
    if (ch && ch.tabId === tabId) {
      ch.tabId = null; ch.openedByExt = false; ch.wantsOpen = false;
      await saveChannels(data.channels);
    }
    try {
      const leftovers = await chrome.tabs.query({ windowId: pending.smallWindowId });
      if (leftovers.length === 0) await chrome.windows.remove(pending.smallWindowId);
    } catch {}
    await processQueue();
    return false;
  }
  try {
    const tab = await chrome.tabs.get(tabId);
    try {
      await chrome.windows.get(pending.mainWindowId);
    } catch {
      const fallback = await getMainWindow();
      if (!fallback || fallback.id === pending.smallWindowId) {
        markAutoClosing(tabId);
        try { await chrome.tabs.remove(tabId); } catch {}
        const ch = data.channels.find((c) => c.login === pending.login);
        if (ch && ch.tabId === tabId) {
          ch.tabId = null; ch.openedByExt = false; ch.wantsOpen = true;
          await saveChannels(data.channels);
        }
        await processQueue();
        return false;
      }
      pending.mainWindowId = fallback.id;
    }
    if (tab.windowId !== pending.mainWindowId) {
      const [activeInMain] = await chrome.tabs.query({
        windowId: pending.mainWindowId,
        active: true,
      });
      await chrome.tabs.move(tabId, {
        windowId: pending.mainWindowId,
        index: -1,
      });
      // Confere o mute de novo depois de mover; se falhar, fecha a aba
      // em vez de deixar som vazando na janela principal.
      if (!(await ensureTabMuted(tabId, pending.login, "depois-de-mover"))) {
        markAutoClosing(tabId);
        try { await chrome.tabs.remove(tabId); } catch {}
        const ch = data.channels.find((c) => c.login === pending.login);
        if (ch && ch.tabId === tabId) {
          ch.tabId = null; ch.openedByExt = false; ch.wantsOpen = false;
          await saveChannels(data.channels);
        }
        throw new Error("mute-falhou-depois-de-mover");
      }
      moved = true;
      recentlyMovedTabAt.set(tabId, Date.now());
      if (data.settings.pinTab) {
        await chrome.tabs.update(tabId, { pinned: true }).catch(() => {});
      }
      if (activeInMain && activeInMain.id !== tabId) {
        await chrome.tabs.update(activeInMain.id, { active: true })
          .catch(() => {});
      }
    }
    moved = true;
  } catch {
    moved = false; // aba ou janela principal já não existe; deixa como está
  }
  logEvent("mover-aba", { canal: pending.login, ok: moved });
  if (moved) {
    // Modo "só preencher": confirma que a mensagem continua na caixa
    // depois que a aba entrou na janela principal (e de novo em 3s).
    const ensureFill = () =>
      chrome.tabs
        .sendMessage(tabId, { type: "ensureChatFilled", login: pending.login })
        .catch(() => {});
    ensureFill();
    setTimeout(ensureFill, 3000);
    const forceAudio = () =>
      chrome.tabs
        .sendMessage(tabId, { type: "forcePlayerAudio", login: pending.login })
        .catch(() => {});
    forceAudio();
    setTimeout(forceAudio, 2000);
  }

  try {
    const leftovers = await chrome.tabs.query({
      windowId: pending.smallWindowId,
    });
    if (leftovers.length === 0) {
      await chrome.windows.remove(pending.smallWindowId);
    }
  } catch {
    // Janela já fechada.
  }

  await processQueue();
  return moved;
}

// ---------- fullscreen: fila de aberturas adiadas ----------
//
// Sem invadir nada: a extensão só pergunta ao navegador se alguma janela
// dele está em tela cheia (vídeo/jogo dentro do navegador). Não lê outras
// abas, não coleta dados e não pede permissão nova. Jogo fora do
// navegador ela não tem como ver — isso exigiria um programa instalado
// no PC, que a gente não quer.

async function isBrowserFullscreen() {
  try {
    const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
    return windows.some((win) => win.state === "fullscreen");
  } catch {
    return false;
  }
}

async function enqueueDeferred(login, attempts = 0) {
  const stored = await chrome.storage.local.get("deferredQueue");
  const queue = stored.deferredQueue || [];
  if (!queue.some((item) => item.login === login)) {
    queue.push({ login, queuedAt: Date.now(), attempts });
    await chrome.storage.local.set({ deferredQueue: queue });
  }
  ensureDeferredWatcher();
}

async function removeDeferred(login) {
  const stored = await chrome.storage.local.get("deferredQueue");
  const queue = (stored.deferredQueue || []).filter(
    (item) => item.login !== login
  );
  await chrome.storage.local.set({ deferredQueue: queue });
}

let deferredTimer = null;
let deferredBusy = false;

// Enquanto houver abertura adiada, confere a cada 2s se já saiu do
// fullscreen; saiu, dispara uma por vez, com um respiro entre elas.
function ensureDeferredWatcher() {
  if (deferredTimer || deferredBusy) return;
  const tick = async () => {
    deferredTimer = null;
    try {
      const stored = await chrome.storage.local.get("deferredQueue");
      let queue = stored.deferredQueue || [];
      const cutoff = Date.now() - 2 * 60 * 60 * 1000;
      const fresh = queue.filter((i) => (i.queuedAt || 0) > cutoff);
      if (fresh.length !== queue.length) {
        queue = fresh;
        await chrome.storage.local.set({ deferredQueue: queue });
      }
      if (queue.length === 0) return;
      const data = await getData();
      if (!data.settings.deferOnFullscreen || !(await isBrowserFullscreen())) {
        deferredBusy = true;
        try { await dispatchDeferred(); } finally { deferredBusy = false; }
        deferredTimer = setTimeout(tick, 2500);
      } else {
        deferredTimer = setTimeout(tick, 2000);
      }
    } catch {
      deferredTimer = setTimeout(tick, 5000);
    }
  };
  deferredTimer = setTimeout(tick, 2000);
}

async function dispatchDeferred() {
  await waitForCheck();
  const stored = await chrome.storage.local.get("deferredQueue");
  const queue = [...(stored.deferredQueue || [])];
  const next = queue.shift();
  if (!next) return;
  await chrome.storage.local.set({ deferredQueue: queue });

  const data = await getData();
  const channel = data.channels.find((c) => c.login === next.login);
  if (!channel || !channel.enabled || isSuppressed(channel)) return;
  if (inQuietHours(data.settings)) {
    channel.wantsOpen = true;
    await saveChannels(data.channels);
    return;
  }
  // Confere se a live ainda tá rolando antes de abrir/notificar.
  let status;
  try {
    status = await fetchLiveStatus(channel.login);
  } catch {
    channel.failCount = (channel.failCount || 0) + 1;
    channel.wantsOpen = true;
    await saveChannels(data.channels);
    if ((next.attempts || 0) < 5) {
      await enqueueDeferred(channel.login, (next.attempts || 0) + 1);
    }
    return;
  }
  channel.lastLive = status.live;
  channel.lastUptime = status.uptime;
  channel.lastCheck = Date.now();
  if (!status.live) {
    channel.wantsOpen = false;
    channel.muteFailCount = 0;
    channel.muteRetryAt = 0;
    await saveChannels(data.channels);
    return;
  }
  if (channel.mode === "notify") {
    notifyOnly(channel, data.settings);
    channel.wantsOpen = false;
  } else if (channel.tabId == null) {
    if (Date.now() < (channel.muteRetryAt || 0)) {
      channel.wantsOpen = true; // BG-06: esperando o backoff do mute
    } else {
      const result = await withOpenLock(() =>
        attemptOpen(channel, data.settings, data.channels));
      registerOpenResult(channel, result);
      if (result.status === "limit") channel.wantsOpen = true;
    }
  } else {
    channel.wantsOpen = false;
  }
  await saveChannels(data.channels);
  await setBadge(data.settings, data.channels);
}

// ---------- verificação periódica ----------

async function verifyTabs(channels, pendingMove = null) {
  for (const channel of channels) {
    if (channel.tabId == null) continue;
    let tab = null;
    try {
      tab = await chrome.tabs.get(channel.tabId);
      const pathname = new URL(tab.url).pathname.toLowerCase();
      if (
        pathname !== "/" + channel.login &&
        pathname !== "/" + channel.login + "/chat"
      ) {
        throw new Error("navigated");
      }
    } catch {
      channel.tabId = null;
      channel.openedByExt = false;
      channel.assumedTabId = null;
      tab = null;
    }
    if (!tab || !channel.openedByExt || channel.mode !== "lurk") continue;
    const inPreload = pendingMove && pendingMove.tabId === tab.id;
    // Aba ativa fora da janelinha, ou desmutada pelo próprio usuário
    // (mutedInfo.reason === "user"): ele assumiu a aba pra assistir.
    // Marca e nunca remuta/reprepara (era o bug: a checagem periódica
    // remutava a aba que ele tinha desmutado pra assistir).
    if (!inPreload && (tab.active ||
        (tab.mutedInfo && !tab.mutedInfo.muted &&
         tab.mutedInfo.reason === "user"))) {
      if (channel.assumedTabId !== tab.id) {
        channel.assumedTabId = tab.id;
        logEvent("aba-assumida", { canal: channel.login, motivo: "verify-tabs" });
        chrome.tabs.sendMessage(tab.id, { type: "tabAssumed" }).catch(() => {});
      }
      continue;
    }
    if (!inPreload && shouldRemuteLurkTab(channel, tab)) {
      await ensureTabMuted(channel.tabId, channel.login, "verify-tabs");
    }
  }
}

async function checkLiveInner() {
  const checkStarted = Date.now();
  let data = await getData();
  const { settings } = data;
  let { channels } = data;

  ensureDeferredWatcher();
  await updateStorageObject("pendingChats", (pendingChats) => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [tabId, pending] of Object.entries(pendingChats)) {
      if (!pending || (pending.createdAt || 0) < cutoff) {
        delete pendingChats[tabId];
      }
    }
  });
  if (!settings.enabled) {
    await setBadge(settings, channels);
    return publicState(data);
  }

  // Aba presa na janelinha há mais de 1 minuto: move agora.
  if (data.pendingMove && Date.now() - data.pendingMove.createdAt > 90000) {
    await movePendingTab(data.pendingMove.tabId, { fromCheck: true });
    data = await getData();
    channels = data.channels;
  }

  await verifyTabs(channels, data.pendingMove);

  // Busca o status dos canais ativos com pool de 8: rápido sem
  // rajada de dezenas de consultas simultâneas nos serviços.
  const enabled = channels.filter((c) => {
    if (!c.enabled) return false;
    // Backoff: serviço caindo não merece martelada a cada checagem.
    // Conta da última TENTATIVA (lastAttempt), não do último sucesso
    // (lastCheck): com lastCheck antigo a espera já tinha passado e
    // o backoff nunca segurava nada.
    if ((c.retryAfterUntil || 0) > Date.now()) return false;
    const lastAttempt = c.lastAttempt || c.lastCheck;
    if ((c.failCount || 0) >= 5 && lastAttempt) {
      const wait = Math.min(30 * 60 * 1000, settings.checkIntervalSec * 1000 * 2 ** Math.min(6, c.failCount - 4));
      if (Date.now() - lastAttempt < wait) return false;
    }
    return true;
  });
  const results = new Map();
  {
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(8, enabled.length) },
      async () => {
        while (cursor < enabled.length) {
          const channel = enabled[cursor++];
          channel.lastAttempt = Date.now();
          try {
            const status = await fetchLiveStatus(channel.login);
            channel.failCount = 0;
            channel.lastOkCheck = Date.now();
            results.set(channel.login, status);
          } catch (error) {
            channel.failCount = (channel.failCount || 0) + 1;
            if (error && error.retryAfterMs) {
              channel.retryAfterUntil = Date.now() + error.retryAfterMs;
            }
            results.set(channel.login, null);
          }
        }
      }
    );
    await Promise.all(workers);
  }

  const toOpen = [];
  const toNotify = [];
  for (const channel of enabled) {
    const result = results.get(channel.login);
    if (!result) continue;
    const wasLive = channel.lastLive;
    channel.lastLive = result.live;
    channel.lastUptime = result.uptime;
    if (!result.live || wasLive !== true) {
      channel.streamGame = null;
      channel.streamTitle = null;
      channel.streamViewers = null;
      channel.streamMetaAt = 0;
    }
    if (result.game !== undefined && result.game !== null) channel.streamGame = result.game;
    if (result.title !== undefined && result.title !== null) channel.streamTitle = result.title;
    if (result.viewers !== undefined && result.viewers !== null) channel.streamViewers = result.viewers;
    if (result.live && (result.game || result.title || result.viewers != null)) {
      channel.streamMetaAt = Date.now();
    }
    channel.lastCheck = Date.now();

    if (result.live && wasLive !== true) {
      recordHistory("live", channel.login);
    }
    if (!result.live && wasLive === true) recordHistory("offline", channel.login);
    if (result.live) {
      if (isSuppressed(channel)) {
        // Fica pendente: quando a supressão expirar (meia-noite) com
        // a live ainda no ar, abre/notifica na checagem seguinte.
        if (channel.tabId == null) channel.wantsOpen = true;
      } else if (channel.mode === "notify") {
        if (wasLive !== true || channel.wantsOpen) toNotify.push(channel);
        channel.wantsOpen = false;
      } else if (
        (wasLive !== true || channel.wantsOpen) &&
        channel.tabId == null
      ) {
        if (Date.now() < (channel.muteRetryAt || 0)) {
          channel.wantsOpen = true; // BG-06: backoff do mute
        } else {
          toOpen.push(channel);
        }
      }
    } else if (wasLive === true) {
      channel.wantsOpen = false;
      channel.muteFailCount = 0;
      channel.muteRetryAt = 0;
      const stored = await chrome.storage.local.get("preloadQueue");
      const queue = (stored.preloadQueue || []).filter(
        (item) => item.login !== channel.login
      );
      await chrome.storage.local.set({ preloadQueue: queue });
      if (channel.tabId != null && isUserAssumedTab(channel, channel.tabId)) {
        // Live acabou na aba que o usuário assumiu: não fecha a aba
        // dele; ela vira aba normal e o próximo lurk abre outra
        // (BG-01: soltar o tabId e lembrar a aba pra não readotar).
        channel.formerAssumedTabId = channel.tabId;
        chrome.tabs.sendMessage(channel.tabId, {
          type: "rewardsConfigChanged",
        }).catch(() => {});
        channel.tabId = null;
        channel.openedByExt = false;
        channel.assumedTabId = null;
      } else if (settings.closeOnOffline && channel.openedByExt && channel.tabId != null) {
        markAutoClosing(channel.tabId);
        try {
          await chrome.tabs.remove(channel.tabId);
        } catch {
          // já fechada
        }
        channel.tabId = null;
        channel.openedByExt = false;
        channel.assumedTabId = null;
      }
    }
  }
  await saveChannels(channels);

  // Mensagem automática de novo depois de 1 dia, se a aba de lurk
  // continua aberta e a live rolando. Só modo 👀 Lurk.
  if (settings.chatMessageMode === "send") {
    for (const channel of channels) {
      if (
        channel.mode === "lurk" &&
        channel.enabled &&
        channel.lastLive &&
        channel.tabId != null &&
        channel.openedByExt &&
        !isUserAssumedTab(channel, channel.tabId) &&
        channel.lastChatMessageOk === true &&
        Date.now() - (channel.lastChatMessageAt || 0) >= 24 * 60 * 60 * 1000 &&
        Date.now() - (channel.lastChatResendAttemptAt || 0) >= 30 * 60 * 1000
      ) {
        const text = chatMessageFor(channel, settings);
        if (text) {
          channel.lastChatResendAttemptAt = Date.now();
          chrome.tabs
            .sendMessage(channel.tabId, {
              type: "sendChatNow", text, login: channel.login,
            })
            .catch(() => {});
        }
      }
    }
    await saveChannels(channels);
  }

  // Cartão rico sem depender do fallback: metadado do ivr.fi só pros
  // canais ao vivo e só quando está velho (>5 min), no máximo 8.
  const metaStale = channels
    .filter(
      (c) => c.enabled && c.lastLive && (c.failCount || 0) < 3 &&
        Date.now() - (c.streamMetaAt || 0) > 5 * 60 * 1000
    )
    .sort((a, b) => (a.streamMetaAt || 0) - (b.streamMetaAt || 0))
    .slice(0, 8);
  if (metaStale.length > 0) {
    const metas = await Promise.all(
      metaStale.map(async (c) => [c.login, await fetchStreamMetadata(c.login)])
    );
    await updateChannels((freshChannels) => {
      for (const [login, meta] of metas) {
        const target = freshChannels.find((c) => c.login === login);
        if (!target) continue;
        // Marca a tentativa mesmo sem metadado: não martela a cada checagem.
        target.streamMetaAt = Date.now();
        if (meta && target.lastLive) {
          target.streamGame = meta.game;
          target.streamTitle = meta.title;
          target.streamViewers = meta.viewers;
        }
      }
    });
    const refreshed = await getData();
    channels = refreshed.channels;
    data = refreshed;
  }

  // Prioridade: favoritos abrem primeiro.
  for (let i = 0; i < toOpen.length; i++) {
    toOpen[i] = channels.find((c) => c.login === toOpen[i].login) || toOpen[i];
  }
  for (let i = 0; i < toNotify.length; i++) {
    toNotify[i] = channels.find((c) => c.login === toNotify[i].login) || toNotify[i];
  }
  toOpen.sort((a, b) => (b.favorite === true) - (a.favorite === true));
  // Horário de silêncio: não abre nem notifica; tenta de novo depois.
  if (inQuietHours(settings) && (toOpen.length > 0 || toNotify.length > 0)) {
    for (const channel of [...toOpen, ...toNotify]) channel.wantsOpen = true;
    logEvent("horario-silencio", { adiados: toOpen.length + toNotify.length });
    toOpen.length = 0;
    toNotify.length = 0;
    await saveChannels(channels);
  }
  const defer =
    settings.deferOnFullscreen &&
    (toOpen.length > 0 || toNotify.length > 0) &&
    (await isBrowserFullscreen());
  if (defer) {
    // Algo em tela cheia: guarda na fila e dispara quando sair.
    for (const channel of [...toNotify, ...toOpen]) {
      channel.wantsOpen = true;
      await enqueueDeferred(channel.login);
    }
  } else {
    for (const channel of toNotify) notifyOnly(channel, settings);
    for (const channel of toOpen) {
      try {
        const result = await withOpenLock(() =>
          attemptOpen(channel, settings, channels));
        registerOpenResult(channel, result);
        if (result.status === "limit") channel.wantsOpen = true;
      } catch (error) {
        logEvent("abrir-falhou", {
          canal: channel.login, erro: String(error),
        });
        channel.wantsOpen = true;
      }
      await saveChannels(channels);
    }
  }
  await saveChannels(channels);
  await setBadge(settings, channels);
  // Perfis em segundo plano: não seguram a checagem. Ao terminar,
  // aplica só nome/avatar sobre o estado fresco — nunca grava o
  // array antigo por cima (ressuscitaria canal removido).
  const profileSnapshot = channels.map((c) => ({ ...c }));
  refreshProfiles(profileSnapshot)
    .then(async (changed) => {
      if (!changed) return;
      await updateChannels((freshChannels) => {
        for (const snap of profileSnapshot) {
          const target = freshChannels.find((c) => c.login === snap.login);
          if (!target) continue;
          if (snap.displayName) target.displayName = snap.displayName;
          if (snap.avatarUrl) target.avatarUrl = snap.avatarUrl;
          if (snap.profileFetchedAt) target.profileFetchedAt = snap.profileFetchedAt;
        }
      });
    })
    .catch(() => {});
  checkCounter += 1;
  const shouldLog =
    diagnosticCache &&
    (Date.now() - checkStarted > 5000 || checkCounter % 10 === 0);
  if (shouldLog) {
    const [storageBytes, allTabs, allWindows] = await Promise.all([
      chrome.storage.local.getBytesInUse
        ? chrome.storage.local.getBytesInUse(null).catch(() => 0)
        : Promise.resolve(0),
      chrome.tabs.query({}).catch(() => []),
      chrome.windows.getAll().catch(() => []),
    ]);
    logEvent("check", {
    ms: Date.now() - checkStarted,
    canais: channels.length,
    consultasRede: enabled.length,
    falhas: channels.filter((c) => (c.failCount || 0) > 0).length,
    aoVivo: channels.filter((c) => c.lastLive).length,
    abasLurk: channels.filter((c) => c.tabId != null).length,
    abasTotal: allTabs.length,
    janelas: allWindows.length,
    armazenamentoKB: Math.round(storageBytes / 1024),
    adiadoFullscreen: defer,
    });
  }

  return publicState(await getData());
}

function checkLive() {
  if (!activeCheck) {
    activeCheck = checkLiveInner().finally(() => {
      activeCheck = null;
    });
  }
  // Quem chamou não fica preso se a rede travar: em 60s devolve o
  // estado atual; a checagem continua em segundo plano e o
  // activeCheck segue segurando concorrência até ela terminar.
  return Promise.race([
    activeCheck,
    new Promise((resolve) =>
      setTimeout(async () => resolve(publicState(await getData())), 60000)
    ),
  ]);
}

// O alarme do Chrome não acorda mais rápido que 30s. Pra intervalos
// menores, um timer interno checa no ritmo pedido e o alarme de 30s
// fica de rede de segurança pra reacordar a extensão se ela dormir.
let fastTimer = null;
let lastFastInterval = null;

function scheduleFastChecks(intervalSec) {
  if (lastFastInterval === intervalSec && fastTimer) return;
  lastFastInterval = intervalSec;
  clearTimeout(fastTimer);
  fastTimer = null;
  if (intervalSec >= 30) return;
  const tick = async () => {
    fastTimer = null;
    try {
      await checkLive();
      const data = await getData();
      lastFastInterval = data.settings.checkIntervalSec;
      if (data.settings.checkIntervalSec < 30) {
        fastTimer = setTimeout(tick, data.settings.checkIntervalSec * 1000);
      }
    } catch {
      fastTimer = setTimeout(tick, 30000);
    }
  };
  fastTimer = setTimeout(tick, intervalSec * 1000);
}

async function ensureAlarm(settings) {
  if (!settings) settings = (await getData()).settings;
  const intervalSec = clampInterval(settings.checkIntervalSec);
  const desiredPeriod = Math.max(30, intervalSec) / 60;
  const existingAlarm = await chrome.alarms.get(ALARM_NAME);
  if (!existingAlarm || existingAlarm.periodInMinutes !== desiredPeriod) {
    await chrome.alarms.create(ALARM_NAME, {
      periodInMinutes: desiredPeriod,
    });
  }
  scheduleFastChecks(intervalSec);
}

// ---------- recompensas: baú de pontos + Drops (v3.7.0) ----------
// Opt-in, desligado por padrão. O content script detecta/clica; só o
// service worker escreve histórico/estado (fila serial, idempotente).
// Sem GraphQL privado, sem tokens/cookies, sem evasão de detecção.
// v3.7.4: vale em qualquer aba da Twitch (manual/assumida/fora da
// lista) conforme global + exceção por canal; Drop expirado ou
// pedindo vincular conta vira ignorado persistente (nunca mais
// tenta, não é pendente/falha e não notifica).

const REWARDS_SCAN_ALARM = "lurkerino-rewards-scan";
const REWARDS_INVENTORY_ALARM = "lurkerino-rewards-inventory";
let rewardsQueue = Promise.resolve();
let inventoryScanRunning = false;
const rewardNotifyAt = {}; // agrupamento de notificações por tipo

function keepTabAwake(tabId) {
  // Aba de lurk não deve ser descartada/hibernada pelo navegador,
  // senão o chat (e o baú) param de existir.
  try {
    chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
  } catch {}
}

async function loadRewardsSummary() {
  const stored = await chrome.storage.local.get([
    "rewardsHistory", "rewardsState",
  ]);
  const history = Array.isArray(stored.rewardsHistory)
    ? stored.rewardsHistory : [];
  const state = stored.rewardsState || {};
  const ignored = activeIgnoredDropKeys(state);
  return {
    totalsToday: rewardHistoryTotals(history),
    history: history.slice(-30).reverse(),
    lastBonusDetectedAt: state.lastBonusDetectedAt || null,
    lastInventoryScanAt: state.lastInventoryScanAt || null,
    progress: Array.isArray(state.progress) ? state.progress : [],
    pendingDrops: (Array.isArray(state.pendingDrops)
      ? state.pendingDrops : [])
      .filter((drop) => !drop || !ignored.has(drop.ignoreKey)),
    ignoredDrops: ignored.size,
  };
}

function updateRewardsState(mutator) {
  const run = async () => {
    const stored = await chrome.storage.local.get("rewardsState");
    const state = stored.rewardsState || {};
    const result = await mutator(state);
    await chrome.storage.local.set({ rewardsState: state });
    return result;
  };
  rewardsQueue = rewardsQueue.then(run, run);
  return rewardsQueue;
}

// Ignorados persistentes (v3.7.4): Drop expirado/indisponível é
// permanente; vincular conta tem backoff de 7 dias (se ele vincular,
// volta a tentar); modal desconhecido, 24h. Fica em
// rewardsState.ignoredDrops = { chave: { motivo, at, until } }.
const IGNORED_DROP_BACKOFF_MS = {
  expirado: null, // permanente
  conectar: 7 * 24 * 60 * 60 * 1000,
  "modal-desconhecido": 24 * 60 * 60 * 1000,
};
function activeIgnoredDropKeys(state, now = Date.now()) {
  const ignored = (state && state.ignoredDrops) || {};
  const keys = new Set();
  for (const [key, entry] of Object.entries(ignored)) {
    if (ignoredDropActive(entry, now)) keys.add(key);
  }
  return keys;
}
async function rememberIgnoredDrop(key, motivo, campaign = null) {
  if (!key || !/^[a-z0-9-]{3,80}$/i.test(key)) return false;
  if (!(motivo in IGNORED_DROP_BACKOFF_MS)) return false;
  await updateRewardsState((state) => {
    if (!state.ignoredDrops || typeof state.ignoredDrops !== "object") {
      state.ignoredDrops = {};
    }
    const backoff = IGNORED_DROP_BACKOFF_MS[motivo];
    state.ignoredDrops[key] = {
      motivo, at: Date.now(),
      until: backoff == null ? null : Date.now() + backoff,
    };
    // Poda: backoff vencido sai; teto de 300 (mais antigos fora,
    // permanentes por último).
    const now = Date.now();
    for (const [k, entry] of Object.entries(state.ignoredDrops)) {
      if (!ignoredDropActive(entry, now)) delete state.ignoredDrops[k];
    }
    const entries = Object.entries(state.ignoredDrops)
      .sort((a, b) => (a[1].until == null) - (b[1].until == null) ||
        (a[1].at || 0) - (b[1].at || 0));
    while (entries.length > 300) {
      delete state.ignoredDrops[entries.shift()[0]];
    }
    // Sai dos pendentes na hora (não espera a próxima varredura).
    if (Array.isArray(state.pendingDrops)) {
      state.pendingDrops = state.pendingDrops.filter((drop) =>
        drop && drop.ignoreKey !== key &&
        (!campaign || drop.campaign !== campaign));
    }
  });
  return true;
}

// Histórico idempotente: mesmo attemptId nunca entra duas vezes
// (content pode reportar de novo se o SW dormir no meio).
function recordReward(entry) {
  const run = async () => {
    const stored = await chrome.storage.local.get("rewardsHistory");
    const history = Array.isArray(stored.rewardsHistory)
      ? stored.rewardsHistory : [];
    if (entry.attemptId &&
        history.some((e) => e.attemptId === entry.attemptId)) return false;
    history.push({
      at: Date.now(),
      kind: entry.kind,
      login: entry.login || null,
      campaign: entry.campaign ? String(entry.campaign).slice(0, 120) : null,
      ok: entry.ok === true,
      source: entry.source || "live",
      reason: entry.reason ? String(entry.reason).slice(0, 40) : null,
      attemptId: entry.attemptId || null,
    });
    await chrome.storage.local.set({
      rewardsHistory: history.slice(-500),
    });
    return true;
  };
  rewardsQueue = rewardsQueue.then(run, run);
  return rewardsQueue;
}

function notifyReward(kind, title, message) {
  // Agrupado: no máximo 1 aviso de cada tipo a cada 10 min.
  const now = Date.now();
  if (now - (rewardNotifyAt[kind] || 0) < 10 * 60 * 1000) return;
  rewardNotifyAt[kind] = now;
  safeNotify("lurkerino-reward-" + kind, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title,
    message,
  });
}

// Login do canal a partir da URL da aba (null fora de página de
// canal: inventário, diretório etc.).
function loginFromTabUrl(url) {
  try {
    const first = new URL(url).pathname.split("/")[1] || "";
    const { valid } = parseLogins(first);
    return valid[0] || null;
  } catch { return null; }
}

async function rewardsConfigForTab(tabId, login) {
  const data = await getData();
  const settings = data.settings;
  // Canal fora da lista = channel null = segue o global. Aba
  // manual/assumida/gerenciada não muda a recompensa (v3.7.4);
  // exceção "off" bloqueia, "on" força, pausa geral manda.
  const channel = data.channels.find((c) => c.login === login) || null;
  const managed = !!(channel && channel.tabId === tabId &&
    channel.openedByExt);
  const assumed = !!(channel && isUserAssumedTab(channel, tabId));
  const stored = await chrome.storage.local.get("rewardsState");
  return {
    login,
    managed,
    assumed,
    bonus: rewardEnabledForChannel(settings, channel, "bonus", assumed),
    drops: rewardEnabledForChannel(settings, channel, "drops", assumed),
    inventory: rewardEnabledForChannel(settings, null, "inventory"),
    paused: settings.rewardsPaused === true,
    ignoredDrops: [...activeIgnoredDropKeys(stored.rewardsState || {})],
  };
}

// Avisa TODAS as abas da Twitch pra reler a config de recompensas
// (manual/assumida/fora da lista incluídas — v3.7.4).
async function broadcastRewardsConfigChanged() {
  const tabs = await chrome.tabs.query({
    url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
  }).catch(() => []);
  for (const tab of tabs.slice(0, 50)) {
    chrome.tabs.sendMessage(tab.id, {
      type: "rewardsConfigChanged",
    }).catch(() => {});
  }
}

async function ensureRewardsAlarms(settings) {
  const data = await getData();
  if (!settings) settings = data.settings;
  // Exceção "on" num canal força mesmo com os globais desligados,
  // então o alarme de 1 min também precisa existir nesse caso.
  const anyLive = !settings.rewardsPaused &&
    (settings.claimBonus || settings.claimDrops ||
     data.channels.some((c) => c.rewards === "on"));
  const scan = await chrome.alarms.get(REWARDS_SCAN_ALARM);
  if (anyLive && !scan) {
    await chrome.alarms.create(REWARDS_SCAN_ALARM, { periodInMinutes: 1 });
  } else if (!anyLive && scan) {
    await chrome.alarms.clear(REWARDS_SCAN_ALARM);
  }
  const invOn = !settings.rewardsPaused && settings.claimDropsInventory;
  const inv = await chrome.alarms.get(REWARDS_INVENTORY_ALARM);
  if (invOn && !inv) {
    await chrome.alarms.create(REWARDS_INVENTORY_ALARM, {
      delayInMinutes: 2, periodInMinutes: 45,
    });
  } else if (!invOn && inv) {
    await chrome.alarms.clear(REWARDS_INVENTORY_ALARM);
  }
}

// Rede de segurança contra timer estrangulado em aba oculta: o SW
// acorda TODAS as abas da Twitch a cada minuto pra varrer baú/drop
// (manual, assumida e fora da lista incluídas — v3.7.4). Só manda
// pra aba cujo canal está com recompensa ligada (global/exceção).
async function rewardsScanTabs() {
  const data = await getData();
  if (data.settings.rewardsPaused) return;
  if (!data.settings.claimBonus && !data.settings.claimDrops &&
      !data.channels.some((c) => c.rewards === "on")) return;
  const tabs = await chrome.tabs.query({
    url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
  }).catch(() => []);
  let sent = 0;
  for (const tab of tabs.slice(0, 50)) {
    const login = loginFromTabUrl(tab.url || "");
    if (!login) continue; // inventário/diretório não varrem baú
    const channel = data.channels.find((c) => c.login === login) || null;
    const on = rewardEnabledForChannel(data.settings, channel, "bonus") ||
      rewardEnabledForChannel(data.settings, channel, "drops");
    if (!on) continue;
    sent += 1;
    chrome.tabs.sendMessage(tab.id, { type: "rewardsScan" })
      .catch(() => {});
  }
  if (sent) logEvent("recompensas-scan", { abas: sent });
}

// Varredura do inventário: só com opção ligada e alguma aba Twitch
// aberta. Não duplica inventário que o usuário já tenha aberto (usa
// aquela aba, sem fechar); senão cria aba inativa e fecha só ela.
async function runInventoryScan(reason = "alarm") {
  if (inventoryScanRunning) {
    logEvent("inventario-varredura", { resultado: "ignorado-rodando", motivoScan: reason });
    return { skipped: "running" };
  }
  const data = await getData();
  if (!rewardEnabledForChannel(data.settings, null, "inventory")) {
    logEvent("inventario-varredura", { resultado: "ignorado-desligado", motivoScan: reason });
    return { skipped: "off" };
  }
  const tabs = await chrome.tabs.query({
    url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
  }).catch(() => []);
  if (!tabs.length) {
    logEvent("inventario-varredura", { resultado: "ignorado-sem-aba-twitch", motivoScan: reason });
    return { skipped: "no-twitch-tab" };
  }
  inventoryScanRunning = true;
  let createdTabId = null;
  try {
    const isInventory = (tab) => {
      try {
        return new URL(tab.url).pathname.replace(/\/$/, "") ===
          "/drops/inventory";
      } catch { return false; }
    };
    let target = tabs.find(isInventory);
    if (!target) {
      const mainWindow = await getMainWindow();
      target = await chrome.tabs.create({
        url: "https://www.twitch.tv/drops/inventory?lurkerino_ext=inventory",
        active: false,
        ...(mainWindow ? { windowId: mainWindow.id } : {}),
      });
      createdTabId = target.id;
      keepTabAwake(target.id);
      await updateRewardsState((state) => {
        state.inventoryTabId = createdTabId;
      });
    }
    // Espera o content carregar e pede a varredura (ele reporta de
    // volta com inventoryReport; o fechamento vem de lá ou do teto).
    const deadline = Date.now() + 90000;
    let sent = false;
    while (!sent && Date.now() < deadline) {
      try {
        await chrome.tabs.sendMessage(target.id, {
          type: "rewardsInventoryScan", reason,
          createdTab: createdTabId != null,
        });
        sent = true;
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    logEvent("inventario-varredura", {
      resultado: sent ? "enviada" : "nao-entregue",
      motivoScan: reason, abaCriada: createdTabId != null,
    });
    if (!sent) {
      notifyReward("inventory-fail", t("rewardDropFailTitle"),
        t("rewardInventoryFailBody"));
    }
    if (createdTabId != null) {
      setTimeout(async () => {
        const stored = await chrome.storage.local.get("rewardsState");
        const state = stored.rewardsState || {};
        if (state.inventoryTabId === createdTabId) {
          markAutoClosing(createdTabId);
          chrome.tabs.remove(createdTabId).catch(() => {});
          await updateRewardsState((s) => { s.inventoryTabId = null; });
        }
        inventoryScanRunning = false;
      }, 95000);
    } else {
      inventoryScanRunning = false;
    }
    return { ok: sent, createdTab: createdTabId != null };
  } catch (error) {
    inventoryScanRunning = false;
    if (createdTabId != null) {
      markAutoClosing(createdTabId);
      chrome.tabs.remove(createdTabId).catch(() => {});
    }
    return { error: String(error) };
  }
}

async function handleInventoryReport(message, senderTabId) {
  logEvent("inventario-relatorio", { ...diagFields(message) });
  const storedState = await chrome.storage.local.get("rewardsState");
  const ignored = activeIgnoredDropKeys(storedState.rewardsState || {});
  // Pendente coerente: ignorado persistente (expirado/conectar)
  // nunca volta pra lista nem gera aviso de prazo.
  const pending = (Array.isArray(message.pending)
    ? message.pending.slice(0, 50) : [])
    .filter((drop) => drop && typeof drop === "object" &&
      !ignored.has(drop.ignoreKey))
    .map((drop) => ({
      campaign: drop.campaign
        ? String(drop.campaign).slice(0, 120) : null,
      ignoreKey: /^[a-z0-9-]{3,80}$/i.test(drop.ignoreKey || "")
        ? drop.ignoreKey : null,
      expiresAt: Number.isFinite(drop.expiresAt) ? drop.expiresAt : null,
    }));
  const progress = Array.isArray(message.progress)
    ? message.progress.slice(0, 50) : [];
  await updateRewardsState((state) => {
    state.lastInventoryScanAt = Date.now();
    state.pendingDrops = pending;
    if (progress.length) state.progress = progress;
  });
  const now = Date.now();
  for (const drop of pending) {
    const expiry = dropExpiryState(drop.expiresAt, now);
    if (expiry === "soon") {
      notifyReward("expiring", t("rewardDropExpiringTitle"),
        t("rewardDropExpiringBody", {
          campaign: drop.campaign || t("rewardDropGeneric"),
        }));
    }
  }
  // Fecha só a aba que a extensão criou pra varrer.
  const stored = await chrome.storage.local.get("rewardsState");
  const state = stored.rewardsState || {};
  if (state.inventoryTabId != null &&
      state.inventoryTabId === senderTabId) {
    markAutoClosing(senderTabId);
    chrome.tabs.remove(senderTabId).catch(() => {});
    await updateRewardsState((s) => { s.inventoryTabId = null; });
    inventoryScanRunning = false;
  }
}

async function testRewardsSelectors() {
  const data = await getData();
  const tabs = await chrome.tabs.query({
    url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
  }).catch(() => []);
  const managedIds = new Set(
    data.channels.filter((c) => c.tabId != null).map((c) => c.tabId));
  const ordered = [...tabs].sort(
    (a, b) => (managedIds.has(b.id) ? 1 : 0) - (managedIds.has(a.id) ? 1 : 0));
  for (const tab of ordered.slice(0, 5)) {
    try {
      const result = await chrome.tabs.sendMessage(tab.id, {
        type: "rewardsTestSelectors",
      });
      if (result) return { tabUrl: tab.url, ...result };
    } catch {}
  }
  return { error: "no-twitch-tab" };
}

// ---------- ações da interface ----------


async function addChannels(input) {
  await waitForCheck();
  const data = await getData();
  const added = [];
  const duplicates = [];
  const { valid, rejected } = parseLogins(input);
  for (const login of valid) {
    if (data.channels.length >= 1000) { rejected.push(login); continue; }
    if (!data.channels.some((c) => c.login === login)) {
      data.channels.push(newChannel(login, data.settings.defaultMode));
      added.push(login);
    } else {
      duplicates.push(login);
    }
  }
  if (added.length > 0) {
    await saveChannels(data.channels);
    // Se algum canal adicionado já estiver ao vivo, o lurk abre na hora.
    const state = await checkLive();
    return { ...state, added, duplicates, rejected };
  }
  return { ...publicState(data), added, duplicates, rejected };
}

function sanitizeImportedChannel(raw) {
  if (!raw || typeof raw.login !== "string") return null;
  const login = raw.login.trim().toLowerCase();
  if (!parseLogins(login).valid.includes(login)) return null;
  const channel = newChannel(login, raw.mode);
  channel.enabled = raw.enabled !== false;
  channel.favorite = raw.favorite === true;
  // DA-01 (import forte): "on" por canal não entra pelo backup —
  // recompensa só religa na mão, com confirmação de Termos.
  if (raw.rewards === "off") channel.rewards = "off";
  if (typeof raw.displayName === "string" && raw.displayName.trim()) {
    channel.displayName = raw.displayName.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 50);
  }
  if (isTwitchCdnUrl(raw.avatarUrl)) channel.avatarUrl = raw.avatarUrl;
  if (channel.displayName && channel.avatarUrl) {
    channel.profileFetchedAt = Date.now();
  }
  if (Number.isFinite(raw.addedAt)) {
    channel.addedAt = Math.min(Date.now(), Math.max(0, raw.addedAt));
  }
  return channel;
}

async function importBackup(backup) {
  await waitForCheck();
  if (!backup || backup.app !== "lurkerino" ||
      !Array.isArray(backup.channels) || backup.channels.length > 1000 ||
      (backup.schemaVersion != null &&
        (!Number.isFinite(backup.schemaVersion) || backup.schemaVersion > 1))) {
    return { error: "backup inválido" };
  }
  const data = await getData();
  const imported = [];
  const seen = new Set();
  for (const raw of (backup && backup.channels) || []) {
    const channel = sanitizeImportedChannel(raw);
    if (channel && !seen.has(channel.login)) {
      seen.add(channel.login);
      imported.push(channel);
    }
  }

  let added = 0;
  {
    // Aba já aberta de canal que continua na lista segue rastreada.
    for (const channel of imported) {
      const old = data.channels.find((c) => c.login === channel.login);
      if (old && old.tabId != null) {
        channel.tabId = old.tabId;
        channel.openedByExt = old.openedByExt;
        channel.lastLive = old.lastLive;
        channel.suppressedUntil = old.suppressedUntil || 0;
      }
    }
    // Substituir: lista e configurações vêm do arquivo.
    const rawSettings = (backup && backup.settings) || {};
    const importedChatText = String(rawSettings.chatMessageText || "")
      .replace(/[\r\n]+/g, " ").slice(0, 200);
    const settings = await saveSettings({
      ...DEFAULT_SETTINGS,
      enabled: rawSettings.enabled !== false,
      preloadWindow: rawSettings.preloadWindow !== false,
      pinTab: rawSettings.pinTab === true,
      closeOnOffline: rawSettings.closeOnOffline === true,
      notifications: rawSettings.notifications !== false,
      defaultMode: ["notify", "main"].includes(rawSettings.defaultMode)
        ? rawSettings.defaultMode
        : "lurk",
      deferOnFullscreen: rawSettings.deferOnFullscreen !== false,
      // DA-01: mensagem de chat importa DESLIGADA (texto preservado).
      chatMessageMode: "off",
      // Texto vazio no arquivo entra com a frase padrão já escrita.
      chatMessageText: importedChatText.trim()
        ? importedChatText : DEFAULT_SETTINGS.chatMessageText,
      diagnosticEnabled: rawSettings.diagnosticEnabled === true,
      quietEnabled: rawSettings.quietEnabled === true,
      quietStart: /^([01]\d|2[0-3]):[0-5]\d$/.test(rawSettings.quietStart || "")
        ? rawSettings.quietStart : "23:00",
      quietEnd: /^([01]\d|2[0-3]):[0-5]\d$/.test(rawSettings.quietEnd || "")
        ? rawSettings.quietEnd : "07:00",
      // DA-01: recompensas importam DESLIGADAS, sempre.
      claimBonus: false,
      claimDrops: false,
      claimDropsInventory: false,
      rewardsPaused: false,
      maxTabs: clampMaxTabs(rawSettings.maxTabs),
      checkIntervalSec: clampInterval(rawSettings.checkIntervalSec),
    });
    const queue = data.preloadQueue.filter((item) =>
      imported.some((c) => c.login === item.login)
    );
    const pendingMove =
      data.pendingMove &&
      imported.some((c) => c.login === data.pendingMove.login)
        ? data.pendingMove : null;
    await chrome.storage.local.set({
      settings, channels: imported, preloadQueue: queue,
      deferredQueue: [], pendingMove, pendingChats: {},
    });
    await ensureAlarm(settings);
    await ensureRewardsAlarms(settings);
    // Abas abertas releem a config já (nada de clicar com config
    // velha) — todas as da Twitch, não só as gerenciadas.
    await broadcastRewardsConfigChanged();
    added = imported.length;
  }
  const state = await checkLive();
  return { ...state, imported: added };
}

async function removeChannel(login) {
  await waitForCheck();
  const data = await getData();
  if (data.pendingMove && data.pendingMove.login === login) {
    markAutoClosing(data.pendingMove.tabId);
    await chrome.tabs.remove(data.pendingMove.tabId).catch(() => {});
    await chrome.storage.local.set({ pendingMove: null });
  }
  data.channels = data.channels.filter((c) => c.login !== login);
  await saveChannels(data.channels);
  await removeDeferred(login);
  const queue = data.preloadQueue.filter((item) => item.login !== login);
  await chrome.storage.local.set({ preloadQueue: queue });
  await setBadge(data.settings, data.channels);
  return publicState(await getData());
}

async function toggleChannel(login, enabled) {
  await waitForCheck();
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (channel) {
    channel.enabled = enabled === true;
    if (enabled) {
      channel.lastLive = null; // força abrir se já estiver ao vivo
      channel.suppressedUntil = 0;
    } else {
      channel.wantsOpen = false;
      await removeDeferred(login);
    }
    await saveChannels(data.channels);
  }
  return channel && channel.enabled ? checkLive() : publicState(await getData());
}

async function bulkAction(action) {
  await waitForCheck();
  const data = await getData();
  if (action === "pauseAll") {
    for (const channel of data.channels) {
      channel.enabled = false;
      channel.wantsOpen = false;
    }
    await chrome.storage.local.set({ deferredQueue: [] });
    await saveChannels(data.channels);
    return publicState(await getData());
  }
  if (action === "resumeAll") {
    for (const channel of data.channels) {
      channel.enabled = true;
      channel.lastLive = null;
      channel.suppressedUntil = 0;
    }
    await saveChannels(data.channels);
    return checkLive();
  }
  if (action === "closeAllLurks") {
    await chrome.storage.local.set({ preloadQueue: [], deferredQueue: [] });
    for (const channel of data.channels) {
      if (channel.mode !== "main") channel.wantsOpen = false;
      // Só lurks (👀): a aba ⭐ Principal é a que o usuário está
      // assistindo, não fecha junto.
      if (
        channel.tabId != null &&
        channel.openedByExt &&
        channel.mode !== "main" &&
        !isUserAssumedTab(channel, channel.tabId)
      ) {
        markAutoClosing(channel.tabId);
        await chrome.tabs.remove(channel.tabId).catch(() => {});
        channel.tabId = null;
        channel.openedByExt = false;
      }
    }
    await saveChannels(data.channels);
    return publicState(await getData());
  }
  return publicState(data);
}

async function toggleFavorite(login) {
  await waitForCheck();
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (channel) {
    channel.favorite = !channel.favorite;
    await saveChannels(data.channels);
  }
  return publicState(await getData());
}

async function openChannel(login) {
  await waitForCheck();
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (channel && channel.tabId != null) {
    try { await chrome.tabs.get(channel.tabId); }
    catch { channel.tabId = null; channel.openedByExt = false; }
  }
  if (channel && channel.tabId == null) {
    await removeDeferred(login);
    channel.suppressedUntil = 0; // pediu na mão: abre mesmo assim
    await withOpenLock(() =>
      attemptOpen(channel, data.settings, data.channels, { manual: true }));
    await saveChannels(data.channels);
  }
  return publicState(await getData());
}

async function setChannelMode(login, mode) {
  await waitForCheck();
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (!channel) return publicState(data);
  channel.mode = ["notify", "main"].includes(mode) ? mode : "lurk";
  if (channel.mode === "notify") {
    channel.wantsOpen = false;
    const queue = data.preloadQueue.filter((item) => item.login !== login);
    await chrome.storage.local.set({ preloadQueue: queue });
    await removeDeferred(login);
    await saveChannels(data.channels);
  } else if (channel.mode === "main" && channel.tabId != null) {
    try {
      const tab = await chrome.tabs.get(channel.tabId);
      await chrome.tabs.update(tab.id, { active: true, muted: false });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch { channel.tabId = null; channel.openedByExt = false; }
    await saveChannels(data.channels);
  } else if (channel.enabled && channel.lastLive && channel.tabId == null) {
    // Virou lurk/principal com a live já rolando: abre agora.
    channel.suppressedUntil = 0;
    await withOpenLock(() =>
      attemptOpen(channel, data.settings, data.channels, { manual: true }));
    await saveChannels(data.channels);
  } else {
    await saveChannels(data.channels);
    if (channel.enabled && channel.lastLive === null) return checkLive();
  }
  return publicState(await getData());
}

// Clicar na notificação (ou no botão Assistir) abre a live pra assistir
// de verdade: aba ativa, com som, na qualidade normal.
async function openWatch(login, { alwaysNew = false } = {}) {
  const existing = alwaysNew ? null : await findChannelTab(login);
  if (existing) {
    await markTabAssumed(existing.id, "assistir");
    await chrome.tabs.update(existing.id, { active: true, muted: false });
    await chrome.windows.update(existing.windowId, { focused: true });
    return;
  }
  const mainWindow = await getMainWindow();
  const tab = await chrome.tabs.create({
    url: "https://www.twitch.tv/" + encodeURIComponent(login),
    active: true,
    ...(mainWindow ? { windowId: mainWindow.id } : {}),
  });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function handleNotification(notificationId, buttonIndex = null) {
  const match = notificationId.match(/^lurkerino-live-(lurk|notify)-(.+)$/);
  if (!match) return;
  const [, mode, login] = match;
  chrome.notifications.clear(notificationId);
  if (mode === "notify" && buttonIndex === 1) {
    await openChannel(login); // botão "Abrir lurk"
  } else if (mode === "notify") {
    await openWatch(login); // clique ou botão "Assistir"
  } else {
    await focusChannel(login); // lurk: ir pra aba
  }
}

async function focusChannel(login) {
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (channel && channel.tabId != null) {
    try {
      const tab = await chrome.tabs.get(channel.tabId);
      await markTabAssumed(tab.id, "ir-pra-aba");
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
    } catch {
      channel.tabId = null;
      channel.openedByExt = false;
      await saveChannels(data.channels);
    }
  }
  return publicState(await getData());
}

async function closeChannelTab(login) {
  const data = await getData();
  const channel = data.channels.find((c) => c.login === login);
  if (channel && channel.tabId != null) {
    try {
      await chrome.tabs.remove(channel.tabId);
    } catch {
      // já fechada
    }
    channel.tabId = null;
    channel.openedByExt = false;
    channel.wantsOpen = false;
    channel.suppressedUntil = startOfNextDay();
    await saveChannels(data.channels);
  }
  return publicState(await getData());
}

// ---------- eventos ----------

async function ensureContextMenu() {
  if (!chrome.contextMenus) return;
  await chrome.contextMenus.removeAll().catch(() => {});
  chrome.contextMenus.create({
    id: "lurkerino-add",
    title: t("contextAdd"),
    contexts: ["link", "page"],
    targetUrlPatterns: ["*://www.twitch.tv/*", "*://twitch.tv/*"],
    documentUrlPatterns: ["*://www.twitch.tv/*", "*://twitch.tv/*"],
  }, () => { void chrome.runtime.lastError; });
}
chrome.runtime.onInstalled.addListener(async () => {
  await ensureContextMenu();
  await ensureAlarm();
  await ensureRewardsAlarms();
  ensureDeferredWatcher();
  await checkLive();
});
chrome.runtime.onStartup.addListener(async () => {
  await ensureContextMenu();
  await ensureAlarm();
  await ensureRewardsAlarms();
  ensureDeferredWatcher();
  await checkLive();
  // Inventário ao abrir o navegador (se ligado e houver aba Twitch).
  setTimeout(() => runInventoryScan("startup"), 60000);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name.startsWith("lurkerino-move-")) {
    await movePendingTab(Number(alarm.name.slice("lurkerino-move-".length)));
    return;
  }
  if (alarm.name === REWARDS_SCAN_ALARM) {
    await rewardsScanTabs();
    return;
  }
  if (alarm.name === REWARDS_INVENTORY_ALARM) {
    await runInventoryScan("alarm");
    return;
  }
  if (alarm.name !== ALARM_NAME) return;
  // Se o intervalo é menor que 30s, o alarme também serve pra reacordar
  // o timer rápido caso a extensão tenha dormido.
  const data = await getData();
  scheduleFastChecks(data.settings.checkIntervalSec);
  ensureDeferredWatcher();
  checkLive();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await waitForCheck();
  const data = await getData();
  let changed = false;
  const wasAutoClose = await consumeAutoClosing(tabId);
  await updateStorageObject("pendingChats", (pendingChats) => {
    delete pendingChats[tabId];
  });
  for (const channel of data.channels) {
    if (channel.formerAssumedTabId === tabId) {
      channel.formerAssumedTabId = null;
      changed = true;
    }
    if (channel.tabId === tabId) {
      if (channel.openedByExt && !wasAutoClose &&
          !isUserAssumedTab(channel, tabId)) {
        // Fechou a aba de lurk na mão: entende o recado e só volta amanhã.
        channel.suppressedUntil = startOfNextDay();
        channel.wantsOpen = false;
        logEvent("fechou-manual", { canal: channel.login });
      }
      channel.tabId = null;
      channel.openedByExt = false;
      channel.assumedTabId = null;
      changed = true;
    }
  }
  const hadPending = data.pendingMove && data.pendingMove.tabId === tabId;
  if (hadPending) {
    await chrome.storage.local.set({ pendingMove: null });
    changed = true;
  }
  if (changed) {
    await saveChannels(data.channels);
    if (hadPending) await processQueue();
    // Uma vaga pode ter liberado pra um canal que estava esperando.
    checkLive();
  }
});

if (chrome.notifications) {
  chrome.notifications.onClicked.addListener((notificationId) => {
    handleNotification(notificationId);
  });
  chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
    handleNotification(notificationId, buttonIndex);
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const fromExtensionPage =
        sender.id === chrome.runtime.id &&
        /^(chrome|moz)-extension:\/\//.test(sender.url || "");
      const fromTwitchTab =
        sender.id === chrome.runtime.id && sender.tab &&
        /^https:\/\/(www\.)?twitch\.tv\//.test(sender.tab.url || "");
      const contentTypes = [
        "chatMessageResult", "qualityResult", "getPendingChat",
        "confirmTabMuted", "playerReady", "tabAssumedByUser",
        "getRewardsConfig", "rewardResult", "rewardDetected",
        "inventoryReport", "rewardSelectorHealth", "rewardOutcome",
      ];
      if (contentTypes.includes(message.type) ? !fromTwitchTab
          : !fromExtensionPage) {
        sendResponse({ error: "remetente não autorizado" });
        return;
      }
      switch (message.type) {
        case "chatMessageResult": {
          await waitForCheck();
          const tabId = sender.tab && sender.tab.id;
          const data = await getData();
          const channel = data.channels.find((c) => c.tabId === tabId);
          if (channel && message.mode !== "fill") {
            if (message.ok === true) {
              channel.lastChatMessageAt = Date.now();
              channel.lastChatMessageOk = true;
            } else if (!channel.lastChatMessageOk) {
              channel.lastChatMessageOk = false;
            }
            logEvent("mensagem-chat", {
              canal: channel.login,
              ok: message.ok === true,
            });
            await saveChannels(data.channels);
            if (!message.ok && message.mode !== "fill" &&
                data.settings.notifications) {
              safeNotify("lurkerino-chat-failed-" + channel.login, {
                type: "basic",
                iconUrl: isTwitchCdnUrl(channel.avatarUrl) ? channel.avatarUrl : "icons/icon128.png",
                title: t("chatFailedTitle", {
                  name: displayNameOf(channel),
                }),
                message: t("chatFailedBody"),
              }, { login: channel.login });
            }
          }
          sendResponse({});
          break;
        }
        case "qualityResult": {
          const tabId = sender.tab && sender.tab.id;
          const data = await getData();
          const channel = data.channels.find((c) => c.tabId === tabId);
          logEvent("qualidade", {
            canal: channel ? channel.login : "?",
            ok: message.ok === true,
          });
          sendResponse({});
          break;
        }
        case "getHistory": {
          const stored = await chrome.storage.local.get("history");
          sendResponse({ history: stored.history || [] });
          break;
        }
        case "getDebugLog": {
          const stored = await chrome.storage.local.get("debugLog");
          sendResponse({ log: stored.debugLog || [] });
          break;
        }
        case "clearDebugLog": {
          await getData();
          await chrome.storage.local.set({ debugLog: [] });
          logEvent("log-limpo");
          sendResponse({});
          break;
        }
        case "getPendingChat": {
          const tabId = sender.tab && sender.tab.id;
          const pending = await updateStorageObject(
            "pendingChats",
            (pendingChats) => {
              const value = tabId != null ? pendingChats[tabId] : null;
              if (value) {
                let path = "";
                try { path = new URL(sender.tab.url).pathname.toLowerCase(); }
                catch {}
                if (path !== "/" + value.login &&
                    path !== "/" + value.login + "/chat") return null;
                delete pendingChats[tabId];
              }
              return value;
            }
          );
          sendResponse(pending ? { text: pending.text, mode: pending.mode || "send" } : {});
          break;
        }
        case "confirmTabMuted": {
          // O content só desmuta/força o player com esta confirmação.
          // Aba assumida pelo usuário (ou ativa fora da janelinha):
          // nunca remuta pra "confirmar" — responde assumed e o
          // content para de mexer no player/qualidade.
          const tabId = sender.tab && sender.tab.id;
          let muted = false;
          let assumed = false;
          if (tabId != null) {
            try {
              const tab = await chrome.tabs.get(tabId);
              muted = !!(tab.mutedInfo && tab.mutedInfo.muted === true);
              const data = await getData();
              const ch = data.channels.find(
                (c) => c.tabId === tabId && c.openedByExt &&
                       c.mode === "lurk");
              const inPreload = data.pendingMove &&
                data.pendingMove.tabId === tabId;
              if (ch && (isUserAssumedTab(ch, tabId) ||
                         (!inPreload && tab.active))) {
                assumed = true;
                if (!isUserAssumedTab(ch, tabId)) {
                  await markTabAssumed(tabId, "content-confirmacao");
                }
              } else if (!muted && ch) {
                muted = await ensureTabMuted(
                  tabId, ch.login, "content-confirmacao");
              }
            } catch { muted = false; }
          }
          sendResponse({ muted, assumed });
          break;
        }
        case "tabAssumedByUser": {
          const tabId = sender.tab && sender.tab.id;
          sendResponse({ assumed: await markTabAssumed(tabId, "pagina") });
          break;
        }
        case "playerReady": {
          const tabId = sender.tab && sender.tab.id;
          sendResponse({
            moved: tabId != null ? await movePendingTab(tabId) : false,
          });
          break;
        }
        case "getRewardsConfig": {
          const tabId = sender.tab && sender.tab.id;
          const login = String(message.login || "").toLowerCase();
          sendResponse(await rewardsConfigForTab(tabId, login));
          break;
        }
        case "rewardDetected": {
          if (message.kind === "bonus") {
            await updateRewardsState((state) => {
              state.lastBonusDetectedAt = Date.now();
            });
          }
          logEvent("recompensa-detectada", {
            tipo: message.kind, canal: message.login || "?",
            ...diagFields(message),
          });
          sendResponse({});
          break;
        }
        case "rewardResult": {
          const kind = message.kind === "bonus" ? "bonus" : "drop";
          // Coerência (v3.7.4): expirado/conectar não é falha —
          // mesmo se vier como resultado, vira só ignorado + log.
          if (kind === "drop" &&
              ["expirado", "conectar"].includes(message.reason)) {
            await rememberIgnoredDrop(
              message.diag && message.diag.chaveIgnorada,
              message.reason, message.campaign || null);
            logEvent("recompensa-sem-clique", {
              tipo: kind, canal: message.login || "?",
              fonte: message.source || "live",
              ...diagFields(message),
            });
            sendResponse({ recorded: false, ignored: true });
            break;
          }
          if (kind === "drop" &&
              message.reason === "modal-desconhecido") {
            await rememberIgnoredDrop(
              message.diag && message.diag.chaveIgnorada,
              "modal-desconhecido", message.campaign || null);
          }
          const recorded = await recordReward({
            kind,
            login: message.login || null,
            campaign: message.campaign || null,
            ok: message.ok === true,
            source: message.source || "live",
            reason: message.reason || null,
            attemptId: message.attemptId || null,
          });
          logEvent("recompensa", {
            tipo: kind, canal: message.login || "?",
            ok: message.ok === true, fonte: message.source || "live",
            ...diagFields(message),
          });
          if (recorded && kind === "drop") {
            if (message.ok === true) {
              notifyReward("claimed", t("rewardDropClaimedTitle"),
                t("rewardDropClaimedBody", {
                  campaign: message.campaign || t("rewardDropGeneric"),
                }));
            } else {
              notifyReward("fail", t("rewardDropFailTitle"),
                t("rewardDropFailBody", {
                  campaign: message.campaign || t("rewardDropGeneric"),
                }));
            }
          }
          sendResponse({ recorded });
          break;
        }
        case "rewardOutcome": {
          // Desfecho sem clique — só log, sem histórico/aviso.
          // Expirado/conectar (pré-clique ou modal) vira ignorado
          // persistente: nunca mais tenta/conta/notifica.
          const motivo = message.diag && message.diag.motivo;
          if (["expirado", "conectar"].includes(motivo)) {
            await rememberIgnoredDrop(
              message.diag.chaveIgnorada, motivo,
              message.campaign || null);
          }
          logEvent("recompensa-sem-clique", {
            tipo: message.kind === "bonus" ? "bonus" : "drop",
            canal: message.login || "?",
            fonte: message.source || "live",
            ...diagFields(message),
          });
          sendResponse({});
          break;
        }
        case "inventoryReport": {
          await handleInventoryReport(
            message, sender.tab && sender.tab.id);
          sendResponse({});
          break;
        }
        case "rewardSelectorHealth": {
          if (message.ok === false) {
            notifyReward("selector", t("rewardSelectorTitle"),
              t("rewardSelectorBody"));
          }
          sendResponse({});
          break;
        }
        case "getState":
          sendResponse(publicState(await getData()));
          break;
        case "setChannelRewards": {
          await waitForCheck();
          const data = await getData();
          const channel = data.channels.find(
            (c) => c.login === message.login);
          if (channel) {
            channel.rewards = ["on", "off"].includes(message.rewards)
              ? message.rewards : "inherit";
            await saveChannels(data.channels);
            // Exceção vale também pra aba manual/assumida do canal.
            await broadcastRewardsConfigChanged();
            await ensureRewardsAlarms();
          }
          sendResponse(publicState(await getData()));
          break;
        }
        case "clearRewardsHistory":
          await chrome.storage.local.set({ rewardsHistory: [] });
          sendResponse(publicState(await getData()));
          break;
        case "testRewardsSelectors":
          sendResponse(await testRewardsSelectors());
          break;
        case "scanInventoryNow":
          sendResponse(await runInventoryScan("manual"));
          break;
        case "checkNow":
          sendResponse(await checkLive());
          break;
        case "addChannels":
          sendResponse(await addChannels(message.input));
          break;
        case "importBackup":
          sendResponse(await importBackup(message.backup));
          break;
        case "removeChannel":
          sendResponse(await removeChannel(message.login));
          break;
        case "setChannelMode":
          sendResponse(await setChannelMode(message.login, message.mode));
          break;
        case "bulkAction":
          sendResponse(await bulkAction(message.action));
          break;
        case "toggleFavorite":
          sendResponse(await toggleFavorite(message.login));
          break;
        case "toggleChannel":
          sendResponse(await toggleChannel(message.login, message.enabled));
          break;
        case "openWatch":
          await openWatch(message.login, { alwaysNew: true });
          sendResponse(publicState(await getData()));
          break;
        case "focusChannel":
          sendResponse(await focusChannel(message.login));
          break;
        case "closeChannelTab":
          sendResponse(await closeChannelTab(message.login));
          break;
        case "saveSettings": {
          const data = await getData();
          const settings = await saveSettings({
            ...data.settings,
            ...message.settings,
          });
          await ensureAlarm(settings);
          await ensureRewardsAlarms(settings);
          await setBadge(settings, data.channels);
          // Todas as abas da Twitch relêem a config na hora
          // (manual/assumida/fora da lista incluídas).
          await broadcastRewardsConfigChanged();
          sendResponse(await checkLive());
          break;
        }
        default:
          sendResponse({ error: "unknown message" });
      }
    } catch (error) {
      sendResponse({ error: String(error) });
    }
  })();
  return true;
});

// Popup aberto: quando outra janela ganha foco (clique fora), manda fechar.
const popupPorts = new Set();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "lurkerino-popup") return;
  port.__windowId = null;
  popupPorts.add(port);
  port.onMessage.addListener((message) => {
    if (message.type === "popupWindow") port.__windowId = message.windowId;
  });
  port.onDisconnect.addListener(() => popupPorts.delete(port));
});
let popupCloseTimer = null;
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) {
    clearTimeout(popupCloseTimer);
    popupCloseTimer = setTimeout(() => {
      for (const port of popupPorts) {
        try { port.postMessage({ type: "closePopup" }); } catch { popupPorts.delete(port); }
      }
    }, 150);
    return;
  }
  clearTimeout(popupCloseTimer);
  for (const port of popupPorts) {
    if (port.__windowId != null && windowId !== port.__windowId) {
      try {
        port.postMessage({ type: "closePopup" });
      } catch {
        popupPorts.delete(port);
      }
    }
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  for (const port of popupPorts) {
    try {
      port.postMessage({ type: "closePopup" });
    } catch {
      popupPorts.delete(port);
    }
  }
  // Usuário ativou a aba de lurk pra assistir: marca como assumida
  // (exceto a ativação transitória ao mover da janelinha e a própria
  // janelinha de pré-carregamento).
  if (Date.now() - (recentlyMovedTabAt.get(tabId) || 0) < 3000) return;
  try {
    const data = await getData();
    if (data.pendingMove && data.pendingMove.tabId === tabId) return;
    const channel = data.channels.find(
      (c) => c.tabId === tabId && c.openedByExt && c.mode === "lurk");
    if (!channel || isUserAssumedTab(channel, tabId)) return;
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    if (!win.focused) return;
    await markTabAssumed(tabId, "ativou-aba");
  } catch {}
});

// Desmutou a aba na mão (ícone de som da aba): assumiu pra assistir.
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
  const info = changeInfo.mutedInfo;
  if (!info || info.muted !== false || info.reason !== "user") return;
  // Vale até na janelinha: o move é cancelado no movePendingTab
  // (não remuta nem move a aba que ele desmutou pra assistir).
  try { await markTabAssumed(tabId, "desmutou-aba"); } catch {}
});

// Atalhos de teclado (chrome://extensions/shortcuts pra personalizar).
chrome.commands.onCommand.addListener(async (command) => {
  if (command === "check-now") await checkLive();
  if (command === "close-all-lurks") await bulkAction("closeAllLurks");
  if (command === "pause-all") {
    const data = await getData();
    const anyEnabled = data.channels.some((c) => c.enabled);
    await bulkAction(anyEnabled ? "pauseAll" : "resumeAll");
    safeNotify("lurkerino-toggle-all", {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "Lurkerino",
      message: anyEnabled ? t("allPaused") : t("allResumed"),
    });
  }
});

// Menu de contexto: botão direito num link ou na página do canal.
if (chrome.contextMenus) chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== "lurkerino-add") return;
  const url = info.linkUrl || info.pageUrl;
  if (!url) return;
  const result = await addChannels(url);
  const added = result.added || [];
  const duplicates = result.duplicates || [];
  safeNotify("lurkerino-context-add", {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "Lurkerino",
    message: added.length
      ? t("contextAdded", { list: added.join(", ") })
      : duplicates.length
        ? t("contextDuplicate", { list: duplicates.join(", ") })
        : t("contextRejected"),
  });
});
