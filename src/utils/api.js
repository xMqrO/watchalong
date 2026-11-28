const IMG_BASE = "https://image.tmdb.org/t/p";

// ── TMDB metadata language ────────────────────────────────────────────────────
// Read lazily from localStorage so it always reflects the current setting.
// Falls back to "en-US". While the Spanish UI (/es) is active the *content*
// itself is fetched in Spanish too, so titles, overviews, genres, and episode
// names all come back translated from TMDB.
import { isSpanish } from "./i18n";

const ES_TMDB_LANG = "es-ES";

export function getEffectiveTmdbLanguage() {
  if (isSpanish()) return ES_TMDB_LANG;
  try {
    const raw = localStorage.getItem("watchalong_tmdbLang");
    return raw ? JSON.parse(raw) : "en-US";
  } catch {
    return "en-US";
  }
}

// Append the language query param to a TMDB path.
function withLanguage(path) {
  const lang = getEffectiveTmdbLanguage();
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}language=${lang}`;
}

export const imgUrl = (path, size = "w500") =>
  path ? `${IMG_BASE}/${size}${path}` : null;

// Global auth-error callback, registered by App on mount
let _onAuthError = null;
let _onUnreachable = null;
export const setApiErrorHandlers = (onAuth, onUnreachable) => {
  _onAuthError = onAuth;
  _onUnreachable = onUnreachable;
};

// ── In-memory TMDB response cache (session-scoped, cleared on page reload) ───
// Avoids redundant network calls when navigating back to the same show.
// TTL: 5 minutes
const _tmdbCache = new Map(); // key → { data, expiresAt }
const TMDB_CACHE_TTL = 5 * 60 * 1000;

/** Clears the in-memory TMDB cache and the persisted trending cache.
 * Calling this when the metadata language changes. */
export function clearTmdbCache() {
  _tmdbCache.clear();
  try {
    localStorage.removeItem("watchalong_trendingCache");
  } catch {}
}

// ── Request queue (max 4 concurrent TMDB fetches) ────────────────────────────
// Prevents bursts of 10-20 parallel requests from carousel/similar-rows rapid
// navigation from hammering the API and triggering rate-limit responses.
let _inflight = 0;
const MAX_INFLIGHT = 4;
const _waiters = [];

function _acquireSlot() {
  if (_inflight < MAX_INFLIGHT) {
    _inflight++;
    return Promise.resolve();
  }
  return new Promise((resolve) => _waiters.push(resolve));
}

function _releaseSlot() {
  _inflight--;
  if (_waiters.length > 0) {
    _inflight++;
    _waiters.shift()();
  }
}

export const tmdbFetch = async (path, apiKey) => {
  const localizedPath = withLanguage(path);
  const cacheKey = `${apiKey}|${localizedPath}`;
  const cached = _tmdbCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.data;

  await _acquireSlot();

  let res;
  try {
    res = await fetch(`/api/tmdb${localizedPath}`, {
      headers: { Accept: "application/json" },
    });
  } catch {
    _releaseSlot();
    _onUnreachable?.();
    throw new Error("TMDB unreachable");
  } finally {
    // releaseSlot is called in the catch above for network errors;
    // for successful responses it is called immediately below, before
    // parsing, so the slot is held only during the actual in-flight
    // request, not during res.json().
  }

  _releaseSlot();

  if (res.status === 401 || res.status === 403) {
    _onAuthError?.();
    throw new Error(`TMDB ${res.status}`);
  }

  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  const data = await res.json();
  _tmdbCache.set(cacheKey, { data, expiresAt: Date.now() + TMDB_CACHE_TTL });

  // Evict stale entries to prevent unbounded memory growth
  if (_tmdbCache.size > 80) {
    const now = Date.now();
    for (const [k, v] of _tmdbCache) {
      if (now >= v.expiresAt) _tmdbCache.delete(k);
    }
  }

  return data;
};

// Documentation:
// https://vidfast.vc/ (movie: /movie/{id}?autoPlay=true, tv: /tv/{id}/{s}/{e}?autoPlay=true)
// https://vixsrc.to/ (movie: /movie/{id}, tv: /tv/{id}/{season}/{episode})
// https://www.2embed.cc/ (movie: /embed/movie/{id}, /embed/{id}; tv: /embed/tv/{id}/{s}/{e}, /embedtv/{id}&s={s}&e={e})
// https://hdm.to/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://v2.vidsrc.me/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://vidfast.co/ (movie: /e/movie/{id}, tv: /e/{id}/{season}/{episode})
// https://vidcore.io/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://www.2embed.stream/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://embed.smashystream.com/ (movie: /playere.php?tmdb={id}, tv: /playere.php?tmdb={id}&season={season}&episode={ep})
// https://hdmovies.to/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://multiembed.mov/ (movie: /?video_id={id}&tmdb=1, tv: /?video_id={id}&tmdb=1&s={s}&e={e})
// https://autoembed.to/ (movie: /movie/tmdb/{id}, tv: /tv/tmdb/{id}-{season}-{episode})
// https://vidsrc.me/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://vidsrc.to/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})
// https://vidsrc.pm/ (movie: /embed/movie/{id}, tv: /embed/tv/{id}/{season}/{episode})

// ── Player Sources ────────────────────────────────────────────────────────────
// Every source is embed-first (`async: false`): the provider page is rendered
// directly in the player iframe, so playback happens in the user's browser and
// the CDNs see the user's own (unblocked) IP. `serverResolved: true` flags that
// the same source ALSO has a validated server-side resolver (/api/player/resolve)
// used as an automatic fallback when the embed fails — e.g. a WAF/rate-limit
// that only blocks server IPs, or a flaky embed host.
// Movie Debugger servers: every entry in the last servers-all.json harvest is
// its own source, resolved live from the file by /api/harvest at play time.
// Slugs match the harvest's server names (Sage 4K → harvest-sage, …).
const HARVEST_SOURCES = [
  ["sage", "Sage", "4K"],
  ["killjoy", "Killjoy", "4K"],
  ["viper", "Viper", "4K"],
  ["sova", "Sova", "1080p"],
  ["raze", "Raze", "1080p"],
  ["harbor", "Harbor", "1080p"],
  ["vyse", "Vyse", "1080p"],
  ["phoenix", "Phoenix", "4K"],
  ["fade", "Fade", "720p"],
  ["kayo", "KAY/O", "720p"],
  ["astra", "Astra", "4K"],
  ["chamber", "Chamber", "4K"],
  ["vidora", "Vidora", "4K"],
  ["theia", "Theia", "4K"],
  ["aphrodite", "Aphrodite", "4K"],
].map(([slug, label, tag]) => ({
  id: `harvest-${slug}`,
  label,
  tag,
  note: "Debugger harvest — re-hunt and refresh when its token dies",
  supportsProgress: false,
  async: false,
  serverResolved: false,
  colorParam: null,
  langParam: null,
  params: {},
  movieUrl: () => "https://harvest.invalid/",
  tvUrl: () => "https://harvest.invalid/",
}));

// Menu entries for harvest servers are static (one per known server name), but
// a re-harvest can add new ones. Calling this at boot appends any unknown name
// from the live harvest file as its own source, so the menu always covers the
// whole file without a rebuild.
export function registerHarvestSources(servers = []) {
  const slugOf = (n) =>
    String(n || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/4k$/, "");
  const ids = new Set(PLAYER_SOURCES.map((s) => s.id));
  for (const item of servers) {
    const raw = typeof item === "string" ? item : item?.server;
    const fourk = typeof item === "object" ? item?.fourk : null;
    const slug = slugOf(raw);
    if (!slug) continue;
    const id = `harvest-${slug}`;
    if (ids.has(id)) continue;
    ids.add(id);
    PLAYER_SOURCES.push({
      id,
      label: String(raw).replace(/\s*4K$/i, ""),
      tag: fourk ? "4K" : null,
      note: "Debugger harvest — re-hunt and refresh when its token dies",
      supportsProgress: false,
      async: false,
      serverResolved: false,
      colorParam: null,
      langParam: null,
      params: {},
      movieUrl: () => "https://harvest.invalid/",
      tvUrl: () => "https://harvest.invalid/",
    });
  }
}

// Vidrock ships 15 independent servers. Each one gets its own menu entry so a
// server is picked directly (ids: vidrock-<agent>) instead of auto-picking.
const VIDROCK_SOURCES = [
  ["nova", "Nova"],
  ["atlas", "Atlas"],
  ["astra", "Astra"],
  ["orion", "Orion"],
  ["luna", "Luna"],
  ["lyra", "Lyra"],
  ["elara", "Elara"],
  ["vega", "Vega"],
  ["aether", "Aether"],
  ["solara", "Solara"],
  ["altair", "Altair"],
  ["cyra", "Cyra"],
  ["seren", "Seren"],
  ["aeris", "Aeris"],
  ["vela", "Vela"],
].map(([slug, label]) => ({
  id: `vidrock-${slug}`,
  label,
  tag: "Vidrock",
  note: null,
  supportsProgress: false,
  async: false,
  serverResolved: true,
  colorParam: null,
  langParam: null,
  params: {},
  movieUrl: () => "https://vidrock.net/",
  tvUrl: () => "https://vidrock.net/",
}));

const ALL_PLAYER_SOURCES = [
  {
    id: "vidfast",
    label: "VidFast",
    tag: null,
    note: null,
    supportsProgress: true,
    async: false,
    serverResolved: true,
    colorParam: null,
    langParam: null,
params: {
      autoPlay: "true",
    },
    // Verified hosts that resume via this query param.
    startParam: "startAt",
    movieUrl: (id) => `https://vidfast.vc/movie/${id}?autoPlay=true`,
    tvUrl: (id, season, ep) =>
      `https://vidfast.vc/tv/${id}/${season}/${ep}?autoPlay=true`,
  },
  {
    id: "vixsrc",
    label: "Stable",
    tag: null,
    note: null,
    supportsProgress: true,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    // VixSrc's player refuses to run with referrerpolicy="no-referrer" and
    // requires "origin".
    referrerPolicy: "origin",
    // No sandbox: VixSrc detects it and shows "Please Disable Sandbox"
    // instead of the video on first load.
    startParam: "startAt",
    movieUrl: (id) => `https://vixsrc.to/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vixsrc.to/tv/${id}/${season}/${ep}`,
  },
  {
    id: "twoembedcc",
    label: "2Embed.cc",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://www.2embed.cc/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://www.2embed.cc/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "hdm",
    label: "HDM",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://hdm.to/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://hdm.to/embed/tv/${id}/${season}/${ep}`,
  },
  {
id: "vidsrc2",
    label: "VidSrc v2",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    startParam: "startAt",
    movieUrl: (id) => `https://v2.vidsrc.me/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://v2.vidsrc.me/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidfast2",
    label: "VidFast.co",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {
      autoPlay: "true",
    },
    movieUrl: (id) => `https://vidfast.co/e/movie/${id}?autoPlay=true`,
    tvUrl: (id, season, ep) =>
      `https://vidfast.co/e/${id}/${season}/${ep}?autoPlay=true`,
  },
  {
    id: "vidcore",
    label: "VidCore",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://vidcore.io/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidcore.io/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "twoembed",
    label: "2Embed",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://www.2embed.stream/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://www.2embed.stream/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "smashystream",
    label: "SmashyStream",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://embed.smashystream.com/playere.php?tmdb=${id}`,
    tvUrl: (id, season, ep) =>
      `https://embed.smashystream.com/playere.php?tmdb=${id}&season=${season}&episode=${ep}`,
  },
  {
    id: "hdmovies",
    label: "HDMovies",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://hdmovies.to/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://hdmovies.to/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "multiembed",
    label: "MultiEmbed",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://multiembed.mov/?video_id=${id}&tmdb=1`,
    tvUrl: (id, season, ep) =>
      `https://multiembed.mov/?video_id=${id}&tmdb=1&s=${season}&e=${ep}`,
  },
  {
    id: "autoembed",
    label: "AutoEmbed",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://autoembed.to/movie/tmdb/${id}`,
    tvUrl: (id, season, ep) =>
      `https://autoembed.to/tv/tmdb/${id}-${season}-${ep}`,
  },
  {
    id: "twoembedtv",
    label: "2Embed.tv",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://www.2embed.cc/embed/${id}`,
    tvUrl: (id, season, ep) =>
      `https://www.2embed.cc/embedtv/${id}&s=${season}&e=${ep}`,
  },
  {
id: "vidsrc-me",
    label: "VidSrc.me",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    startParam: "startAt",
    movieUrl: (id) => `https://vidsrc.me/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidsrc.me/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidsrc-to",
    label: "VidSrc.to",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
params: {},
    startParam: "startAt",
    movieUrl: (id) => `https://vidsrc.to/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidsrc.to/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidsrc-pm",
    label: "VidSrc.pm",
    tag: null,
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
params: {},
    startParam: "startAt",
    movieUrl: (id) => `https://vidsrc.pm/embed/movie/${id}`,
    tvUrl: (id, season, ep) =>
      `https://vidsrc.pm/embed/tv/${id}/${season}/${ep}`,
  },
  {
    id: "vidora",
    label: "Vidora",
    tag: "Audio + Subs",
    note: "Open HLS master with audio and subtitle tracks — no tokens",
    supportsProgress: false,
    async: false,
    serverResolved: true,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: () => "https://vidora.ac/",
    tvUrl: () => "https://vidora.ac/",
  },
  ...VIDROCK_SOURCES,
  ...HARVEST_SOURCES,
  {
    id: "direct",
    label: "Direct Stream",
    tag: "Paste URL",
    note: "Play any m3u8/mp4 with its referer (Movie Debugger exports work as-is)",
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: () => "https://direct.invalid/",
    tvUrl: () => "https://direct.invalid/",
  },
  {
    id: "cno",
    label: "CNO",
    tag: "4K",
    note: null,
    supportsProgress: false,
    async: false,
    serverResolved: false,
    colorParam: null,
    langParam: null,
    params: {},
    movieUrl: (id) => `https://cno.to/movie/${id}`,
    tvUrl: (id, season, ep) => `https://cno.to/tv/${id}/${season}/${ep}`,
  },
];

// vixsrc.to WAF-blocks *.vercel.app as a Referer (the browser embed gets a 403
// page) and its player refuses to run with no Referer at all. The fix is the
// static relay in relay/, deployed on a host vixsrc accepts (e.g. *.pages.dev):
// we embed the relay, and the relay embeds vixsrc with its own origin as the
// Referer. VITE_VIXSRC_RELAY overrides the relay URL (set it to "" to disable
// the relay). Electron keeps the direct embed (its progress tracking reads
// the player's frames directly). Without a relay, VixSrc is dropped on hosted
// origins. Every consumer reads this filtered list, so the menu, the
// "next source" walk and the stored-source validation all agree.
const VIXSRC_RELAY = (
  import.meta.env?.VITE_VIXSRC_RELAY ?? "https://watchalong-relay.pages.dev"
).replace(/\/+$/, "");
const USE_VIXSRC_RELAY =
  !!VIXSRC_RELAY && !(typeof window !== "undefined" && window.electron);
const HOSTED_ORIGIN =
  typeof location !== "undefined" && /\.vercel\.app$/i.test(location.hostname);

export const PLAYER_SOURCES = ALL_PLAYER_SOURCES.filter(
  (s) => !(s.id === "vixsrc" && HOSTED_ORIGIN && !USE_VIXSRC_RELAY),
);

export const getSourceUrl = (
  sourceId,
  type,
  id,
  season,
  ep,
  extraParams = {},
  // Optional: accent hex (with or without #) and subtitle ISO lang code
  accentColor = null,
  subtitleLang = null,
  // Optional: resume position in seconds, injected via the source's startParam
  // (only when the host supports a start param, verified hosts).
  startSeconds = null,
) => {
  const src =
    PLAYER_SOURCES.find((s) => s.id === sourceId) ?? PLAYER_SOURCES[0];
  const baseUrl =
    type === "movie" ? src.movieUrl(id) : src.tvUrl(id, season, ep);
  const url = new URL(baseUrl);

  Object.entries(src.params || {}).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });

  // Inject accent color into the player if the source supports it
  if (accentColor && src.colorParam) {
    url.searchParams.set(src.colorParam, accentColor.replace(/^#/, ""));
  }

  if (subtitleLang && src.langParam) {
    url.searchParams.set(src.langParam, subtitleLang);
  }

  // Resume position, only for hosts that verified a start query param. For
  // hosts without one this is skipped so we never send unknown params that
  // could confuse the player.
  if (startSeconds != null && startSeconds >= 5 && src.startParam) {
    url.searchParams.set(src.startParam, String(Math.floor(startSeconds)));
  }

  Object.entries(extraParams).forEach(([key, value]) => {
    if (value != null) {
      url.searchParams.set(key, value);
    }
  });

  if (src.id === "vixsrc" && USE_VIXSRC_RELAY) {
    return `${VIXSRC_RELAY}/?src=${encodeURIComponent(url.toString())}`;
  }

  return url.toString();
};

export const sourceSupportsProgress = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.supportsProgress ?? false;

export const sourceProgressViaFrames = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.progressViaFrames ?? false;

export const sourceIsAsync = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.async ?? false;

export const sourceIsServerResolved = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.serverResolved ?? false;

// Sandbox flags for sources verified to play sandboxed; undefined = none.
// In the Electron desktop app we block redirects and popups at the OS level,
// so the iframe sandbox is unnecessary and breaks VixSrc's sandbox detector.
export const sourceSandbox = (sourceId) =>
  window.watchalongDesktop
    ? undefined
    : PLAYER_SOURCES.find((s) => s.id === sourceId)?.sandbox || undefined;

export const sourceReferrerPolicy = (sourceId) =>
  PLAYER_SOURCES.find((s) => s.id === sourceId)?.referrerPolicy ||
  "no-referrer";

// Sources embed from the browser by default; "next source" walks the full list.
export const getNextSource = (currentId) => {
  const all = PLAYER_SOURCES.map((s) => s.id);
  if (all.length === 0) return null;
  const idx = all.indexOf(currentId);
  if (idx < 0) return all[0];
  return all[(idx + 1) % all.length];
};

// Auto-failover only walks server-resolved providers. When a provider's server
// resolver gives up we never want to fall into a video that only "works" as a
// dead browser embed (which can stall for minutes before ever failing over).
// Reaching the next server-resolved source keeps the chain fast and reliable.
export const getNextServerResolved = (currentId) => {
  const resolvable = PLAYER_SOURCES.filter((s) => s.serverResolved).map(
    (s) => s.id,
  );
  if (resolvable.length === 0) return getNextSource(currentId);
  const idx = resolvable.indexOf(currentId);
  if (idx < 0) return resolvable[0];
  return resolvable[(idx + 1) % resolvable.length];
};

// ── Embed → server-first preference ───────────────────────────────────────────
// When a source's embed repeatedly fails on a given title/episode we remember
// to go straight to that source's server resolver next time, skipping a brief
// broken-embed flash. Manual source selection clears the preference.

const EMBED_SERVER_FIRST_KEY = "watchalong_embed_server_first";

function readEmbedServerFirst() {
  try {
    return JSON.parse(localStorage.getItem(EMBED_SERVER_FIRST_KEY)) || {};
  } catch {
    return {};
  }
}

export const shouldServerFirstEmbed = (sourceId, epKey) => {
  try {
    return !!readEmbedServerFirst()[`${sourceId}:${epKey}`];
  } catch {
    return false;
  }
};

export const markEmbedServerFirst = (sourceId, epKey) => {
  try {
    const map = readEmbedServerFirst();
    map[`${sourceId}:${epKey}`] = true;
    localStorage.setItem(EMBED_SERVER_FIRST_KEY, JSON.stringify(map));
  } catch {}
};

export const clearEmbedServerFirst = (sourceId, epKey) => {
  try {
    const map = readEmbedServerFirst();
    delete map[`${sourceId}:${epKey}`];
    localStorage.setItem(EMBED_SERVER_FIRST_KEY, JSON.stringify(map));
  } catch {}
};

// Sources that require a transparent webRequest intercept to load properly
export const NEEDS_INTERCEPT = [
  "vidsrc2",
  "vidsrc-me",
  "vidsrc-to",
  "vidsrc-pm",
];

// ── AniList API (anime metadata) ──────────────────────────────────────────────
const ANILIST_API = "https://graphql.anilist.co";

// Strip "(Source: ...)", "Note: ..." and similar attribution lines from AniList descriptions
export const cleanAnilistDescription = (desc) => {
  if (!desc) return desc;
  // Remove HTML by stripping all < and > characters and anything between them.
  // Splitting on < and dropping the tag portion of each chunk is immune to
  // unclosed/malformed tags and avoids any regex that starts with "<" (which
  // static analysers flag as potentially incomplete).
  let clean = desc
    .split("<")
    .map((chunk, i) => (i === 0 ? chunk : chunk.slice(chunk.indexOf(">") + 1)))
    .join("")
    .replace(/>/g, "");
  // Remove everything from "(Source:" onwards (including multi-line variants)
  clean = clean.replace(/\(Source:[^)]*\)/gi, "");
  // Remove "Note: ..." sentences/paragraphs at the end
  clean = clean.replace(/\bNote:[^\n]*/gi, "");
  // Remove trailing whitespace, newlines, punctuation left over
  clean = clean.replace(/[\s\n]+$/, "").trim();
  return clean;
};

const ANILIST_QUERY = `
query ($search: String, $type: MediaType) {
  Media(search: $search, type: $type, sort: SEARCH_MATCH) {
    id
    idMal
    title { romaji english native }
    description(asHtml: false)
    coverImage { extraLarge large }
    bannerImage
    genres
    averageScore
    episodes
    status
    season
    seasonYear
    studios(isMain: true) { nodes { name } }
    startDate { year month }
    relations {
      edges {
        relationType
        node {
          id
          type
          format
          title { romaji english }
          episodes
          startDate { year month }
          seasonYear
        }
      }
    }
  }
}`;

// ── AniList cache (localStorage + in-memory) ──────────────────────────────────
const ANILIST_CACHE_KEY = "watchalong_anilistCache";
const ANILIST_CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 days

// loaded once on first use, flushed to localStorage on write.
let _anilistCache = null;

function getAnilistCache() {
  if (_anilistCache) return _anilistCache;
  try {
    const raw = localStorage.getItem(ANILIST_CACHE_KEY);
    _anilistCache = raw ? JSON.parse(raw) : {};
  } catch {
    _anilistCache = {};
  }
  // Evict stale entries once on load
  const now = Date.now();
  for (const key of Object.keys(_anilistCache)) {
    if (now - _anilistCache[key].ts > ANILIST_CACHE_TTL) {
      delete _anilistCache[key];
    }
  }
  return _anilistCache;
}

let _anilistFlushTimer = null;
function flushAnilistCache() {
  if (_anilistFlushTimer) clearTimeout(_anilistFlushTimer);
  _anilistFlushTimer = setTimeout(() => {
    _anilistFlushTimer = null;
    try {
      localStorage.setItem(ANILIST_CACHE_KEY, JSON.stringify(_anilistCache));
    } catch {}
  }, 500);
}

// tmdbId is used as the cache key (unique per show) while title is used for the AniList search query.
export const fetchAnilistData = async (
  title,
  type = "ANIME",
  tmdbId = null,
) => {
  const cacheKey = tmdbId
    ? `${type}__tmdb_${tmdbId}`
    : `${type}__${title.toLowerCase().trim()}`;

  const cache = getAnilistCache();
  const entry = cache[cacheKey];
  if (entry && Date.now() - entry.ts <= ANILIST_CACHE_TTL) {
    // Sanity-check: make sure cached data actually belongs to this title.
    const cachedTitles = [
      entry.data?.title?.romaji,
      entry.data?.title?.english,
      entry.data?.title?.native,
    ]
      .filter(Boolean)
      .map((t) => t.toLowerCase());
    const searchTitle = title.toLowerCase();
    const isMismatch =
      entry.data !== null &&
      cachedTitles.length > 0 &&
      !cachedTitles.some(
        (t) => t.includes(searchTitle) || searchTitle.includes(t),
      );
    if (!isMismatch) return entry.data;
    // Mismatch detected
    delete cache[cacheKey];
    flushAnilistCache();
  }

  try {
    const res = await fetch(ANILIST_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: ANILIST_QUERY,
        variables: { search: title, type },
      }),
    });
    const json = await res.json();
    const data = json?.data?.Media || null;

    cache[cacheKey] = { data, ts: Date.now() };
    flushAnilistCache();

    return data;
  } catch {
    if (entry) return entry.data;
    return null;
  }
};

/**
 * Build an ordered list of seasons from AniList data.
 * AniList represents each season of a series as a separate Media entry
 * linked by SEQUEL/PREQUEL relations. This function walks the SEQUEL chain
 * starting from the fetched entry and returns seasons sorted by air date.
 *
 * Returns: [{ seasonNum, title, episodes, year, month }]
 */
export const buildAnilistSeasons = (anilistData) => {
  if (!anilistData) return null;

  const main = {
    id: anilistData.id,
    title:
      anilistData.title?.english ||
      anilistData.title?.romaji ||
      anilistData.title?.native,
    episodes: anilistData.episodes || null,
    year: anilistData.startDate?.year || anilistData.seasonYear || 9999,
    month: anilistData.startDate?.month || 0,
  };

  // Collect direct TV-format sequels from relations
  const sequels = (anilistData.relations?.edges || [])
    .filter(
      (e) =>
        e.relationType === "SEQUEL" &&
        e.node.type === "ANIME" &&
        (e.node.format === "TV" || e.node.format === "TV_SHORT"),
    )
    .map((e) => ({
      id: e.node.id,
      title: e.node.title?.english || e.node.title?.romaji,
      episodes: e.node.episodes || null,
      year: e.node.startDate?.year || e.node.seasonYear || 9999,
      month: e.node.startDate?.month || 0,
    }));

  const all = [main, ...sequels].sort((a, b) =>
    a.year !== b.year ? a.year - b.year : a.month - b.month,
  );

  return all.map((s, i) => ({ seasonNum: i + 1, ...s }));
};

// TMDB genre ID 16 = Animation. Treat it as anime when origin_country includes JP or language is jp
export const isAnimeContent = (item, details) => {
  const d = details || item;
  const lang = d.original_language;
  const countries = d.origin_country || [];
  const genreIds = d.genre_ids || (d.genres || []).map((g) => g.id);
  const hasAnimation = genreIds.includes(16);
  return hasAnimation && (lang === "ja" || countries.includes("JP"));
};

// Default source: the reliable, clean, server-resolved one (vidfast is the only
// host with a validated HLS resolver). Failover still walks server-resolved
// sources if this one goes down.
export const NON_ANIME_DEFAULT_SOURCE = "vixsrc";

// ── Episode Group fetch (localStorage + in-memory cache, 7-day TTL) ─────────
// Episode groups almost never change -> cache aggressively across sessions.
const EG_CACHE_KEY = "watchalong_episodeGroupCache";
const EG_CACHE_TTL = 1000 * 60 * 60 * 24 * 7; // 7 days

let _egCache = null;

function getEgCache() {
  if (_egCache) return _egCache;
  try {
    const raw = localStorage.getItem(EG_CACHE_KEY);
    _egCache = raw ? JSON.parse(raw) : {};
  } catch {
    _egCache = {};
  }
  // Evict stale entries once on load
  const now = Date.now();
  for (const key of Object.keys(_egCache)) {
    if (now - _egCache[key].ts > EG_CACHE_TTL) delete _egCache[key];
  }
  return _egCache;
}

let _egFlushTimer = null;
function flushEgCache() {
  if (_egFlushTimer) clearTimeout(_egFlushTimer);
  _egFlushTimer = setTimeout(() => {
    _egFlushTimer = null;
    try {
      localStorage.setItem(EG_CACHE_KEY, JSON.stringify(_egCache));
    } catch {}
  }, 500);
}

export const fetchEpisodeGroup = async (groupId, apiKey) => {
  const cache = getEgCache();
  const entry = cache[groupId];
  if (entry && Date.now() - entry.ts <= EG_CACHE_TTL) return entry.data;

  const data = await tmdbFetch(`/tv/episode_group/${groupId}`, apiKey);
  cache[groupId] = { data, ts: Date.now() };
  flushEgCache();
  return data;
};
