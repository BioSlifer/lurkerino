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
