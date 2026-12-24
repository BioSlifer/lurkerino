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
