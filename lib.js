// Lurkerino — funções puras e utilidades (sem estado da extensão).
// Separado do background.js na v3.2 pra facilitar teste e manutenção.
const MIN_INTERVAL_SEC = 5;
const MAX_INTERVAL_SEC = 4 * 60 * 60;

function clampInterval(sec) {
  const value = Math.round(Number(sec) || 30);
  return Math.min(MAX_INTERVAL_SEC, Math.max(MIN_INTERVAL_SEC, value));
}

function startOfNextDay() {
  const next = new Date();
  next.setHours(24, 0, 0, 0);
  return next.getTime();
}

function isSuppressed(channel) {
  return (channel.suppressedUntil || 0) > Date.now();
}

function normalizeStreamMeta(stream) {
  if (!stream) return { game: null, title: null, viewers: null };
  const rawGame = stream.game ?? stream.category ?? null;
  const game =
    rawGame && typeof rawGame === "object"
      ? rawGame.name || rawGame.title || null
      : rawGame;
  const viewers = Number(stream.viewersCount ?? stream.viewers);
  return {
    game: game ? String(game).slice(0, 100) : null,
    title: stream.title ? String(stream.title).slice(0, 200) : null,
    viewers: Number.isFinite(viewers) && viewers >= 0 ? viewers : null,
  };
}

function parseUptimeMs(text) {
  if (!text) return null;
  let total = 0;
  let found = false;
  const units = [
    [/(\d+)\s*(?:days?|dias?|d(?![a-z]))/i, 86400000],
    [/(\d+)\s*(?:hours?|horas?|h(?![a-z]))/i, 3600000],
    [/(\d+)\s*(?:minutes?|minutos?|min|m(?![a-z]))/i, 60000],
    [/(\d+)\s*(?:seconds?|segundos?|sec|s(?![a-z]))/i, 1000],
  ];
  for (const [pattern, ms] of units) {
    const match = String(text).match(pattern);
    if (match) { total += Number(match[1]) * ms; found = true; }
  }
  return found ? total : null;
}

async function fetchStreamMetadata(login) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(
      "https://api.ivr.fi/v2/twitch/user?login=" + encodeURIComponent(login),
      { cache: "no-store", signal: controller.signal }
    );
    if (!response.ok) return null;
    const data = await response.json();
    const user = Array.isArray(data) ? data[0] : data;
    return user && user.stream ? normalizeStreamMeta(user.stream) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function inQuietHours(settings) {
  if (!settings.quietEnabled) return false;
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const parse = (value) => {
    const [h, m] = String(value || "0:0").split(":").map(Number);
    return h * 60 + m;
  };
  const start = parse(settings.quietStart);
  const end = parse(settings.quietEnd);
  return start <= end
    ? minutes >= start && minutes < end
    : minutes >= start || minutes < end;
}

function parseLogins(input) {
  const parts = String(input || "")
    .split(/[\s,;]+/)
    .map((part) =>
      part
        .trim()
        .toLowerCase()
        .replace(/^(https?:\/\/)?((www|m|go)\.)?twitch\.tv\//, "")
        .replace(/^popout\//, "")
        .replace(/^@/, "")
        .replace(/[\/?#].*$/, "")
    )
    .filter(Boolean);
  // Páginas da própria Twitch não são canais: sem isso, botão
  // direito num link twitch.tv/videos/... adicionava "videos".
  const reserved = new Set([
    "videos", "directory", "settings", "subscriptions", "inventory",
    "wallet", "drops", "search", "following", "friends", "messages",
    "notifications", "login", "signup", "activate", "downloads",
    "turbo", "prime", "store", "bits", "moderator", "dashboard",
    "popout", "embed", "clips", "schedule", "about", "u", "p",
  ]);
  const isValid = (login) =>
    /^[a-z0-9_]{4,25}$/.test(login) && !reserved.has(login);
  return {
    valid: parts.filter(isValid),
    rejected: parts.filter((login) => !isValid(login)),
  };
}

// Retry-After pode vir em segundos ou data HTTP; teto de 30 min.
function parseRetryAfterMs(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(value) - now;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.min(ms, 30 * 60 * 1000);
}

// Avatar só da CDN da Twitch: backup/API não viram pixel de rastreio.
function isTwitchCdnUrl(value) {
  if (typeof value !== "string" || value.length > 500) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username && !url.password &&
      (url.hostname === "twitchcdn.net" ||
        url.hostname.endsWith(".twitchcdn.net") ||
        url.hostname === "jtvnw.net" ||
        url.hostname.endsWith(".jtvnw.net"))
    );
  } catch { return false; }
}

function clampMaxTabs(value) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(50, Math.max(0, n)) : 0;
}

// Aba de lurk que o usuário assumiu pra assistir (ativou/desmutou na
// mão): a extensão não remuta, não mexe na qualidade, não fecha nem
// reprepara essa aba até ela fechar ou a live acabar.
function isUserAssumedTab(channel, tabId) {
  return !!channel && tabId != null && channel.assumedTabId === tabId;
}

// Login do canal numa URL de aba da Twitch, ou null. Aceita
// /canal, /canal/ (barra final), /canal/chat e
// /popout/canal/chat, em www/sem www/m, com qualquer query.
// É a base do dedupe (v3.7.7): antes de abrir, TODAS as abas são
// varridas por esta função — aba manual, assumida ou de live
// anterior do mesmo canal conta como presente e nada duplica.
// Páginas da própria Twitch (/drops/..., /directory/...) e
// subpáginas do canal que não são a live (/canal/videos) não
// contam.
function channelLoginFromTabUrl(url) {
  try {
    const parsed = new URL(url);
    if (!/^(www\.|m\.)?twitch\.tv$/i.test(parsed.hostname)) {
      return null;
    }
    const parts = parsed.pathname.toLowerCase()
      .split("/").filter(Boolean);
    let login = null;
    if (parts.length === 1) login = parts[0];
    else if (parts.length === 2 && parts[1] === "chat") {
      login = parts[0];
    } else if (parts.length === 3 && parts[0] === "popout" &&
               parts[2] === "chat") {
      login = parts[1];
    }
    if (!login || !/^[a-z0-9_]{4,25}$/.test(login)) return null;
    const reserved = new Set([
      "videos", "directory", "settings", "subscriptions",
      "inventory", "wallet", "drops", "search", "following",
      "friends", "messages", "notifications", "login", "signup",
      "activate", "downloads", "turbo", "prime", "store", "bits",
      "moderator", "dashboard", "popout", "embed", "clips",
      "schedule", "about",
    ]);
    return reserved.has(login) ? null : login;
  } catch { return null; }
}

// URL ainda dentro da Twitch (qualquer página) ou aba recém-criada
// ainda sem URL final (about:blank/vazia)? Usado na limpeza do
// inventário: aba criada por nós fecha mesmo se a Twitch
// redirecionou pra outra página dela; só não fecha se navegou pra
// fora da Twitch (ação do usuário).
function isTwitchOrBlankTabUrl(url) {
  if (!url || url === "about:blank") return true;
  try {
    return /^(www\.|m\.)?twitch\.tv$/i.test(new URL(url).hostname);
  } catch { return false; }
}

// Só remuta aba de lurk em segundo plano que continua sendo lurk:
// aba ativa (usuário assistindo) ou assumida nunca é remutada.
function shouldRemuteLurkTab(channel, tab) {
  if (!channel || !tab) return false;
  if (channel.mode !== "lurk" || !channel.openedByExt) return false;
  if (channel.tabId !== tab.id) return false;
  if (isUserAssumedTab(channel, tab.id)) return false;
  if (tab.active) return false;
  return !(tab.mutedInfo && tab.mutedInfo.muted === true);
}

// ---------- recompensas (baú de pontos + Drops) ----------
// Tudo opt-in e desligado por padrão. Exceção por canal:
// "inherit" (segue o global) | "on" (força) | "off" (bloqueia).
// v3.7.4 (pedido do Bio): baú/Drops ativados valem em QUALQUER aba
// da Twitch aberta — aba manual, aba assumida pra assistir e canal
// fora da lista seguem o global (exceção "off" continua bloqueando,
// "on" continua forçando). A aba assumida segue intocada no resto
// (mute/qualidade/fechar/mensagem); só a recompensa resgata nela.
// Canal fora da lista chega aqui como channel=null.
function rewardEnabledForChannel(settings, channel, kind, assumed = false) {
  if (!settings || settings.rewardsPaused === true) return false;
  const globalOn =
    kind === "bonus" ? settings.claimBonus === true
    : kind === "drops" ? settings.claimDrops === true
    : kind === "inventory" ? settings.claimDropsInventory === true
    : false;
  if (kind === "inventory") return globalOn;
  const override = channel ? channel.rewards : null;
  if (override === "off") return false;
  if (override === "on") return true;
  return globalOn;
}

const REWARD_SPEND_WORDS =
  /\b(spend|gastar|gaste|usar pontos|redeem points|canjear|comprar|buy)\b/i;

// Identificação semântica do baú: precisa do ícone de bônus DENTRO do
// resumo de pontos. Nunca button genérico, nunca só aria-label, e
// qualquer sinal de "gastar pontos" reprova na hora.
function isClaimableBonusButton(desc) {
  if (!desc || desc.hasBonusIcon !== true) return false;
  if (desc.inPointsSummary !== true) return false;
  const label = String(desc.ariaLabel || "") + " " + String(desc.text || "");
  if (REWARD_SPEND_WORDS.test(label)) return false;
  if (desc.disabled === true) return false;
  return true;
}

// Botão de resgatar Drop: texto/rótulo de resgate + contexto de Drop
// (data-a-target, ancestral ou campanha). Sem contexto, não clica.
function isDropClaimButton(desc) {
  if (!desc || desc.disabled === true) return false;
  const label = (String(desc.ariaLabel || "") + " " +
    String(desc.text || "")).trim();
  if (REWARD_SPEND_WORDS.test(label)) return false;
  const claimWords =
    /^(claim|resgatar|reclamar|coletar|collect)\b/i.test(label) ||
    /\b(claim now|resgatar agora|reclamar ahora)\b/i.test(label);
  if (!claimWords) return false;
  const context = String(desc.dataTarget || "") + " " +
    String(desc.contextText || "");
  return /drop/i.test(context);
}

function rewardCooldownOk(lastAttemptAt, now, cooldownMs) {
  if (!lastAttemptAt) return true;
  return now - lastAttemptAt >= cooldownMs;
}

// Estado de expiração de um Drop: "expired" | "soon" (<24h) | "ok" |
// "unknown" (sem data legível — nunca inventar prazo).
function dropExpiryState(expiresAt, now) {
  if (!Number.isFinite(expiresAt)) return "unknown";
  if (expiresAt <= now) return "expired";
  if (expiresAt - now < 24 * 60 * 60 * 1000) return "soon";
  return "ok";
}

// Progresso visível de Drop, best-effort: "75%", "2h 30m / 4h",
// "1:30 / 4:00". Sem leitura confiável, devolve null.
function parseDropProgress(text) {
  const value = String(text || "");
  const percent = value.match(/(\d{1,3})\s*%/);
  if (percent) {
    const n = Number(percent[1]);
    return n >= 0 && n <= 100 ? n : null;
  }
  const pair = value.match(
    /(\d+(?:[.,]\d+)?)\s*(h|min|m)?\s*(?:\/|de|of)\s*(\d+(?:[.,]\d+)?)\s*(h|min|m)?/i
  );
  if (!pair) return null;
  const toMinutes = (num, unit) => {
    const n = parseFloat(String(num).replace(",", "."));
    if (!Number.isFinite(n)) return null;
    return /^(min|m)$/i.test(unit || "h") ? n : n * 60;
  };
  const done = toMinutes(pair[1], pair[2]);
  const total = toMinutes(pair[3], pair[4] || pair[2]);
  if (done == null || !total || total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

// Totais de hoje pro painel/popup, a partir do histórico local.
function rewardHistoryTotals(entries, now = Date.now()) {
  const day = new Date(now).toDateString();
  const totals = { bonus: 0, drops: 0, failed: 0 };
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || new Date(entry.at).toDateString() !== day) continue;
    if (entry.ok !== true) { totals.failed += 1; continue; }
    if (entry.kind === "bonus") totals.bonus += 1;
    else if (entry.kind === "drop") totals.drops += 1;
  }
  return totals;
}

// "em 2 dias" / "in 5 hours" / "en 3 días" -> timestamp estimado.
function parseExpiryEstimate(text, now = Date.now()) {
  const value = String(text || "").toLowerCase();
  const match = value.match(
    /(\d+)\s*(dia|dias|day|days|días|hora|horas|hour|hours|minuto|minutos|minute|minutes)/
  );
  if (!match) return null;
  const n = Number(match[1]);
  const unit = match[2];
  const ms = /^(dia|dias|day|days|días)$/.test(unit) ? n * 86400000
    : /^(hora|horas|hour|hours)$/.test(unit) ? n * 3600000
    : n * 60000;
  return now + ms;
}

// ---------- Drop expirado / modal (v3.7.4) ----------
// Caso real: inventário tentava de novo um Drop cuja recompensa já
// tinha expirado ("Esta recompensa expirou em 20 de out. de 2026 e
// não está mais disponível para resgate.") — o clique só abria o
// modal, contava falha e o Drop continuava pendente pra sempre.
// Estas funções puras classificam cartão/modal ANTES de clicar de
// novo; o content.js usa as mesmas (lib.js entra antes dele no
// manifest) e o background guarda os ignorados persistentes.

// Hash estável (djb2) pra identificar campanha/recompensa sem
// guardar texto cru no log.
function campaignHashOf(text) {
  if (!text) return null;
  let hash = 5381;
  const value = String(text);
  for (let i = 0; i < value.length; i++) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

// Chave estável do ignorado persistente: campanha + identidade da
// recompensa (nome/título do cartão quando houver).
function rewardIgnoreKey(campaign, rewardName) {
  const base = [campaign, rewardName]
    .map((part) => String(part || "").replace(/\s+/g, " ").trim().toLowerCase())
    .filter(Boolean)
    .join("|");
  return base ? "drop-" + campaignHashOf(base) : null;
}

const DROP_MONTHS = {
  jan: 0, feb: 1, fev: 1, mar: 2, apr: 3, abr: 3, may: 4, mai: 4,
  jun: 5, jul: 6, aug: 7, ago: 7, sep: 8, set: 8, sept: 8,
  oct: 9, out: 9, nov: 10, dec: 11, dez: 11, ene: 0, dic: 11,
};

// Data completa logo depois de uma palavra de prazo ("expirou em
// 20 de out. de 2026", "expires Oct 20, 2026", "termina el 20 de
// octubre de 2026"). Só olha perto da palavra de prazo pra data de
// INÍCIO da campanha (passada) não virar falso expirado.
function dropDeadlineFromText(text) {
  const value = String(text || "").toLowerCase();
  const keyword =
    /(expir\w*|termin\w*|encerr\w*|finaliz\w*|venc\w*|caduc\w*|ends?|ended|available until|disponível até|disponible hasta|hasta el|até o dia)/g;
  let match;
  while ((match = keyword.exec(value)) !== null) {
    const window = value.slice(match.index, match.index + 64);
    // "20 de out. de 2026" / "20 de octubre de 2026" / "20 out 2026"
    let date = window.match(
      /(\d{1,2})\s*(?:de\s+)?([a-zç]{3,9})\.?\s*(?:de\s+)?(\d{4})/);
    if (date && DROP_MONTHS[date[2].slice(0, 3)] != null) {
      return new Date(Number(date[3]),
        DROP_MONTHS[date[2].slice(0, 3)], Number(date[1])).getTime();
    }
    // "Oct 20, 2026" / "October 20 2026"
    date = window.match(/([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
    if (date && DROP_MONTHS[date[1].slice(0, 3)] != null) {
      return new Date(Number(date[3]),
        DROP_MONTHS[date[1].slice(0, 3)], Number(date[2])).getTime();
    }
    // ISO "2026-10-20" e numérica "20/10/2026" (dia/mês, PT/ES).
    date = window.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (date) {
      return new Date(Number(date[1]),
        Number(date[2]) - 1, Number(date[3])).getTime();
    }
    date = window.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (date) {
      return new Date(Number(date[3]),
        Number(date[2]) - 1, Number(date[1])).getTime();
    }
  }
  return null;
}

// "expired" | "unavailable" | null. Cuidado: data de término FUTURA
// da campanha ("termina em 20 de dez. de 2027", "expira em 2 dias")
// NÃO é expirado — só passado explícito, indisponível explícito ou
// prazo legível já vencido.
function dropUnavailableState(text, now = Date.now()) {
  const value = String(text || "").toLowerCase();
  if (!value.trim()) return null;
  const unavailable =
    /(não está mais disponível|nao esta mais disponivel|não está disponível|nao esta disponivel|indisponível|indisponivel|no longer available|not available anymore|isn't available|is not available|unavailable|ya no está disponible|no está disponible|no disponible)/;
  const expiredWords =
    /\b(expirou|expirado|expirada|expired|expiró|caducó|caducado|caducada|venceu|terminou|encerrado|encerrada|ended)\b/;
  if (expiredWords.test(value)) return "expired";
  const deadline = dropDeadlineFromText(value);
  if (deadline != null) {
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    if (deadline < startOfToday.getTime()) return "expired";
    // Prazo futuro legível manda: não é expirado mesmo se o cartão
    // tiver outra frase genérica de disponibilidade.
    if (!unavailable.test(value)) return null;
  }
  if (unavailable.test(value)) return "unavailable";
  return null;
}

// Vincular/conectar conta: NUNCA clicar. Vale pro texto do modal e
// pro rótulo do botão ("Conectar", "Connect", "Conectar cuenta").
function isConnectAccountText(text) {
  const value = String(text || "").toLowerCase();
  return /(conectar|conecte|connect|vincular|vincule|link your|link account|enlazar|vincula)/.test(value) &&
    /(conta|account|cuenta|conectar|connect|vincular|link|enlazar)/.test(value);
}

function isConnectButtonLabel(label) {
  const value = String(label || "").trim().toLowerCase();
  return /^(conectar|conecte|connect|vincular|vincule|vincula|link|enlazar|conectar cuenta|connect account)\b/.test(value);
}

// Botão de confirmação de resgate CLARO dentro do modal. Fechar,
// cancelar, conectar e gastar pontos nunca são confirmação.
function isClaimConfirmLabel(label) {
  const value = String(label || "").trim().toLowerCase();
  if (!value) return false;
  if (isConnectButtonLabel(value)) return false;
  if (REWARD_SPEND_WORDS.test(value)) return false;
  if (/^(fechar|close|cerrar|cancelar|cancel|voltar|back|agora não|not now|ahora no)\b/.test(value)) {
    return false;
  }
  return /^(confirmar|confirm|confirmar resgate|confirm claim|resgatar|resgatar agora|claim|claim now|reclamar|reclamar ahora|coletar|collect|receber|receber oferta|get|obter|obtener)\b/.test(value);
}

function isCloseLabel(label) {
  const value = String(label || "").trim().toLowerCase();
  return /^(fechar|close|cerrar|×|x)$/.test(value) ||
    /\b(fechar|close|cerrar)\b/.test(value) && value.length <= 24;
}

// Classifica o modal que abriu depois do clique. Prioridade:
// expirado/indisponível > conectar > confirmar > desconhecido.
// Devolve também o índice do botão de confirmar/fechar, se houver.
function classifyRewardModal(text, buttonLabels, now = Date.now()) {
  const labels = Array.isArray(buttonLabels) ? buttonLabels : [];
  const closeIndex = labels.findIndex((label) => isCloseLabel(label));
  const unavailable = dropUnavailableState(text, now);
  if (unavailable) {
    return { kind: unavailable, confirmIndex: -1, closeIndex };
  }
  const connectIndex = labels.findIndex(
    (label) => isConnectButtonLabel(label));
  if (connectIndex >= 0 || isConnectAccountText(text)) {
    return { kind: "connect", confirmIndex: -1, closeIndex };
  }
  const confirmIndex = labels.findIndex(
    (label) => isClaimConfirmLabel(label));
  if (confirmIndex >= 0) {
    return { kind: "confirm", confirmIndex, closeIndex };
  }
  return { kind: "unknown", confirmIndex: -1, closeIndex };
}

// Texto de modal/cartão pro log diagnóstico: sanitizado (sem URL,
// e-mail, @menção nem número longo) e com teto.
function sanitizeDiagText(text, maxLength = 140) {
  return String(text || "")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, " ")
    .replace(/@\w+/g, " ")
    .replace(/\d{6,}/g, " ")
    .replace(/[|=\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

// Ignorado persistente ativo? Expirado é permanente (until=null);
// conectar/modal desconhecido têm backoff (until no futuro).
function ignoredDropActive(entry, now = Date.now()) {
  if (!entry || typeof entry !== "object") return false;
  return entry.until == null || entry.until > now;
}

// ---------- log do scan de recompensas (v3.7.5) ----------
// O alarme de 1 min continua varrendo, mas o log diagnóstico não
// registra mais cada scan: só a mudança de assinatura (estado +
// nº de abas) e um resumo (heartbeat) a cada >=15 min desde o
// último log, só com o scan ativo. O agregador vive em
// storage.local.debugScanState (chave pequena, fora do
// rewardsState pra não disparar re-render do painel) e esta função
// pura decide a emissão; o background só persiste/loga o resultado.
//
// prev: agregador guardado (ou null/corrompido = primeira emissão).
// observation: { estado: "ativo"|"pausado"|"desligado", abas,
//   scanned } — scanned só é true quando o scan ativo de fato
//   rodou (pausado/desligado via ensureRewardsAlarms não conta
//   como scan nem mexe em abasMin/abasMax/ultimoScanAt).
// now injetável pra teste determinístico.
//
// A janela de agregação (janelaInicio/scans/transicoes/abasMin/
// abasMax) só reinicia no resumo: transição logada no meio não
// zera os contadores, senão o resumo nunca mostraria transições.
// Transição e heartbeat podem coincidir no mesmo scan: emite os
// dois (a transição primeiro), o resumo já incluindo ela.
const REWARDS_SCAN_HEARTBEAT_MS = 15 * 60 * 1000;
const DEBUG_SCAN_ESTADOS = ["ativo", "pausado", "desligado"];

function emptyDebugScanState() {
  return {
    estado: null, abasUltimo: null, ultimoLogAt: null,
    janelaInicio: null, scans: 0, transicoes: 0,
    abasMin: null, abasMax: null, ultimoScanAt: null,
  };
}

function decideRewardsScanLog(prev, observation, now = Date.now()) {
  const finiteOrNull = (value) =>
    Number.isFinite(value) ? value : null;
  const countOrZero = (value) =>
    Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  const base = prev && typeof prev === "object" ? prev : {};
  // Estado válido sem ultimoLogAt é agregador corrompido/resetado:
  // trata como primeira emissão em vez de confiar na assinatura.
  const first = !DEBUG_SCAN_ESTADOS.includes(base.estado) ||
    finiteOrNull(base.ultimoLogAt) == null;
  const estado = DEBUG_SCAN_ESTADOS.includes(observation.estado)
    ? observation.estado : "desligado";
  const abas = countOrZero(observation.abas);
  const scanned = observation.scanned === true;
  const changed = !first &&
    (base.estado !== estado || base.abasUltimo !== abas);
  const emitTransition = first || changed;
  const emitResumo = !first && estado === "ativo" && scanned &&
    now - base.ultimoLogAt >= REWARDS_SCAN_HEARTBEAT_MS;

  const janelaInicio = first || finiteOrNull(base.janelaInicio) == null
    ? now : base.janelaInicio;
  const scans = (first ? 0 : countOrZero(base.scans)) +
    (scanned ? 1 : 0);
  const transicoes = (first ? 0 : countOrZero(base.transicoes)) +
    (changed ? 1 : 0);
  let abasMin = first ? null : finiteOrNull(base.abasMin);
  let abasMax = first ? null : finiteOrNull(base.abasMax);
  if (scanned) {
    abasMin = abasMin == null ? abas : Math.min(abasMin, abas);
    abasMax = abasMax == null ? abas : Math.max(abasMax, abas);
  }
  const resumo = emitResumo ? {
    estado, abasUltimo: abas, scans, transicoes, abasMin, abasMax,
    janelaMs: Math.max(0, now - janelaInicio), motivo: "heartbeat",
  } : null;
  const next = {
    estado,
    abasUltimo: abas,
    ultimoLogAt: emitTransition || emitResumo ? now : base.ultimoLogAt,
    // Resumo fecha a janela: contadores/min/max recomeçam do zero
    // (o scan que disparou o resumo já entrou nele, não no próximo).
    janelaInicio: emitResumo ? now : janelaInicio,
    scans: emitResumo ? 0 : scans,
    transicoes: emitResumo ? 0 : transicoes,
    abasMin: emitResumo ? null : abasMin,
    abasMax: emitResumo ? null : abasMax,
    ultimoScanAt: scanned ? now
      : first ? null : finiteOrNull(base.ultimoScanAt),
  };
  return {
    next, emitTransition, emitResumo, resumo,
    motivo: first ? "inicial" : changed ? "transicao" : null,
  };
}

// ---------- mensagem no chat: 3 estados (v3.7.5) ----------
// Só modo 👀 Lurk, desligada por padrão, texto já vem escrito.
// O envio tem TRÊS desfechos honestos, nunca um boolean:
//   ok          — a mensagem foi vista no chat (confirmada na hora,
//                 confirmação tardia só-leitura ou já-visível);
//   incerto     — clicou e não deu pra confirmar nem recusar: pode
//                 ter ido, então NUNCA reenvia (bloqueia abertura e
//                 reenvio de 24h por 24h da tentativa);
//   nao-enviado — não clicou (rascunho/assumida/ocupado/sem ack da
//                 intenção...) ou a Twitch recusou explicitamente.
// Antes do clique o content grava a intenção "enviando" via
// chatSendIntent e só clica depois do ack do background: se a aba/
// extensão morrer no meio, o sweep da checagem promove
// enviando/incerto velho pra incerto e notifica 1x, em vez de a
// próxima abertura mandar a mensagem de novo por cima.
// O registro por login vive em storage.local.chatSendState
// {attemptId, estado, motivo, origem, tabId, at, notificadoEm};
// "aguardando" é o attemptId emitido (enfileirado/reenvio) ainda
// sem intenção — é contra ele que intenção/resultado validam.
// Estas funções são puras: o background só persiste/notifica e o
// content só lê o DOM (classificador de recusa sem texto cru).
const CHAT_SEND_BLOCK_MS = 24 * 60 * 60 * 1000; // incerto bloqueia 24h
const CHAT_SEND_AGUARDANDO_MS = 10 * 60 * 1000; // attempt emitido expira
const CHAT_SEND_SWEEP_MS = 2 * 60 * 1000; // enviando/incerto sem desfecho
const CHAT_SEND_PRUNE_MS = 48 * 60 * 60 * 1000; // poda por idade
const CHAT_SEND_ESTADOS = [
  "aguardando", "enviando", "ok", "incerto", "nao-enviado",
];
// Não-enviado que NÃO notifica: escolha/estado do usuário ou da aba,
// não falha da mensagem. Fill também nunca notifica (só loga).
const CHAT_SEND_SILENT_MOTIVOS = [
  "assumida", "rascunho", "ocupado", "navegou", "sem-content",
  "preenchida", "preenchimento-falhou",
];

function sanitizeChatMotivo(motivo) {
  const clean = String(motivo || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,39}$/.test(clean) ? clean : "desconhecido";
}

function validChatSendEntry(entry) {
  return !!entry && typeof entry === "object" &&
    typeof entry.attemptId === "string" && entry.attemptId.length > 0 &&
    entry.attemptId.length <= 80 &&
    CHAT_SEND_ESTADOS.includes(entry.estado) &&
    Number.isFinite(entry.at);
}

// Tentativa nova (abertura ou reenvio) está bloqueada por esta
// entrada? Incerto/enviando bloqueiam 24h da tentativa (nunca
// duplicar); aguardando fresco bloqueia enquanto o pedido emitido
// ainda pode ser executado. Ok/não-enviado não bloqueiam aqui (o
// ok tem a supressão própria de 24h do relógio lastChatMessageAt).
function chatSendBlocks(entry, now = Date.now()) {
  if (!validChatSendEntry(entry)) return false;
  if (entry.estado === "aguardando") {
    return now - entry.at < CHAT_SEND_AGUARDANDO_MS;
  }
  if (entry.estado === "enviando" || entry.estado === "incerto") {
    return now - entry.at < CHAT_SEND_BLOCK_MS;
  }
  return false;
}

// Poda por idade: aguardando expira rápido (pedido nunca executado
// não pode bloquear pra sempre); o resto sai depois de 48h — o
// incerto já parou de bloquear às 24h e a confirmação tardia que
// importa acontece em segundos/minutos, não dias.
function chatSendExpired(entry, now = Date.now()) {
  if (!validChatSendEntry(entry)) return true;
  const limit = entry.estado === "aguardando"
    ? CHAT_SEND_AGUARDANDO_MS : CHAT_SEND_PRUNE_MS;
  return now - entry.at >= limit;
}

// Intenção "enviando" antes do clique. Só aceita do attemptId
// emitido e ainda aguardando; repetir a mesma intenção é ack de
// novo sem refrescar o relógio do sweep (vale a primeira).
function decideChatSendIntent(prev, attemptId, now = Date.now(), tabId = null) {
  if (!validChatSendEntry(prev) || prev.attemptId !== attemptId) {
    return { ack: false, next: prev || null };
  }
  if (prev.estado === "enviando") return { ack: true, next: prev };
  if (prev.estado !== "aguardando") return { ack: false, next: prev };
  return {
    ack: true,
    next: {
      ...prev,
      estado: "enviando",
      motivo: "aguardando-resultado",
      tabId: tabId != null ? tabId : prev.tabId,
      at: now,
      notificadoEm: null,
    },
  };
}

// Resultado do content -> transição aceita ou ignorada. Valida o
// attemptId contra o registro (o login é validado pelo background
// contra a URL do remetente). Transições proibidas protegem o
// incerto: nada rebaixa incerto pra não-enviado (só confirmação
// tardia promove pra ok) e desfecho terminal não é sobrescrito
// por resultado velho/conflitante da mesma tentativa.
// Devolve também o que o background deve fazer: notify
// (null|"failed"|"refused"|"uncertain"), updateClock (relógio de
// 24h do reenvio) e markFailed (lastChatMessageOk=false).
function decideChatSendResult(prev, result, now = Date.now()) {
  const reject = { accept: false, next: prev || null, notify: null,
    updateClock: false, markFailed: false };
  if (!validChatSendEntry(prev) || !result ||
      prev.attemptId !== result.attemptId) return reject;
  const estado = result.estado;
  const motivo = sanitizeChatMotivo(result.motivo);
  const mode = result.mode === "fill" ? "fill" : "send";
  const next = { ...prev, estado, motivo };
  if (result.tabId != null) next.tabId = result.tabId;

  // Fill: só preencher, envio é do usuário. Loga, nunca notifica,
  // nunca mexe no relógio nem marca falha — e nunca passou pela
  // intenção (não clicou em enviar).
  if (mode === "fill") {
    if (prev.estado !== "aguardando" || estado !== "nao-enviado") {
      return reject;
    }
    return { accept: true, next, notify: null,
      updateClock: false, markFailed: false };
  }

  if (estado === "ok") {
    if (!["aguardando", "enviando", "incerto"].includes(prev.estado)) {
      return reject;
    }
    // Já-visível não atualiza o relógio de 24h (a mensagem vista
    // pode ser de outra pessoa ou de um envio antigo), salvo quando
    // casa com o attemptId que estava incerto: aí é a confirmação
    // de que AQUELA tentativa foi mesmo.
    const updateClock =
      motivo !== "ja-visivel" || prev.estado === "incerto";
    return { accept: true, next, notify: null,
      updateClock, markFailed: false };
  }

  if (estado === "incerto") {
    if (!["aguardando", "enviando", "incerto"].includes(prev.estado)) {
      return reject;
    }
    // A notificação do incerto fica segurada até o fim da janela
    // tardia (+15/+30s só-leitura): só o resultado final notifica,
    // e uma vez só (notificadoEm). Sem final, o sweep notifica.
    const notify = result.final === true && !prev.notificadoEm
      ? "uncertain" : null;
    if (notify) next.notificadoEm = now;
    return { accept: true, next, notify,
      updateClock: false, markFailed: false };
  }

  if (estado === "nao-enviado") {
    // De incerto nunca volta pra não-enviado; terminal também não.
    if (!["aguardando", "enviando"].includes(prev.estado)) return reject;
    const silent = CHAT_SEND_SILENT_MOTIVOS.includes(motivo);
    const notify = silent ? null
      : motivo.startsWith("recusa-") ? "refused" : "failed";
    if (notify) next.notificadoEm = now;
    return { accept: true, next, notify,
      updateClock: false, markFailed: !silent };
  }

  return reject;
}

// Sweep da checagem: poda o velho e promove enviando/incerto sem
// notificação há >2min pra incerto notificando 1x (a janela tardia
// é de 30s; se em 2min ninguém confirmou nem finalizou, o honesto
// é avisar que pode ter ido e que não vai reenviar).
function decideChatSendSweep(entry, now = Date.now()) {
  if (chatSendExpired(entry, now)) return { action: "prune", next: null };
  if ((entry.estado === "enviando" || entry.estado === "incerto") &&
      !entry.notificadoEm && now - entry.at > CHAT_SEND_SWEEP_MS) {
    return {
      action: "notify-uncertain",
      next: {
        ...entry,
        estado: "incerto",
        motivo: entry.motivo === "aguardando-resultado" || !entry.motivo
          ? "sem-resultado" : sanitizeChatMotivo(entry.motivo),
        notificadoEm: now,
      },
    };
  }
  return { action: "keep", next: entry };
}

// Recusa explícita da Twitch num aviso novo pós-clique (PT/EN/ES).
// Classificador puro: devolve só o slug do motivo, nunca o texto
// cru do aviso (não vai pra log nem pra notificação). Sem casamento
// claro devolve null — aviso desconhecido não vira "não-enviado",
// o desfecho cai pra incerto (seguro contra duplicar).
function classifyChatRefusal(text) {
  const value = String(text || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
  if (!value) return null;
  const rules = [
    ["recusa-modo-lento",
      /(slow mode|modo lento|modo lento esta|slowmode)/],
    ["recusa-seguidores",
      /(followers.only|followers only|so (para )?seguidores|apenas seguidores|somente seguidores|solo seguidores|must be following|precisa seguir|voce precisa seguir|debes seguir|tienes que seguir|following for|seguindo (o canal )?ha|siguiendo (el canal )?desde)/],
    ["recusa-inscritos",
      /(subscribers.only|subscribers only|subs only|so (para )?(inscritos|assinantes)|apenas (inscritos|assinantes)|solo (suscriptores|abonados)|must be subscribed|precisa ser (inscrito|assinante))/],
    ["recusa-login",
      /(log in to chat|login to chat|must be logged in|faca login|fazer login|inicie sessao|inicia sesion|iniciar sesion|session expired|sessao expirada|sesion expirada)/],
    ["recusa-banido",
      /(you are banned|you have been banned|voce foi banido|foste banido|has sido baneado|estas baneado|you are timed out|you have been timed out|voce esta de timeout|estas en timeout|suspended from chat|suspenso do chat|suspendido del chat)/],
    ["recusa-verificacao",
      /(verified (email|phone|account)|email verificado|telefone verificado|correo verificado|telefono verificado|verify your (email|phone|account)|verifique seu (email|telefone)|verifica tu (correo|telefono))/],
    ["recusa-duplicada",
      /(identical to (the |your )?previous|mensagem (duplicada|identica)|mensaje (duplicado|identico)|duplicate message|same message (twice|again))/],
    ["recusa-generica",
      /(message (was )?not sent|message failed to send|could not send|couldn't send|mensagem nao (foi )?enviada|nao foi possivel enviar|mensaje no enviado|no se pudo enviar|your message was (blocked|rejected)|mensagem (bloqueada|rejeitada)|mensaje (bloqueado|rechazado)|not allowed to (chat|send)|nao (pode|consegue) (enviar|falar) no chat|no puedes (enviar|chatear))/],
  ];
  for (const [motivo, pattern] of rules) {
    if (pattern.test(value)) return motivo;
  }
  return null;
}

// ---------- inventário não-entregue (v3.7.5) ----------
// A varredura do inventário pode não chegar ao content (aba ainda
// carregando, aba sumiu, contexto invalidado) ou chegar e nunca
// reportar. Antes: loop cego de 90s com catch vazio, notificação
// imediata (throttle só em memória) e limpeza por setTimeout do
// service worker (morria com ele). Agora cada varredura tem
// scanId idempotente (geração sequencial no próprio id), estado
// persistido em rewardsState.inventoryScan e episódio de falha em
// rewardsState.inventoryFailure; retry (~10 min), prazo de
// notificação (~2h sem sucesso) e watchdog/limpeza (~4 min, o
// pior caso legítimo passa de 2 min) são alarmes singleton do
// background, validados contra esse estado. Estas funções puras
// classificam o erro (sem texto cru no log) e decidem o episódio;
// o background só persiste, agenda alarme, notifica e limpa a aba.
const INVENTORY_SEND_LOOP_MS = 90 * 1000; // teto tentando entregar
const INVENTORY_SEND_RETRY_MS = 2 * 1000; // respiro entre entregas
// v3.7.7: ack wrong-page/busy em aba recém-criada é transitório
// (a Twitch ainda está roteando a SPA e o content responde de uma
// rota intermediária): repete a entrega por até 30s em vez de
// falhar na hora e deixar a aba aberta esperando o retry de 10min.
const INVENTORY_WRONG_PAGE_LOOP_MS = 30 * 1000;
const INVENTORY_RETRY_MS = 10 * 60 * 1000; // retry único da 1ª falha
const INVENTORY_NOTIFY_AFTER_MS = 2 * 60 * 60 * 1000; // sem sucesso
const INVENTORY_WATCHDOG_MS = 4 * 60 * 1000; // sem relatório/limpeza
const INVENTORY_FAILURE_KINDS = [
  "sem-receptor", "aba-sumiu", "contexto-invalidado", "outro",
  "pagina-errada", "ocupado", "sem-relatorio", "nao-entregue",
];

// scanId: "inv-<geração>-<aleatório>". A geração ordena relatório
// atrasado/duplicado/superado sem relógio; o aleatório evita
// colisão se o estado for resetado.
function validInventoryScanId(scanId) {
  return typeof scanId === "string" &&
    /^inv-\d{1,12}-[a-z0-9]{4,16}$/.test(scanId);
}
function inventoryScanSeq(scanId) {
  if (!validInventoryScanId(scanId)) return null;
  return Number(scanId.split("-")[1]);
}

// URL da página de inventário? (query/fragmento não importam). O
// marcador lurkerino_ext=inventory só identifica aba nossa já
// aberta ao reutilizar (v3.7.6): a limpeza não exige marcador,
// porque a Twitch remove a query ao carregar a página.
function isInventoryTabUrl(url) {
  try {
    return new URL(url).pathname.replace(/\/$/, "") ===
      "/drops/inventory";
  } catch { return false; }
}
function hasInventoryTabMarker(url) {
  try {
    return new URL(url).searchParams.get("lurkerino_ext") ===
      "inventory";
  } catch { return false; }
}

// Erro de entrega -> slug pro log/episódio. Nunca devolve o texto
// cru (pode trazer id de aba etc.). "sem-receptor" é o único
// claramente transitório (content ainda carregando); aba-sumiu e
// contexto-invalidado não adianta repetir no loop.
function classifyInventorySendError(error) {
  const text = String((error && error.message) || error || "")
    .toLowerCase();
  if (/receiving end does not exist|could not establish connection/.test(text)) {
    return "sem-receptor";
  }
  if (/no tab with id|invalid tab|tab (was )?closed|no window with id/.test(text)) {
    return "aba-sumiu";
  }
  if (/extension context invalidated|context invalidated/.test(text)) {
    return "contexto-invalidado";
  }
  return "outro";
}

function validInventoryFailure(failure) {
  return !!failure && typeof failure === "object" &&
    Number.isFinite(failure.count) && failure.count >= 1 &&
    Number.isFinite(failure.firstAt);
}

// Falha terminal -> próximo episódio + o que fazer. Regras:
// - toda falha conta e é logada pelo background (a 1ª também);
// - manual notifica já (sem throttle de memória);
// - automática: 1ª sem notificação e com retry único em ~10 min;
//   2ª notifica 1x e não ganha retry dedicado novo (a varredura
//   regular de 45 min continua sendo o backoff);
// - prazo independente: notifyAt = último sucesso + 2h (ou 1ª
//   falha + 2h se nunca houve sucesso registrado); vencido sem
//   sucesso, notifica 1x por episódio (notifiedAt trava);
// - desligado/pausado no desfecho: conta, mas não agenda retry
//   nem notifica (a limpeza da aba continua, fora daqui).
// Sucesso não passa por aqui: o background zera o episódio.
function decideInventoryFailure(prev, options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const reason = typeof options.reason === "string"
    ? options.reason : "alarm";
  const kind = INVENTORY_FAILURE_KINDS.includes(options.kind)
    ? options.kind : "outro";
  const enabled = options.enabled !== false;
  const base = validInventoryFailure(prev) ? prev : null;
  const count = (base ? Math.floor(base.count) : 0) + 1;
  const firstAt = base ? base.firstAt : now;
  const notifiedAt = base && Number.isFinite(base.notifiedAt)
    ? base.notifiedAt : null;
  let notifyAt = base && Number.isFinite(base.notifyAt)
    ? base.notifyAt : null;
  if (notifyAt == null && enabled) {
    const lastSuccessAt = Number.isFinite(options.lastSuccessAt)
      ? options.lastSuccessAt : null;
    notifyAt = (lastSuccessAt != null ? lastSuccessAt : firstAt) +
      INVENTORY_NOTIFY_AFTER_MS;
  }
  if (!enabled) notifyAt = null;
  const retryAt = enabled && count === 1
    ? now + INVENTORY_RETRY_MS : null;
  let notify = false;
  let notifyMotivo = null;
  if (enabled) {
    if (reason === "manual") {
      notify = true;
      notifyMotivo = "manual";
    } else if (!notifiedAt && count >= 2) {
      notify = true;
      notifyMotivo = "segunda-falha";
    } else if (!notifiedAt && notifyAt != null && notifyAt <= now) {
      notify = true;
      notifyMotivo = "prazo-sem-sucesso";
    }
  }
  const next = {
    count,
    firstAt,
    lastAt: now,
    lastKind: kind,
    retryAt,
    notifyAt,
    notifiedAt: notify ? now : notifiedAt,
  };
  return {
    next,
    notify,
    notifyMotivo,
    scheduleRetry: retryAt != null,
    scheduleNotify: enabled && !next.notifiedAt && notifyAt != null &&
      notifyAt > now,
  };
}
