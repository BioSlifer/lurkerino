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
    formerAssumedTabId: null, // aba assumida de live anterior: conta como presente no dedupe, sem voltar a ser gerenciada (v3.7.7)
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

function dedupeQueue(queue) {
  if (!Array.isArray(queue)) return [];
  const seen = new Set();
  return queue.filter((item) => {
    if (!item || !item.login || seen.has(item.login)) return false;
    seen.add(item.login);
    return true;
  });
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
    // Filas sem duplicado por canal (v3.7.8): entrada repetida na
    // fila de adiados fazia attemptOpen rodar de novo a cada tick
    // do watcher (abrir repetido no log de 27/12).
    preloadQueue: dedupeQueue(stored.preloadQueue),
    deferredQueue: dedupeQueue(stored.deferredQueue),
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

// ---------- agregador do log de scan + bytes por chave (v3.7.5) ----------
// debugScanState é chave própria e pequena: NÃO vai no
// rewardsState (watchStorage re-renderizaria o painel a cada scan)
// e só é atualizada com o diagnóstico ligado. A decisão de logar
// (transição/resumo) é a função pura decideRewardsScanLog do
// lib.js; aqui só persiste o agregador e emite as linhas.

async function resetDebugScanState(enabled = diagnosticCache) {
  if (!enabled) return;
  await updateStorageObject("debugScanState", (obj) => {
    for (const key of Object.keys(obj)) delete obj[key];
    Object.assign(obj, emptyDebugScanState());
  }).catch(() => {});
}

// Bytes por chave sob demanda (painel + resumo do heartbeat): uma
// chamada getBytesInUse por chave principal + total. Sem
// getBytesInUse (ou com falha), estima pelo JSON guardado.
// outros = total - soma das principais (nunca negativo).
const STORAGE_BYTES_KEYS = [
  "debugLog", "history", "rewardsHistory", "rewardsState", "channels",
];
async function storageBytesByKey() {
  const area = chrome.storage.local;
  const byKey = {};
  let total = null;
  if (area.getBytesInUse) {
    const results = await Promise.all([
      area.getBytesInUse(null).catch(() => null),
      ...STORAGE_BYTES_KEYS.map((key) =>
        area.getBytesInUse(key).catch(() => null)),
    ]);
    total = Number.isFinite(results[0]) ? results[0] : null;
    STORAGE_BYTES_KEYS.forEach((key, i) => {
      if (Number.isFinite(results[i + 1])) byKey[key] = results[i + 1];
    });
  }
  const missing = STORAGE_BYTES_KEYS.filter((key) => byKey[key] == null);
  if (missing.length || total == null) {
    try {
      const stored = await area.get(total == null ? null : missing);
      const estimate = (key) => stored[key] === undefined ? 0
        : key.length + JSON.stringify(stored[key]).length;
      for (const key of missing) byKey[key] = estimate(key);
      if (total == null) {
        total = Object.keys(stored)
          .reduce((sum, key) => sum + estimate(key), 0);
      }
    } catch {
      for (const key of missing) byKey[key] = 0;
      if (total == null) {
        total = STORAGE_BYTES_KEYS
          .reduce((sum, key) => sum + (byKey[key] || 0), 0);
      }
    }
  }
  const mainSum = STORAGE_BYTES_KEYS
    .reduce((sum, key) => sum + (byKey[key] || 0), 0);
  // Fallback estimado pode subestimar o total: nunca mostrar
  // total menor que a soma das chaves principais.
  const totalFinal = Math.max(total, mainSum);
  return {
    ...Object.fromEntries(
      STORAGE_BYTES_KEYS.map((key) => [key, Math.round(byKey[key] || 0)])),
    outros: Math.max(0, Math.round(totalFinal - mainSum)),
    total: Math.round(totalFinal),
  };
}

// Campos escalares de KB (1 casa) pro resumo do heartbeat.
function storageKbFields(bytesByKey) {
  const kb = (bytes) => Math.round((bytes || 0) / 102.4) / 10;
  return {
    debugLogKB: kb(bytesByKey.debugLog),
    historyKB: kb(bytesByKey.history),
    rewardsHistoryKB: kb(bytesByKey.rewardsHistory),
    rewardsStateKB: kb(bytesByKey.rewardsState),
    channelsKB: kb(bytesByKey.channels),
    totalKB: kb(bytesByKey.total),
  };
}

// Registra uma observação do scan de recompensas no agregador e
// loga só o que a decisão pura mandar: recompensas-scan na
// mudança de assinatura (estado+abas) e recompensas-resumo no
// heartbeat de 15 min (só ativo). Sem diagnóstico, não toca em
// nada — nem no agregador.
async function noteRewardsScanState(estado, abas, scanned) {
  if (!diagnosticCache) return null;
  let decision = null;
  try {
    await updateStorageObject("debugScanState", (obj) => {
      decision = decideRewardsScanLog(
        obj, { estado, abas, scanned }, Date.now());
      for (const key of Object.keys(obj)) delete obj[key];
      Object.assign(obj, decision.next);
    });
  } catch {
    return null;
  }
  if (!decision) return null;
  if (decision.emitTransition) {
    logEvent("recompensas-scan", {
      abas: decision.next.abasUltimo, estado, motivo: decision.motivo,
    });
  }
  if (decision.emitResumo) {
    const bytesByKey = await storageBytesByKey()
      .catch(() => ({ total: 0 }));
    logEvent("recompensas-resumo", {
      ...decision.resumo, ...storageKbFields(bytesByKey),
    });
  }
  return decision;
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
  // attemptId emitido pelo background: intenção e resultado só
  // valem casando com ele. Bloqueado (incerto/enviando/aguardando
  // fresco) = nem enfileira, pra nunca duplicar a mensagem.
  const attemptId = await registerChatAttempt(
    channel.login, tabId, "abertura");
  if (!attemptId) return false;
  await queueChatText(tabId, channel.login, text, settings.chatMessageMode,
    { attemptId, origem: "abertura" });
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

// ---------- mensagem no chat: estado por login (v3.7.5) ----------
// chatSendState (storage.local, via updateStorageObject):
// { [login]: { attemptId, estado, motivo, origem, tabId, at,
// notificadoEm } }. Estados e transições são as funções puras do
// lib.js (decideChatSendIntent/Result/Sweep); aqui só persiste,
// valida remetente e notifica com honestidade:
// ok = vista; incerto = clicou e não confirmou (nunca reenvia,
// bloqueia 24h); nao-enviado = não clicou ou recusa explícita.
function newChatAttemptId() {
  return "chat-" + Date.now().toString(36) + "-" +
    Math.random().toString(36).slice(2, 10);
}

function pruneChatSendState(state, now = Date.now()) {
  for (const [login, entry] of Object.entries(state)) {
    if (chatSendExpired(entry, now)) delete state[login];
  }
}

async function chatSendEntry(login) {
  const stored = await chrome.storage.local.get("chatSendState");
  const state = stored.chatSendState || {};
  return state[login] || null;
}

// Emite uma tentativa nova ("aguardando"). Devolve o attemptId ou
// null se a entrada atual bloqueia (incerto/enviando por 24h ou
// aguardando fresco) — a checagem é refeita dentro da fila serial
// pra duas aberturas concorrentes não emitirem duas tentativas.
async function registerChatAttempt(login, tabId, origem) {
  const attemptId = newChatAttemptId();
  const now = Date.now();
  const registered = await updateStorageObject(
    "chatSendState", (state) => {
      pruneChatSendState(state, now);
      if (chatSendBlocks(state[login], now)) return false;
      state[login] = {
        attemptId,
        estado: "aguardando",
        motivo: "aguardando-pedido",
        origem,
        tabId: tabId != null ? tabId : null,
        at: now,
        notificadoEm: null,
      };
      return true;
    });
  return registered ? attemptId : null;
}

function notifyChatOutcome(kind, channel, login) {
  const name = channel ? displayNameOf(channel) : login;
  const iconUrl = channel && isTwitchCdnUrl(channel.avatarUrl)
    ? channel.avatarUrl : "icons/icon128.png";
  const texts = {
    failed: {
      id: "lurkerino-chat-failed-" + login,
      title: t("chatFailedTitle", { name }),
      message: t("chatFailedBody"),
    },
    refused: {
      id: "lurkerino-chat-refused-" + login,
      title: t("chatRefusedTitle", { name }),
      message: t("chatRefusedBody"),
    },
    uncertain: {
      id: "lurkerino-chat-uncertain-" + login,
      title: t("chatUncertainTitle", { name }),
      message: t("chatUncertainBody"),
    },
  }[kind];
  if (!texts) return;
  safeNotify(texts.id, {
    type: "basic",
    iconUrl,
    title: texts.title,
    message: texts.message,
  }, { login });
}

// Sweep na checagem: poda por idade e promove enviando/incerto
// sem notificação há >2min pra incerto notificando 1x. Roda mesmo
// com o monitoramento pausado: a tentativa já aconteceu e o aviso
// honesto não pode ficar preso atrás do pause.
async function sweepChatSendState(settings, channels) {
  const now = Date.now();
  const toNotify = [];
  await updateStorageObject("chatSendState", (state) => {
    for (const [login, entry] of Object.entries(state)) {
      const decision = decideChatSendSweep(entry, now);
      if (decision.action === "prune") {
        delete state[login];
      } else if (decision.action === "notify-uncertain") {
        state[login] = decision.next;
        toNotify.push({ login, motivo: decision.next.motivo });
      }
    }
  });
  for (const item of toNotify) {
    logEvent("mensagem-chat", {
      canal: item.login, estado: "incerto", motivo: item.motivo,
      origem: "sweep", ok: false,
    });
    if (settings && settings.notifications) {
      notifyChatOutcome("uncertain",
        channels.find((c) => c.login === item.login), item.login);
    }
  }
  return toNotify;
}

// Login do canal pela URL do remetente (/canal ou /canal/chat):
// resultado/intenção só valem se o login da mensagem casar com ele
// E o attemptId casar com o registro emitido pra esse login.
function loginFromSenderUrl(url) {
  return channelLoginFromTabUrl(url);
}

// Dedupe forte (v3.7.7): varre TODAS as abas de TODAS as janelas
// (sem filtro de URL na query, que perdia aba ainda carregando) e
// casa pelo login normalizado da URL — ou do pendingUrl, quando a
// aba acabou de ser criada e ainda não comitou a navegação.
// Aceita /canal, /canal/, /canal/chat e /popout/canal/chat.
// Aba manual, assumida ou de live anterior conta como presente:
// nunca abrir outra do mesmo canal.
async function findChannelTab(login) {
  const wanted = String(login || "").toLowerCase();
  const tabs = await chrome.tabs.query({}).catch(() => []);
  return (
    tabs.find((tab) =>
      channelLoginFromTabUrl(tab.url) === wanted ||
      channelLoginFromTabUrl(tab.pendingUrl) === wanted) || null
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


// Trava de abertura por canal (v3.7.8): abertura em andamento
// persistida com timestamp. Checks, watcher de adiados, fila da
// janelinha e startup podem chamar attemptOpen pro mesmo canal em
// sequência curta; sem trava, cada chamada com a janelinha ocupada
// logava "abrir" e reentrava (viihtoia 7x em 22s no log de 27/12,
// só 1 aba de verdade). Com trava: um abrir por canal por vez, e
// tentativa repetida vira abertura-bloqueada com motivo (log no
// máximo 1x/min por canal). Trava velha (>2 min, ex. service
// worker morreu no meio) expira sozinha.
const OPENING_LOCK_MS = 2 * 60 * 1000;
async function openingGuard(login, manual) {
  const stored = await chrome.storage.local.get(
    ["pendingMove", "preloadQueue"]);
  const preloading = stored.pendingMove &&
    stored.pendingMove.login === login;
  const queued = (stored.preloadQueue || [])
    .some((item) => item.login === login);
  return updateStorageObject("openingState", (state) => {
    const now = Date.now();
    for (const key of Object.keys(state)) {
      if (!state[key] || now - (state[key].at || 0) > OPENING_LOCK_MS) {
        delete state[key];
      }
    }
    const entry = state[login];
    let motivo = null;
    if (preloading) motivo = "pre-carregando";
    else if (queued) motivo = "ja-na-fila";
    else if (entry && entry.status !== "ja-na-fila") {
      motivo = "abertura-em-andamento";
    }
    if (motivo) {
      const log = !entry || now - (entry.blockLogAt || 0) > 60000;
      state[login] = {
        at: entry && entry.at ? entry.at : now,
        status: motivo,
        tabId: entry && entry.tabId != null ? entry.tabId : null,
        blockLogAt: log ? now : entry.blockLogAt,
      };
      return { blocked: motivo, log };
    }
    state[login] = { at: now, status: "abrindo", manual: !!manual };
    return { blocked: null, log: false };
  });
}
async function setOpeningStatus(login, status, tabId = null) {
  await updateStorageObject("openingState", (state) => {
    if (status === null) delete state[login];
    else {
      // Preserva o throttle do log de bloqueio entre transições.
      const blockLogAt = state[login] && state[login].blockLogAt;
      state[login] = { at: Date.now(), status, tabId,
        ...(blockLogAt ? { blockLogAt } : {}) };
    }
  }).catch(() => {});
}

// Tenta abrir o canal no modo dele. Lurk respeita fila da janelinha (uma
// por vez) e o limite de abas simultâneas; principal abre direto na
// frente. Muta o objeto channel; quem chama salva.
async function attemptOpen(channel, settings, channels, { manual = false } = {}) {
  const effectiveMode = channel.mode === "notify" ? "lurk" : channel.mode;
  // Mensagem só no 👀 Lurk automático (nunca manual/principal).
  // Incerto/enviando bloqueiam a abertura por 24h da tentativa:
  // pode ter ido, então não manda de novo por cima.
  const chatBlocked = !manual && channel.mode === "lurk" &&
    chatMessageFor(channel, settings)
    ? chatSendBlocks(await chatSendEntry(channel.login), Date.now())
    : false;
  const wantsChat =
    !manual &&
    channel.mode === "lurk" &&
    !!chatMessageFor(channel, settings) &&
    !chatBlocked &&
    !(
      settings.chatMessageMode === "send" &&
      channel.lastChatMessageOk &&
      Date.now() - (channel.lastChatMessageAt || 0) < 24 * 60 * 60 * 1000
    );
  // Dedupe (v3.7.7): qualquer aba do canal já aberta — manual,
  // assumida, de live anterior (formerAssumedTabId) ou nossa —
  // conta como presente e NADA novo abre. Antes a aba assumida de
  // live anterior era excluída da busca (BG-01) e um lurk novo
  // abria ao lado dela: duplicado na tela do usuário.
  const existing = await findChannelTab(channel.login);
  if (existing) {
    const wasOurs = channel.tabId === existing.id && channel.openedByExt;
    const wasFormerAssumed =
      channel.formerAssumedTabId === existing.id;
    let markedOurs = false;
    try {
      markedOurs = new URL(existing.url || existing.pendingUrl)
        .searchParams.get("lurkerino_ext") === "lurk";
    } catch {}
    channel.tabId = existing.id;
    // Aba assumida/manual não volta a ser gerenciada: fica do
    // usuário (openedByExt=false, assumida), só registrada como
    // presente pra não duplicar nem fechar/remutar depois.
    channel.openedByExt = wasFormerAssumed
      ? false : (wasOurs || markedOurs);
    channel.wantsOpen = false;
    channel.formerAssumedTabId = null;
    if (wasFormerAssumed || !channel.openedByExt) {
      channel.assumedTabId = existing.id;
    }
    logEvent("abrir-dedupe", {
      canal: channel.login, modo: effectiveMode, manual,
      motivo: wasFormerAssumed ? "aba-assumida-anterior"
        : wasOurs ? "aba-gerenciada"
        : markedOurs ? "aba-marcada" : "aba-existente",
    });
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

  // Trava por canal: já na fila, pré-carregando ou abertura em
  // andamento = não reentra nem loga "abrir" de novo.
  const guard = await openingGuard(channel.login, manual);
  if (guard.blocked) {
    channel.wantsOpen = true;
    if (guard.log) {
      logEvent("abertura-bloqueada", {
        canal: channel.login, modo: effectiveMode, manual,
        motivo: guard.blocked,
      });
    }
    return { status: "queued", blocked: guard.blocked };
  }
  if (effectiveMode === "main") {
    logEvent("abrir", { canal: channel.login, modo: effectiveMode, manual, chat: wantsChat });
    const tab = await openMainTab(channel);
    await setOpeningStatus(channel.login, null);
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
      await setOpeningStatus(channel.login, null);
      logEvent("abertura-bloqueada", {
        canal: channel.login, modo: effectiveMode, manual,
        motivo: "limite-abas",
      });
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
      await updateStorageObject("openingState", (state) => {
        state[channel.login] = { at: Date.now(), status: "ja-na-fila",
          blockLogAt: Date.now() };
      }).catch(() => {});
      logEvent("abertura-bloqueada", {
        canal: channel.login, modo: effectiveMode, manual,
        motivo: "fila-janelinha",
      });
      return { status: "queued" };
    }
    logEvent("abrir", { canal: channel.login, modo: effectiveMode, manual, chat: wantsChat });
    const tab = await openInPreloadWindow(channel, settings, { chat: wantsChat, openChat: manual });
    if (tab === false) {
      await setOpeningStatus(channel.login, null);
      return { status: "mute-failed" };
    }
    if (tab) {
      await setOpeningStatus(channel.login, "pre-carregando", tab.id);
      channel.formerAssumedTabId = null;
      if (wantsChat) await queueChatMessage(tab.id, channel, settings);
      recordHistory("lurk", channel.login);
      if (!manual && settings.notifications) notifyLive(channel, true);
      return { status: "preloading", tabId: tab.id };
    }
    // Sem janela principal utilizável: cai pro caminho direto.
  }

  logEvent("abrir", { canal: channel.login, modo: effectiveMode, manual, chat: wantsChat });
  const tab = await openDirectTab(channel, settings, { chat: wantsChat, openChat: manual });
  await setOpeningStatus(channel.login, null);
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
      // Janelinha ocupada de novo: para aqui sem apagar a fila
      // regravada pelo attemptOpen (v3.7.8).
      if (result.status === "queued") return;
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
  await setOpeningStatus(pending.login, null);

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

let deferredQueueMutex = Promise.resolve();
function enqueueDeferred(login, attempts = 0) {
  // Serializado (v3.7.8): get/set concorrente duplicava a entrada
  // do mesmo canal e o watcher disparava abertura repetida.
  const run = async () => {
    const stored = await chrome.storage.local.get("deferredQueue");
    const queue = dedupeQueue(stored.deferredQueue);
    if (!queue.some((item) => item.login === login)) {
      queue.push({ login, queuedAt: Date.now(), attempts });
    }
    await chrome.storage.local.set({ deferredQueue: queue });
    ensureDeferredWatcher();
  };
  deferredQueueMutex = deferredQueueMutex.then(run, run);
  return deferredQueueMutex;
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
  const queue = dedupeQueue(stored.deferredQueue);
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
      // Mesmo casamento do dedupe (barra final, /chat, popout,
      // pendingUrl carregando): soltar o tabId aqui por URL fora
      // do padrão antigo fazia abrir duplicado depois (v3.7.7).
      if (channelLoginFromTabUrl(tab.url) !== channel.login &&
          channelLoginFromTabUrl(tab.pendingUrl) !== channel.login) {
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
  // Mensagem no chat: poda + incerto sem desfecho notifica 1x.
  await sweepChatSendState(settings, channels).catch(() => {});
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
        // dele; solta o tabId e lembra a aba — na próxima live ela
        // conta como presente no dedupe e nenhum lurk duplicado
        // abre ao lado dela (v3.7.7).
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
          // Incerto/enviando bloqueiam o reenvio por 24h da
          // tentativa (nunca duplicar); registerChatAttempt
          // devolve null nesse caso e nada é despachado.
          const attemptId = await registerChatAttempt(
            channel.login, channel.tabId, "reenvio-24h");
          if (!attemptId) continue;
          channel.lastChatResendAttemptAt = Date.now();
          const tabId = channel.tabId;
          const login = channel.login;
          chrome.tabs
            .sendMessage(tabId, {
              type: "sendChatNow", text, login, attemptId,
              mode: "send", origem: "reenvio-24h",
            })
            .catch(async () => {
              // Content inalcançável: não clicou, não-enviado
              // silencioso (o próximo reenvio é em 30min).
              await updateStorageObject("chatSendState", (state) => {
                const decision = decideChatSendResult(
                  state[login],
                  { attemptId, estado: "nao-enviado",
                    motivo: "sem-content", mode: "send", tabId },
                  Date.now());
                if (decision.accept) state[login] = decision.next;
              }).catch(() => {});
              logEvent("mensagem-chat", {
                canal: login, estado: "nao-enviado",
                motivo: "sem-content", origem: "reenvio-24h",
                ok: false,
              });
            });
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
// v3.7.5 (inventário não-entregue): alarmes singleton validados
// contra rewardsState.inventoryScan/inventoryFailure. Retry e
// prazo de notificação são cancelados ao desligar/pausar; o
// watchdog (sem-relatório + limpeza da aba criada) continua.
const INVENTORY_RETRY_ALARM = "lurkerino-inventory-retry";
const INVENTORY_NOTIFY_ALARM = "lurkerino-inventory-notify";
const INVENTORY_WATCHDOG_ALARM = "lurkerino-inventory-watchdog";
let rewardsQueue = Promise.resolve();
// Trava síncrona de entrada do runInventoryScan (duas chamadas no
// mesmo tick); depois do ack, quem guarda a reentrância é o
// inventoryScan persistido (sobrevive ao service worker dormir).
let inventoryScanClaim = false;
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
  // v3.7.5: transição pra pausado/desligado loga aqui (cobre
  // salvar config, importar e exceção por canal) porque sem
  // alarme não há scan pra observar; o agregador deduplica se o
  // scan também observar. Ativo não loga aqui: o próximo scan
  // (<=1 min) loga já com o nº de abas.
  if (!anyLive) {
    await noteRewardsScanState(
      settings.rewardsPaused ? "pausado" : "desligado", 0, false);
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
  // Retry/prazo/watchdog do inventário: o ensure nunca apaga o
  // watchdog e só cancela retry/prazo ao desligar/pausar; ligado,
  // ele apenas religa alarme que faltar pro estado persistido
  // (restart do navegador/service worker).
  await reconcileInventoryAlarms(settings);
}

// Rede de segurança contra timer estrangulado em aba oculta: o SW
// acorda TODAS as abas da Twitch a cada minuto pra varrer baú/drop
// (manual, assumida e fora da lista incluídas — v3.7.4). Só manda
// pra aba cujo canal está com recompensa ligada (global/exceção).
async function rewardsScanTabs() {
  const data = await getData();
  if (data.settings.rewardsPaused ||
      (!data.settings.claimBonus && !data.settings.claimDrops &&
       !data.channels.some((c) => c.rewards === "on"))) {
    // Sem alarme esse caminho é só corrida (alarme já disparado
    // quando pausou/desligou) ou canal "on" removido da lista:
    // observa o estado pro log, sem varrer aba nenhuma. A
    // deduplicação com o ensureRewardsAlarms é do agregador.
    await noteRewardsScanState(
      data.settings.rewardsPaused ? "pausado" : "desligado", 0, false);
    return;
  }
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
  // v3.7.5: ativo mesmo com 0 abas; log só na mudança de
  // assinatura + resumo de 15 min (decideRewardsScanLog).
  await noteRewardsScanState("ativo", sent, true);
}

// ---------- inventário: entrega, episódio de falha, limpeza ----------
// Estado persistido (rewardsState):
//   inventoryScan {scanId, tabId, createdTab, userActivated,
//     reason, attempt, startedAt, sentAt, deadlineAt} — varredura
//     em andamento (userActivated: usuário ativou a aba criada
//     durante a varredura, ela virou dele e nunca fecha);
//   inventoryFailure {count, firstAt, lastAt, lastKind, retryAt,
//     notifyAt, notifiedAt} — episódio de falha aberto;
//   inventoryScanSeq/inventoryLastSuccessSeq/
//     inventoryLastFailureSeq — gerações pra relatório atrasado,
//     duplicado ou superado nunca contar duas vezes.
// Toda transição passa pela fila do updateRewardsState: relatório,
// watchdog e falha terminal disputando o mesmo scanId, só o
// primeiro muda o estado; os outros viram "superado".

async function readRewardsState() {
  const stored = await chrome.storage.local.get("rewardsState")
    .catch(() => ({}));
  return stored.rewardsState || {};
}

async function getInventoryAlarm(name) {
  try { return await chrome.alarms.get(name); } catch { return null; }
}
async function scheduleInventoryAlarm(name, when) {
  try {
    await chrome.alarms.create(name, {
      when: Number.isFinite(when) ? when : Date.now(),
    });
  } catch {}
}
async function clearInventoryAlarm(name) {
  try { await chrome.alarms.clear(name); } catch {}
}

// Notificação de falha do inventário SEM o throttle de memória do
// notifyReward: quem trava repetição é o episódio persistido
// (manual notifica já; automática na 2ª falha ou no prazo de 2h,
// 1x por episódio). O texto diz a verdade sobre o retry.
function notifyInventoryFailure(failure) {
  const retryPending = failure &&
    Number.isFinite(failure.retryAt) && failure.retryAt > Date.now();
  safeNotify("lurkerino-reward-inventory-fail", {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: t("rewardDropFailTitle"),
    message: retryPending
      ? t("rewardInventoryFailRetryBody")
      : t("rewardInventoryFailBody"),
  });
}

// Usuário ativou a aba criada pra varrer: ela vira dele e nunca
// fecha (v3.7.6). A flag fica persistida no inventoryScan, então
// vale mesmo se ele trocar de aba depois — e a limpeza não confia
// só em tab.active, que pode estar true sem ele ter ativado (ex.:
// outra aba fechou e o navegador promoveu esta).
async function noteInventoryTabActivated(tabId) {
  const state = await readRewardsState();
  const scan = state.inventoryScan;
  if (!scan || scan.createdTab !== true || scan.tabId !== tabId ||
      scan.userActivated === true) {
    return false;
  }
  let marked = false;
  await updateRewardsState((s) => {
    const current = s.inventoryScan;
    if (current && current.scanId === scan.scanId &&
        current.tabId === tabId && current.createdTab === true) {
      current.userActivated = true;
      marked = true;
    }
  });
  if (marked) {
    logEvent("inventario-aba-ativada", { scanId: scan.scanId });
  }
  return marked;
}

// Snapshot do scan com a flag userActivated fresca do estado
// persistido (pela fila serial, pra serializar com o
// onActivated). Quem limpa depois de o scan já ter sido limpo do
// estado (falha terminal/watchdog) captura a flag antes.
async function scanWithFreshActivation(scan) {
  if (!scan || scan.userActivated === true) return scan;
  let fresh = false;
  await updateRewardsState((state) => {
    const current = state.inventoryScan;
    if (current && current.tabId === scan.tabId &&
        current.userActivated === true &&
        (!scan.scanId || current.scanId === scan.scanId)) {
      fresh = true;
    }
  }).catch(() => {});
  return fresh ? { ...scan, userActivated: true } : scan;
}

// Limpeza da aba da varredura (v3.7.6): aba criada pela extensão
// (createdTab + tabId do scan persistido) fecha SEMPRE ao fim —
// sem candidatos, só ignorados, com resgate, falha, watchdog,
// não-entregue — desde que ainda esteja dentro da Twitch
// (v3.7.7: rota intermediária/wrong-page também fecha).
// O marcador ?lurkerino_ext=inventory NÃO é exigido: a Twitch
// (SPA) remove a query ao carregar, e exigir o marcador deixava a
// aba órfã aberta pra sempre (e a varredura seguinte reutilizava
// ela como se fosse do usuário). Só desanexa sem fechar se o
// usuário ativou a aba durante a varredura (userActivated) ou se
// ela navegou pra fora da Twitch. Aba pré-existente do
// usuário reutilizada nunca fecha; aba já aberta COM marcador é
// nossa de varredura anterior e entra como createdTab (ver
// runInventoryScanInner). Todo caminho loga inventario-limpeza.
async function cleanupInventoryTab(scan, motivo) {
  if (!scan || scan.createdTab !== true || scan.tabId == null) {
    logEvent("inventario-limpeza", {
      resultado: "aba-usuario", motivo,
      scanId: (scan && scan.scanId) || null,
    });
    return "aba-usuario";
  }
  // Flag fresca + dono atual da aba, pela fila serial: se outra
  // geração já está varrendo nesta aba, ela é dela agora e não
  // fecha aqui (a limpeza daquela geração fecha).
  let userActivated = scan.userActivated === true;
  let occupiedByOther = false;
  await updateRewardsState((state) => {
    const current = state.inventoryScan;
    if (current && current.tabId === scan.tabId) {
      if (current.userActivated === true) userActivated = true;
      if (current.scanId !== scan.scanId) occupiedByOther = true;
    }
  }).catch(() => {});
  let tab = null;
  let resultado = null;
  try { tab = await chrome.tabs.get(scan.tabId); }
  catch { resultado = "aba-sumiu"; }
  if (tab) {
    if (userActivated) {
      resultado = "desanexada-ativada-pelo-usuario";
    } else if (occupiedByOther) {
      resultado = "desanexada-ocupada";
    } else if (!isTwitchOrBlankTabUrl(tab.pendingUrl || tab.url)) {
      // Só não fecha se saiu da Twitch (ação do usuário). Dentro
      // da Twitch — inventário, rota intermediária do SPA, outra
      // página — aba criada por nós fecha sempre (v3.7.7: antes
      // wrong-page caía em desanexada-navegou e a aba ficava
      // ~10min aberta esperando o retry).
      resultado = "desanexada-navegou";
    } else {
      markAutoClosing(scan.tabId);
      await chrome.tabs.remove(scan.tabId).catch(() => {});
      resultado = "fechada";
    }
  }
  logEvent("inventario-limpeza", {
    resultado, motivo, scanId: scan.scanId || null,
  });
  return resultado;
}

// Desligar/pausar cancela retry + prazo (alarme e campos); o
// episódio (count/notifiedAt) fica, e o watchdog/limpeza continua.
async function cancelInventoryRetryNotify(motivo) {
  const [retryAlarm, notifyAlarm] = await Promise.all([
    getInventoryAlarm(INVENTORY_RETRY_ALARM),
    getInventoryAlarm(INVENTORY_NOTIFY_ALARM),
  ]);
  let changed = !!(retryAlarm || notifyAlarm);
  await clearInventoryAlarm(INVENTORY_RETRY_ALARM);
  await clearInventoryAlarm(INVENTORY_NOTIFY_ALARM);
  const state = await readRewardsState();
  const failure = state.inventoryFailure;
  if (failure && (failure.retryAt || failure.notifyAt)) {
    await updateRewardsState((s) => {
      if (s.inventoryFailure) {
        s.inventoryFailure.retryAt = null;
        s.inventoryFailure.notifyAt = null;
      }
    });
    changed = true;
  }
  if (changed) {
    logEvent("inventario-retry-notify", {
      resultado: "cancelado", motivo,
    });
  }
  return changed;
}

// Religa alarmes que faltam pro estado persistido (restart) sem
// apagar nenhum: ensureRewardsAlarms chama isto em toda
// configuração/startup. Desligado/pausado cancela retry/prazo,
// mas o watchdog de uma varredura em andamento continua armado.
async function reconcileInventoryAlarms(settings) {
  const invOn = !settings.rewardsPaused &&
    settings.claimDropsInventory === true;
  if (!invOn) {
    await cancelInventoryRetryNotify(
      settings.rewardsPaused ? "pausado" : "desligado");
  }
  const state = await readRewardsState();
  const scan = state.inventoryScan;
  const failure = state.inventoryFailure;
  if (invOn && validInventoryFailure(failure)) {
    if (Number.isFinite(failure.retryAt) &&
        !(await getInventoryAlarm(INVENTORY_RETRY_ALARM))) {
      await scheduleInventoryAlarm(
        INVENTORY_RETRY_ALARM, failure.retryAt);
    }
    if (Number.isFinite(failure.notifyAt) && !failure.notifiedAt &&
        !(await getInventoryAlarm(INVENTORY_NOTIFY_ALARM))) {
      await scheduleInventoryAlarm(
        INVENTORY_NOTIFY_ALARM, failure.notifyAt);
    }
  }
  if (scan && validInventoryScanId(scan.scanId)) {
    if (!(await getInventoryAlarm(INVENTORY_WATCHDOG_ALARM))) {
      await scheduleInventoryAlarm(INVENTORY_WATCHDOG_ALARM,
        Number.isFinite(scan.deadlineAt) ? scan.deadlineAt : Date.now());
    }
  } else if (state.inventoryTabId != null &&
             !(await getInventoryAlarm(INVENTORY_WATCHDOG_ALARM))) {
    // Legado (pré-v3.7.5): aba criada sem estado de varredura;
    // o watchdog só limpa ela, sem contar falha.
    await scheduleInventoryAlarm(
      INVENTORY_WATCHDOG_ALARM, Date.now() + 60000);
  }
}

// Falha terminal de uma varredura: conta no episódio (decisão pura
// do lib), agenda/cancela retry+prazo e notifica se for a hora.
// scanId já terminal (sucesso/falha de geração >=) ou superado por
// varredura mais nova pendente vira no-op — nunca conta 2x.
async function recordInventoryFailure({ scanId = null,
    reason = "alarm", kind = "outro" } = {}) {
  const data = await getData().catch(() => null);
  const enabled = data
    ? rewardEnabledForChannel(data.settings, null, "inventory")
    : true;
  const seq = scanId ? inventoryScanSeq(scanId) : null;
  let transition = null;
  await updateRewardsState((state) => {
    const scan = state.inventoryScan || null;
    if (seq != null &&
        (seq <= (state.inventoryLastSuccessSeq || 0) ||
         seq <= (state.inventoryLastFailureSeq || 0) ||
         (scan && scan.scanId !== scanId))) {
      transition = { action: "superado" };
      return;
    }
    const decision = decideInventoryFailure(state.inventoryFailure, {
      now: Date.now(), reason, kind, enabled,
      lastSuccessAt: state.lastInventoryScanAt || null,
    });
    state.inventoryFailure = decision.next;
    if (seq != null) state.inventoryLastFailureSeq = seq;
    const clearedScan = !!(scan && scanId && scan.scanId === scanId);
    if (clearedScan) state.inventoryScan = null;
    delete state.inventoryTabId;
    transition = { action: "falha", decision, clearedScan };
  });
  if (!transition || transition.action !== "falha") return transition;
  const { decision } = transition;
  if (transition.clearedScan) {
    await clearInventoryAlarm(INVENTORY_WATCHDOG_ALARM);
  }
  if (decision.scheduleRetry) {
    await scheduleInventoryAlarm(
      INVENTORY_RETRY_ALARM, decision.next.retryAt);
  } else {
    await clearInventoryAlarm(INVENTORY_RETRY_ALARM);
  }
  if (decision.scheduleNotify) {
    await scheduleInventoryAlarm(
      INVENTORY_NOTIFY_ALARM, decision.next.notifyAt);
  } else {
    await clearInventoryAlarm(INVENTORY_NOTIFY_ALARM);
  }
  if (decision.notify) notifyInventoryFailure(decision.next);
  return transition;
}

// Watchdog: varredura enviada (ou nem entregue, se o service
// worker morreu no loop) sem relatório até o prazo generoso conta
// falha terminal igual às outras (retry/prazo/notificação pela
// mesma decisão) e limpa a aba criada. Alarme adiantado ou de
// geração antiga só reagenda pro prazo do estado atual.
async function handleInventoryWatchdog() {
  const state = await readRewardsState();
  const scan = state.inventoryScan || null;
  if (!scan || !validInventoryScanId(scan.scanId)) {
    if (state.inventoryTabId != null) {
      const legacy = {
        tabId: state.inventoryTabId, createdTab: true, scanId: null,
      };
      await updateRewardsState((s) => { delete s.inventoryTabId; });
      await cleanupInventoryTab(legacy, "legado");
    }
    return { ignored: "sem-varredura" };
  }
  if (Number.isFinite(scan.deadlineAt) &&
      scan.deadlineAt > Date.now() + 1000) {
    await scheduleInventoryAlarm(
      INVENTORY_WATCHDOG_ALARM, scan.deadlineAt);
    logEvent("inventario-watchdog", {
      resultado: "cedo-reagendado", scanId: scan.scanId,
    });
    return { rescheduled: true };
  }
  const kind = scan.sentAt ? "sem-relatorio" : "nao-entregue";
  // Captura userActivated antes de a falha terminal limpar o scan.
  const scanLimpeza = await scanWithFreshActivation(scan);
  const transition = await recordInventoryFailure({
    scanId: scan.scanId, reason: scan.reason || "alarm", kind,
  });
  const limpeza = await cleanupInventoryTab(scanLimpeza, "watchdog");
  logEvent("inventario-watchdog", {
    resultado: transition && transition.action === "falha"
      ? "sem-relatorio" : "superado",
    scanId: scan.scanId, motivoScan: scan.reason || "alarm",
    erroKind: kind, limpeza,
    falhas: transition && transition.decision
      ? transition.decision.next.count : null,
    notificou: !!(transition && transition.decision &&
      transition.decision.notify),
  });
  return transition;
}

// Retry único da 1ª falha (~10 min). Validado contra o episódio:
// sem retry pendente, varredura já rodando (substituiu o retry),
// desligado/pausado ou alarme adiantado não varre. Sem aba Twitch
// adia mais ~10 min sem contar falha nem notificar.
async function handleInventoryRetry() {
  const state = await readRewardsState();
  const failure = state.inventoryFailure;
  if (!validInventoryFailure(failure) ||
      !Number.isFinite(failure.retryAt)) {
    logEvent("inventario-retry", { resultado: "ignorado-sem-retry" });
    return { ignored: "sem-retry" };
  }
  if (state.inventoryScan) {
    await updateRewardsState((s) => {
      if (s.inventoryFailure) s.inventoryFailure.retryAt = null;
    });
    await clearInventoryAlarm(INVENTORY_RETRY_ALARM);
    logEvent("inventario-retry", {
      resultado: "substituido-rodando",
      scanId: state.inventoryScan.scanId || null,
    });
    return { ignored: "rodando" };
  }
  if (failure.retryAt > Date.now() + 1000) {
    await scheduleInventoryAlarm(
      INVENTORY_RETRY_ALARM, failure.retryAt);
    logEvent("inventario-retry", { resultado: "cedo-reagendado" });
    return { rescheduled: true };
  }
  const data = await getData();
  if (!rewardEnabledForChannel(data.settings, null, "inventory")) {
    await cancelInventoryRetryNotify("desligado");
    logEvent("inventario-retry", { resultado: "ignorado-desligado" });
    return { ignored: "off" };
  }
  const result = await runInventoryScan("retry");
  if (result && result.skipped === "no-twitch-tab") {
    const retryAt = Date.now() + INVENTORY_RETRY_MS;
    await updateRewardsState((s) => {
      if (validInventoryFailure(s.inventoryFailure)) {
        s.inventoryFailure.retryAt = retryAt;
      }
    });
    await scheduleInventoryAlarm(INVENTORY_RETRY_ALARM, retryAt);
    logEvent("inventario-retry", { resultado: "adiado-sem-aba" });
  }
  return result;
}

// Prazo independente: episódio aberto e sem sucesso até notifyAt
// notifica 1x, mesmo que nenhum retry/varredura tenha acontecido
// no meio. Sem aba Twitch adia (sem-aba não entra no prazo);
// desligado/pausado cancela; já notificado é no-op.
async function handleInventoryNotify() {
  const state = await readRewardsState();
  const failure = state.inventoryFailure;
  if (!validInventoryFailure(failure) || failure.notifiedAt ||
      !Number.isFinite(failure.notifyAt)) {
    await clearInventoryAlarm(INVENTORY_NOTIFY_ALARM);
    logEvent("inventario-notificacao", {
      resultado: "ignorado-sem-prazo",
    });
    return { ignored: "sem-prazo" };
  }
  if (failure.notifyAt > Date.now() + 1000) {
    await scheduleInventoryAlarm(
      INVENTORY_NOTIFY_ALARM, failure.notifyAt);
    logEvent("inventario-notificacao", {
      resultado: "cedo-reagendado",
    });
    return { rescheduled: true };
  }
  const data = await getData();
  if (!rewardEnabledForChannel(data.settings, null, "inventory")) {
    await cancelInventoryRetryNotify("desligado");
    logEvent("inventario-notificacao", {
      resultado: "ignorado-desligado",
    });
    return { ignored: "off" };
  }
  const tabs = await chrome.tabs.query({
    url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
  }).catch(() => []);
  if (!tabs.length) {
    await scheduleInventoryAlarm(INVENTORY_NOTIFY_ALARM,
      Date.now() + INVENTORY_RETRY_MS);
    logEvent("inventario-notificacao", {
      resultado: "adiado-sem-aba",
    });
    return { deferred: "no-twitch-tab" };
  }
  let shouldNotify = false;
  let episode = null;
  await updateRewardsState((s) => {
    const current = s.inventoryFailure;
    if (validInventoryFailure(current) && !current.notifiedAt &&
        Number.isFinite(current.notifyAt) &&
        current.notifyAt <= Date.now() + 1000) {
      current.notifiedAt = Date.now();
      episode = { ...current };
      shouldNotify = true;
    }
  });
  await clearInventoryAlarm(INVENTORY_NOTIFY_ALARM);
  if (shouldNotify) {
    notifyInventoryFailure(episode);
    logEvent("inventario-notificacao", {
      resultado: "prazo-sem-sucesso", falhas: episode.count,
    });
  }
  return { notified: shouldNotify };
}

// Varredura do inventário: só com opção ligada e alguma aba Twitch
// aberta. Não duplica inventário que o usuário já tenha aberto (usa
// aquela aba, sem fechar); inventário já aberto COM o marcador
// lurkerino_ext=inventory é aba nossa de varredura anterior: usa e
// fecha ao fim, como criada (v3.7.6). Sem inventário aberto, cria
// aba inativa com marcador e fecha só ela. Ignorado
// (desligado/rodando/sem-aba) não conta falha nem notifica;
// varredura que começa substitui o retry.
async function runInventoryScan(reason = "alarm") {
  if (inventoryScanClaim) {
    logEvent("inventario-varredura", {
      resultado: "ignorado-rodando", motivoScan: reason,
    });
    return { skipped: "running" };
  }
  inventoryScanClaim = true; // síncrono, antes de qualquer await
  try {
    return await runInventoryScanInner(reason);
  } finally {
    inventoryScanClaim = false;
  }
}

async function runInventoryScanInner(reason) {
  let phase = "preparar";
  let target = null;
  let createdTab = false;
  let scan = null;
  try {
    const data = await getData();
    if (!rewardEnabledForChannel(data.settings, null, "inventory")) {
      logEvent("inventario-varredura", {
        resultado: "ignorado-desligado", motivoScan: reason,
      });
      return { skipped: "off" };
    }
    const before = await readRewardsState();
    if (before.inventoryScan) {
      const pending = before.inventoryScan;
      if (Number.isFinite(pending.deadlineAt) &&
          pending.deadlineAt > Date.now()) {
        logEvent("inventario-varredura", {
          resultado: "ignorado-rodando", motivoScan: reason,
          scanId: pending.scanId || null,
        });
        return { skipped: "running" };
      }
      // Prazo vencido sem o watchdog ter rodado (restart): conta a
      // falha terminal e limpa antes de começar a nova geração.
      await handleInventoryWatchdog();
    }
    const tabs = await chrome.tabs.query({
      url: ["https://www.twitch.tv/*", "https://twitch.tv/*"],
    }).catch(() => []);
    if (!tabs.length) {
      logEvent("inventario-varredura", {
        resultado: "ignorado-sem-aba-twitch", motivoScan: reason,
      });
      return { skipped: "no-twitch-tab" };
    }
    phase = "criar-aba";
    const inventoryTabs = tabs.filter((tab) =>
      isInventoryTabUrl(tab.url));
    // Prefere aba nossa esquecida (com marcador, não descartada)
    // pra varrer nela e fechar ao fim, sem tocar na do usuário;
    // depois a do usuário; descartadas por último (mesma ordem).
    target = inventoryTabs.find((tab) =>
        !tab.discarded && hasInventoryTabMarker(tab.url)) ||
      inventoryTabs.find((tab) => !tab.discarded) ||
      inventoryTabs.find((tab) => hasInventoryTabMarker(tab.url)) ||
      inventoryTabs[0] || null;
    if (!target) {
      const mainWindow = await getMainWindow();
      target = await chrome.tabs.create({
        url: "https://www.twitch.tv/drops/inventory?lurkerino_ext=inventory",
        active: false,
        ...(mainWindow ? { windowId: mainWindow.id } : {}),
      });
      createdTab = true;
      keepTabAwake(target.id);
    } else if (hasInventoryTabMarker(target.url)) {
      // Aba nossa de varredura anterior que ficou aberta: trata
      // como criada (fecha ao fim, salvo se o usuário ativar).
      createdTab = true;
      keepTabAwake(target.id);
    }
    phase = "persistir";
    const startedAt = Date.now();
    scan = await updateRewardsState((state) => {
      if (state.inventoryScan) return null; // outra geração ganhou
      const seq = (state.inventoryScanSeq || 0) + 1;
      state.inventoryScanSeq = seq;
      const created = {
        scanId: "inv-" + seq + "-" +
          (Math.random().toString(36).slice(2, 9) + "xxxx").slice(0, 7),
        tabId: target.id,
        createdTab,
        userActivated: false,
        reason,
        attempt: (validInventoryFailure(state.inventoryFailure)
          ? Math.floor(state.inventoryFailure.count) : 0) + 1,
        startedAt,
        sentAt: null,
        deadlineAt: startedAt + INVENTORY_WATCHDOG_MS,
      };
      state.inventoryScan = created;
      delete state.inventoryTabId;
      // Varredura regular/manual/retry que começa substitui o
      // retry pendente (o episódio continua até um sucesso).
      if (state.inventoryFailure) {
        state.inventoryFailure.retryAt = null;
      }
      return created;
    });
    if (!scan) {
      const limpeza = await cleanupInventoryTab(
        createdTab
          ? { tabId: target.id, createdTab: true, scanId: null }
          : null,
        "corrida");
      logEvent("inventario-varredura", {
        resultado: "ignorado-rodando", motivoScan: reason, limpeza,
      });
      return { skipped: "running" };
    }
    await clearInventoryAlarm(INVENTORY_RETRY_ALARM);
    await scheduleInventoryAlarm(
      INVENTORY_WATCHDOG_ALARM, scan.deadlineAt);
    phase = "enviar";
    // Entrega com ack do content (started/duplicate/busy/
    // wrong-page, trava síncrona lá). Sem receptor repete até o
    // teto (aba carregando); wrong-page/busy também são
    // transitórios em aba recém-criada (v3.7.7: a Twitch roteia
    // a SPA e o content responde de uma rota intermediária —
    // falhar na hora deixava a aba aberta ~10min até o retry).
    // Repete por segundos, não minutos; o retry de 10min fica só
    // pra falha real persistente, sem aba esperando aberta.
    // Aba-sumiu/contexto-invalidado/saiu-da-Twitch não adianta
    // repetir. O mesmo scanId torna repetir seguro.
    const loopStarted = Date.now();
    let tentativas = 0;
    let status = null;
    let erroKind = null;
    let descartada = target.discarded === true;
    let sent = false;
    // Espera um respiro e diz se vale tentar de novo dentro do
    // teto dado, conferindo se a aba ainda existe/está na Twitch.
    const waitAndRetry = async (capMs) => {
      const elapsed = Date.now() - loopStarted;
      if (elapsed >= capMs) return false;
      let tab = null;
      try { tab = await chrome.tabs.get(target.id); }
      catch { erroKind = "aba-sumiu"; status = "erro-envio"; return false; }
      descartada = tab.discarded === true;
      if (!isTwitchOrBlankTabUrl(tab.pendingUrl || tab.url)) {
        status = "wrong-page";
        erroKind = "pagina-errada";
        return false;
      }
      await new Promise((r) => setTimeout(r,
        Math.min(INVENTORY_SEND_RETRY_MS, capMs - elapsed)));
      return Date.now() - loopStarted < capMs;
    };
    while (true) {
      tentativas += 1;
      try {
        const ack = await chrome.tabs.sendMessage(target.id, {
          type: "rewardsInventoryScan", reason, createdTab,
          scanId: scan.scanId,
        });
        if (ack && typeof ack === "object" &&
            typeof ack.status === "string") {
          if (ack.scanId && ack.scanId !== scan.scanId) {
            status = "ack-divergente";
            erroKind = "outro";
            break;
          }
          status = ack.status;
          if (status === "started" || status === "duplicate") {
            sent = true;
            break;
          }
          if (status === "busy") {
            erroKind = "ocupado";
            if (await waitAndRetry(INVENTORY_WRONG_PAGE_LOOP_MS)) {
              continue;
            }
            break;
          }
          if (status === "wrong-page") {
            erroKind = "pagina-errada";
            // Aba do usuário fora do inventário: ele navegou,
            // não fica insistindo. Aba criada por nós: espera a
            // rota assentar e tenta de novo em segundos.
            if (createdTab &&
                await waitAndRetry(INVENTORY_WRONG_PAGE_LOOP_MS)) {
              continue;
            }
            break;
          }
          status = "ack-desconhecido";
          erroKind = "outro";
          break;
        }
        status = "sem-ack"; // content antigo: watchdog cobre
        sent = true;
        break;
      } catch (error) {
        erroKind = classifyInventorySendError(error);
        status = "erro-envio";
        if (erroKind === "aba-sumiu" ||
            erroKind === "contexto-invalidado") break;
        if (!(await waitAndRetry(INVENTORY_SEND_LOOP_MS))) break;
      }
    }
    const msLoop = Date.now() - loopStarted;
    if (sent) {
      const sentAt = Date.now();
      const deadlineAt = sentAt + INVENTORY_WATCHDOG_MS;
      const updated = await updateRewardsState((state) => {
        if (state.inventoryScan &&
            state.inventoryScan.scanId === scan.scanId) {
          state.inventoryScan.sentAt = sentAt;
          state.inventoryScan.deadlineAt = deadlineAt;
          return true;
        }
        return false; // relatório já chegou (duplicate em cache)
      });
      if (updated) {
        await scheduleInventoryAlarm(
          INVENTORY_WATCHDOG_ALARM, deadlineAt);
      }
      logEvent("inventario-varredura", {
        resultado: "enviada", motivoScan: reason,
        scanId: scan.scanId, tentativa: scan.attempt,
        abaCriada: createdTab, tentativas, msLoop, status,
        descartada,
      });
      return { ok: true, createdTab, scanId: scan.scanId, status };
    }
    // Captura userActivated antes de a falha limpar o scan; a aba
    // criada fecha mesmo com retry agendado (v3.7.6).
    const scanLimpeza = await scanWithFreshActivation(scan);
    const transition = await recordInventoryFailure({
      scanId: scan.scanId, reason, kind: erroKind || "outro",
    });
    // Busy: outra geração varrendo na aba — não fecha a aba dela.
    let limpeza;
    if (status === "busy") {
      limpeza = "desanexada-ocupada";
      logEvent("inventario-limpeza", {
        resultado: limpeza, motivo: "nao-entregue",
        scanId: scan.scanId,
      });
    } else {
      limpeza = await cleanupInventoryTab(scanLimpeza, "nao-entregue");
    }
    logEvent("inventario-varredura", {
      resultado: "nao-entregue", motivoScan: reason,
      scanId: scan.scanId, tentativa: scan.attempt,
      abaCriada: createdTab, tentativas, msLoop, status,
      erroKind: erroKind || "outro", descartada, limpeza,
      falhas: transition && transition.decision
        ? transition.decision.next.count : null,
      notificou: !!(transition && transition.decision &&
        transition.decision.notify),
      retryAgendado: !!(transition && transition.decision &&
        transition.decision.scheduleRetry),
    });
    return {
      ok: false, createdTab, scanId: scan.scanId, status,
      error: erroKind || "outro",
    };
  } catch (error) {
    const kind = classifyInventorySendError(error);
    if (phase === "preparar") {
      logEvent("inventario-varredura", {
        resultado: "excecao-preparar", motivoScan: reason,
        erroKind: kind,
      });
      return { error: kind };
    }
    // Exceção criando/persistindo/enviando: conta a falha, limpa o
    // estado (recordInventoryFailure) e a aba criada.
    const scanLimpeza = scan
      ? await scanWithFreshActivation(scan) : null;
    const transition = await recordInventoryFailure({
      scanId: scan ? scan.scanId : null, reason, kind,
    }).catch(() => null);
    const limpeza = await cleanupInventoryTab(
      scanLimpeza || (createdTab && target
        ? { tabId: target.id, createdTab: true, scanId: null }
        : null),
      "excecao");
    logEvent("inventario-varredura", {
      resultado: "nao-entregue", motivoScan: reason,
      scanId: scan ? scan.scanId : null,
      tentativa: scan ? scan.attempt : null,
      abaCriada: createdTab, tentativas: 0, msLoop: 0,
      status: "excecao-" + phase, erroKind: kind,
      descartada: !!(target && target.discarded), limpeza,
      falhas: transition && transition.decision
        ? transition.decision.next.count : null,
      notificou: !!(transition && transition.decision &&
        transition.decision.notify),
      retryAgendado: !!(transition && transition.decision &&
        transition.decision.scheduleRetry),
    });
    return { ok: false, createdTab, error: kind };
  }
}

// Relatório do content: sucesso zera o episódio e cancela
// retry/prazo (e o watchdog, se for a geração pendente). Duplicado
// e geração superada por sucesso mais novo são no-op; atrasado de
// geração antiga sem sucesso mais novo conta sucesso sem mexer
// numa varredura mais nova pendente nem fechar a aba dela.
async function handleInventoryReport(message, senderTabId) {
  const scanId = validInventoryScanId(message && message.scanId)
    ? message.scanId : null;
  let transition = null;
  await updateRewardsState((state) => {
    const scan = state.inventoryScan || null;
    const seq = scanId ? inventoryScanSeq(scanId) : null;
    const lastSuccessSeq = state.inventoryLastSuccessSeq || 0;
    if (seq != null && seq <= lastSuccessSeq) {
      transition = {
        action: seq === lastSuccessSeq ? "duplicado" : "superado",
      };
      return;
    }
    const isCurrent = !!(scan && (!scanId || scan.scanId === scanId));
    if (isCurrent && senderTabId != null &&
        scan.tabId !== senderTabId) {
      transition = { action: "aba-divergente" };
      return;
    }
    // Pendente coerente: ignorado persistente (expirado/conectar)
    // nunca volta pra lista nem gera aviso de prazo.
    const ignored = activeIgnoredDropKeys(state);
    const pending = (Array.isArray(message.pending)
      ? message.pending.slice(0, 50) : [])
      .filter((drop) => drop && typeof drop === "object" &&
        !ignored.has(drop.ignoreKey))
      .map((drop) => ({
        campaign: drop.campaign
          ? String(drop.campaign).slice(0, 120) : null,
        ignoreKey: /^[a-z0-9-]{3,80}$/i.test(drop.ignoreKey || "")
          ? drop.ignoreKey : null,
        expiresAt: Number.isFinite(drop.expiresAt)
          ? drop.expiresAt : null,
      }));
    const progress = Array.isArray(message.progress)
      ? message.progress.slice(0, 50) : [];
    state.lastInventoryScanAt = Date.now();
    state.pendingDrops = pending;
    if (progress.length) state.progress = progress;
    if (seq != null) state.inventoryLastSuccessSeq = seq;
    state.inventoryFailure = null;
    if (isCurrent) state.inventoryScan = null;
    delete state.inventoryTabId;
    transition = {
      action: isCurrent ? "sucesso"
        : scanId ? "sucesso-atrasado" : "sucesso-legado",
      scan: isCurrent ? scan : null,
      pending,
    };
  });
  logEvent("inventario-relatorio", {
    ...diagFields(message), scanId,
    resultado: transition ? transition.action : "desconhecido",
  });
  if (!transition || !transition.pending) {
    return { ignored: transition ? transition.action : "desconhecido" };
  }
  await clearInventoryAlarm(INVENTORY_RETRY_ALARM);
  await clearInventoryAlarm(INVENTORY_NOTIFY_ALARM);
  if (transition.scan) {
    await clearInventoryAlarm(INVENTORY_WATCHDOG_ALARM);
  }
  const now = Date.now();
  for (const drop of transition.pending) {
    if (dropExpiryState(drop.expiresAt, now) === "soon") {
      notifyReward("expiring", t("rewardDropExpiringTitle"),
        t("rewardDropExpiringBody", {
          campaign: drop.campaign || t("rewardDropGeneric"),
        }));
    }
  }
  // Sem scan atual (atrasado/legado) cleanup só loga aba-usuario,
  // sem tocar na aba de uma varredura mais nova pendente.
  const limpeza = await cleanupInventoryTab(
    transition.scan, "relatorio");
  return { ok: true, action: transition.action, limpeza };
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
      // Import limpa o estado da mensagem: attemptId antigo não
      // valida mais nada na lista nova.
      chatSendState: {},
    });
    // v3.7.5: import reseta o agregador do scan (força a próxima
    // emissão); recompensas importam desligadas, então o ensure
    // logo abaixo já loga o "desligado" inicial se o diagnóstico
    // importado estiver ligado.
    await resetDebugScanState(settings.diagnosticEnabled === true);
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
  await updateStorageObject("chatSendState", (state) => {
    delete state[login];
  }).catch(() => {});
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
  if (alarm.name === INVENTORY_RETRY_ALARM) {
    await handleInventoryRetry();
    return;
  }
  if (alarm.name === INVENTORY_NOTIFY_ALARM) {
    await handleInventoryNotify();
    return;
  }
  if (alarm.name === INVENTORY_WATCHDOG_ALARM) {
    await handleInventoryWatchdog();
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
        "chatMessageResult", "chatSendIntent", "qualityResult",
        "getPendingChat",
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
        case "chatSendIntent": {
          // Intenção "enviando" ANTES do clique: handler rápido,
          // SEM waitForCheck — o content só clica depois deste ack,
          // e segurar o ack atrás de uma checagem longa travaria o
          // envio (ou pior, o content desistiria sem clicar).
          const tabId = sender.tab && sender.tab.id;
          const login = String(message.login || "").toLowerCase();
          const urlLogin = loginFromSenderUrl(
            sender.tab && sender.tab.url);
          let ack = false;
          if (login && login === urlLogin &&
              typeof message.attemptId === "string") {
            ack = await updateStorageObject(
              "chatSendState", (state) => {
                pruneChatSendState(state, Date.now());
                const decision = decideChatSendIntent(
                  state[login], message.attemptId, Date.now(), tabId);
                if (decision.ack) state[login] = decision.next;
                return decision.ack;
              }).catch(() => false);
          }
          logEvent("mensagem-chat-intencao", { canal: login, ack });
          sendResponse({ ack });
          break;
        }
        case "chatMessageResult": {
          await waitForCheck();
          const tabId = sender.tab && sender.tab.id;
          const login = String(message.login || "").toLowerCase();
          const urlLogin = loginFromSenderUrl(
            sender.tab && sender.tab.url);
          const mode = message.mode === "fill" ? "fill" : "send";
          const estado = String(message.estado || "");
          const motivo = sanitizeChatMotivo(message.motivo);
          let decision = null;
          // Valida login (URL do remetente) + attemptId (registro
          // emitido): resultado velho, de outra aba/canal ou sem
          // tentativa correspondente é ignorado, nunca sobrescreve
          // um incerto nem mexe no relógio de 24h.
          if (login && login === urlLogin &&
              typeof message.attemptId === "string") {
            decision = await updateStorageObject(
              "chatSendState", (state) => {
                pruneChatSendState(state, Date.now());
                const decided = decideChatSendResult(
                  state[login],
                  { attemptId: message.attemptId, estado, motivo,
                    mode, tabId, final: message.final === true },
                  Date.now());
                if (decided.accept) state[login] = decided.next;
                return decided;
              }).catch(() => null);
          }
          if (!decision || !decision.accept) {
            logEvent("mensagem-chat-ignorada", {
              canal: login || urlLogin || "?", estado, motivo, mode,
            });
            sendResponse({ accepted: false });
            break;
          }
          const data = await getData();
          const channel = data.channels.find((c) => c.login === login);
          if (channel) {
            if (decision.updateClock) {
              channel.lastChatMessageAt = Date.now();
              channel.lastChatMessageOk = true;
            } else if (decision.markFailed &&
                !channel.lastChatMessageOk) {
              channel.lastChatMessageOk = false;
            }
            await saveChannels(data.channels);
          }
          logEvent("mensagem-chat", {
            canal: login, estado, motivo, mode,
            origem: decision.next.origem || "?",
            ok: estado === "ok",
          });
          if (decision.notify && data.settings.notifications) {
            notifyChatOutcome(decision.notify, channel, login);
          }
          sendResponse({ accepted: true });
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
          // v3.7.5: bytes por chave sob demanda pro painel
          // (sem unlimitedStorage, sem podar nada).
          const [stored, bytesByKey] = await Promise.all([
            chrome.storage.local.get("debugLog"),
            storageBytesByKey(),
          ]);
          sendResponse({
            log: stored.debugLog || [],
            storageBytesByKey: bytesByKey,
          });
          break;
        }
        case "clearDebugLog": {
          await getData();
          await chrome.storage.local.set({ debugLog: [] });
          // Limpar o log reseta o agregador: a próxima observação
          // do scan volta a emitir (inicial), em vez de ficar
          // silenciosa com assinatura velha.
          await resetDebugScanState();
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
          sendResponse(pending ? {
            text: pending.text,
            mode: pending.mode || "send",
            attemptId: pending.attemptId || null,
            login: pending.login,
            origem: pending.origem || "abertura",
          } : {});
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
          // v3.7.5: ligar o diagnóstico reseta o agregador do
          // scan antes do ensure — pausado/desligado já emite o
          // inicial aqui, ativo emite no próximo scan.
          if (data.settings.diagnosticEnabled !== true &&
              settings.diagnosticEnabled === true) {
            await resetDebugScanState(true);
          }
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
  // Usuário ativou a aba criada pra varrer o inventário: ela vira
  // dele e a limpeza nunca fecha (v3.7.6). Antes dos guardas do
  // lurk, que não têm relação com a aba do inventário.
  try { await noteInventoryTabActivated(tabId); } catch {}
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
