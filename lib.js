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
// "inherit" (segue o global) | "on" | "off". Aba assumida pelo
// usuário só resgata se ele ligou explicitamente pra aquele canal.
function rewardEnabledForChannel(settings, channel, kind, assumed = false) {
  if (!settings || settings.rewardsPaused === true) return false;
  const globalOn =
    kind === "bonus" ? settings.claimBonus === true
    : kind === "drops" ? settings.claimDrops === true
    : kind === "inventory" ? settings.claimDropsInventory === true
    : false;
  if (kind === "inventory") return globalOn;
  if (!channel) return false;
  const override = channel.rewards;
  if (override === "off") return false;
  if (assumed) return override === "on"; // ligação explícita no canal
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
