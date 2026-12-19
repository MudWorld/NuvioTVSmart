import { SIMKL_API_URL, SIMKL_APP_NAME, SIMKL_CLIENT_ID } from "../../config.js";
import { Platform } from "../../platform/index.js";
import { withRequestTimeout } from "../../core/network/requestTimeout.js";

// Resolves the anime-specific IDs (MAL / AniList / Kitsu) and the anime episode number for a
// show, using the same Simkl lookup Android's SimklIdResolver performs. Everything is best-effort
// and cached per show; a missing client id or a non-anime title simply returns null.

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_LIMIT = 200;
const APP_VERSION = "1.0.0";
const ARM_API_URL = "https://arm.haglund.dev/api/v2/ids";

const idsCache = new Map();
const armCache = new Map();
const detailsCache = new Map();
const seasonsCache = new Map();
const episodesCache = new Map();

function cacheSet(cache, key, value) {
  if (cache.size >= CACHE_LIMIT) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function cacheGet(cache, key) {
  const entry = cache.get(key);
  if (!entry) {
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function timeoutMs() {
  return Platform.isTizen() || Platform.isWebOS() ? 8000 : 3500;
}

async function fetchJson(url, options = {}) {
  try {
    return await withRequestTimeout(async (signal) => {
      const response = await fetch(url, {
        method: options.method || "GET",
        headers: options.headers || undefined,
        body: options.body || undefined,
        mode: "cors",
        cache: "no-store",
        ...(signal ? { signal } : {})
      });
      if (!response.ok) {
        return null;
      }
      return await response.json();
    }, timeoutMs());
  } catch (_) {
    return null;
  }
}

function simklParams() {
  return `client_id=${encodeURIComponent(SIMKL_CLIENT_ID)}&app-name=${encodeURIComponent(SIMKL_APP_NAME)}&app-version=${encodeURIComponent(APP_VERSION)}`;
}

function normalizeAnimeId(value) {
  const match = String(value || "")
    .trim()
    .match(/^(mal|anilist|kitsu):(\d+)/i);
  return match ? { service: match[1].toLowerCase(), id: match[2] } : null;
}

async function simklDetails(simklId, type = "anime") {
  const id = Number(simklId);
  if (!Number.isFinite(id) || id <= 0) {
    return null;
  }
  const cached = cacheGet(detailsCache, id);
  if (cached !== undefined) {
    return cached;
  }
  const payload = await fetchJson(
    `${SIMKL_API_URL}/${encodeURIComponent(type)}/${id}?extended=full&${simklParams()}`
  );
  const value = payload && typeof payload === "object" ? payload : null;
  cacheSet(detailsCache, id, value);
  return value;
}

async function simklSearch(lookup) {
  if (!SIMKL_CLIENT_ID || !lookup?.service || !lookup?.id) {
    return null;
  }
  const key = `${lookup.service}:${lookup.id}`;
  const cached = cacheGet(idsCache, key);
  if (cached !== undefined) {
    return cached;
  }
  const payload = await fetchJson(
    `${SIMKL_API_URL}/search/id?${lookup.service}=${encodeURIComponent(lookup.id)}&${simklParams()}`
  );
  const results = Array.isArray(payload) ? payload : [];
  const entry = results.find((item) => item?.type === "anime") || results[0] || null;
  const value = entry
    ? {
        simklId: Number(entry.ids?.simkl) || null,
        type: String(entry.type || "").toLowerCase()
      }
    : null;
  cacheSet(idsCache, key, value);
  return value;
}

async function simklSeasonSibling(simklId, season) {
  const id = Number(simklId);
  const seasonNumber = Number(season);
  if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(seasonNumber) || seasonNumber <= 1) {
    return null;
  }
  const key = `${id}:${seasonNumber}`;
  const cached = cacheGet(seasonsCache, key);
  if (cached !== undefined) {
    return cached;
  }
  const payload = await fetchJson(
    `${SIMKL_API_URL}/anime/${id}?extended=full_anime_seasons&${simklParams()}`
  );
  const seasons = Array.isArray(payload?.mapped_tvdb_seasons) ? payload.mapped_tvdb_seasons : [];
  const match = seasons.find((entry) => Number(entry?.tvdb_season) === seasonNumber);
  const siblingId = Number(match?.simkl_id) || null;
  cacheSet(seasonsCache, key, siblingId);
  return siblingId;
}

function idsFromDetails(details) {
  const ids = details?.ids || {};
  const pick = (key) => {
    const value = String(ids[key] ?? "").trim();
    return value || null;
  };
  return {
    mal: pick("mal"),
    anilist: pick("anilist"),
    kitsu: pick("kitsu"),
    imdb: pick("imdb")
  };
}

function parseArmEntry(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const pick = (key) => {
    const value = entry[key];
    if (value == null) return null;
    const text = String(value).trim();
    return /^\d+$/.test(text) ? text : null;
  };
  const mal = pick("myanimelist") || pick("mal");
  const anilist = pick("anilist");
  const kitsu = pick("kitsu");
  const imdb = /^tt\d+$/i.test(String(entry.imdb || "").trim()) ? String(entry.imdb).trim() : null;
  if (!mal && !anilist && !kitsu) {
    return null;
  }
  return { simklId: null, mal, anilist, kitsu, imdb };
}

async function resolveViaArm(source, id, season = null) {
  const normalizedSource =
    source === "mal"
      ? "myanimelist"
      : String(source || "")
          .trim()
          .toLowerCase();
  const normalizedId = String(id || "").trim();
  if (!normalizedSource || !normalizedId) {
    return null;
  }
  const cacheKey = `${normalizedSource}:${normalizedId}:${season || 1}`;
  const cached = cacheGet(armCache, cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const payload = await fetchJson(
    `${ARM_API_URL}?source=${encodeURIComponent(normalizedSource)}&id=${encodeURIComponent(normalizedId)}`
  );
  const entries = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? [payload]
      : [];
  const parsedList = entries.map(parseArmEntry).filter(Boolean);
  const seasonIndex =
    Number.isFinite(Number(season)) && Number(season) > 1 ? Number(season) - 1 : 0;
  const resolved = parsedList[seasonIndex] || parsedList[0] || null;
  cacheSet(armCache, cacheKey, resolved);
  return resolved;
}

export const animeIdResolver = {
  /**
   * Anime IDs for the show, with the Simkl entry matching the requested season when possible.
   * Falls back to the keyless ARM API when SIMKL_CLIENT_ID is unset or Simkl returns nothing.
   */
  async resolveAnimeIds({ imdbId = "", contentId = "", videoId = "", season = null } = {}) {
    const direct = normalizeAnimeId(contentId) || normalizeAnimeId(videoId);
    const normalizedImdb = /^tt\d+$/i.test(String(imdbId || "").trim())
      ? String(imdbId).trim()
      : "";

    // Direct provider ids are already usable; enrich missing MAL/AniList/Kitsu via Simkl or ARM.
    if (direct?.service === "mal" || direct?.service === "anilist" || direct?.service === "kitsu") {
      const base = {
        simklId: null,
        mal: direct.service === "mal" ? direct.id : null,
        anilist: direct.service === "anilist" ? direct.id : null,
        kitsu: direct.service === "kitsu" ? direct.id : null,
        imdb: normalizedImdb || null
      };
      if (!SIMKL_CLIENT_ID) {
        const arm = await resolveViaArm(direct.service, direct.id, season);
        return arm
          ? {
              simklId: null,
              mal: base.mal || arm.mal,
              anilist: base.anilist || arm.anilist,
              kitsu: base.kitsu || arm.kitsu,
              imdb: base.imdb || arm.imdb
            }
          : base;
      }
      const lookup = { service: direct.service, id: direct.id };
      const found = await simklSearch(lookup);
      if (!found?.simklId || found.type !== "anime") {
        const arm = await resolveViaArm(direct.service, direct.id, season);
        return arm
          ? {
              simklId: null,
              mal: base.mal || arm.mal,
              anilist: base.anilist || arm.anilist,
              kitsu: base.kitsu || arm.kitsu,
              imdb: base.imdb || arm.imdb
            }
          : base;
      }
      return this.resolveSimklEntry(found.simklId, season);
    }

    if (!normalizedImdb) {
      return null;
    }
    if (SIMKL_CLIENT_ID) {
      const found = await simklSearch({ service: "imdb", id: normalizedImdb });
      if (found?.simklId && found.type === "anime") {
        const simklResolved = await this.resolveSimklEntry(found.simklId, season);
        if (simklResolved) {
          return simklResolved;
        }
      }
    }
    const arm = await resolveViaArm("imdb", normalizedImdb, season);
    return arm ? { ...arm, imdb: arm.imdb || normalizedImdb } : null;
  },

  async resolveSimklEntry(simklId, season = null) {
    let resolvedId = Number(simklId) || null;
    let details = await simklDetails(resolvedId, "anime");
    if (!details) {
      return null;
    }
    const detailsSeason = Number(details.season);
    const requestedSeason = Number(season);
    if (
      Number.isFinite(requestedSeason) &&
      requestedSeason > 1 &&
      (!Number.isFinite(detailsSeason) || detailsSeason !== requestedSeason)
    ) {
      const siblingId = await simklSeasonSibling(resolvedId, requestedSeason);
      if (siblingId && siblingId !== resolvedId) {
        const siblingDetails = await simklDetails(siblingId, "anime");
        if (siblingDetails) {
          details = siblingDetails;
          resolvedId = siblingId;
        }
      }
    }
    const ids = idsFromDetails(details);
    return { simklId: resolvedId, ...ids };
  },

  /** The anime-local episode number for a TVDB/TMDB season+episode, or the requested number. */
  async resolveAnimeEpisode({ simklId = null, season = null, episode = null } = {}) {
    const requestedEpisode = Number(episode);
    const requestedSeason = Number(season);
    const id = Number(simklId);
    if (
      !Number.isFinite(id) ||
      id <= 0 ||
      !Number.isFinite(requestedEpisode) ||
      requestedEpisode <= 0 ||
      !Number.isFinite(requestedSeason) ||
      requestedSeason <= 0
    ) {
      return Number.isFinite(requestedEpisode) && requestedEpisode > 0 ? requestedEpisode : null;
    }
    const cached = cacheGet(episodesCache, id);
    let episodes = cached;
    if (episodes === undefined) {
      const payload = await fetchJson(`${SIMKL_API_URL}/anime/episodes/${id}?${simklParams()}`);
      episodes = Array.isArray(payload) ? payload : [];
      cacheSet(episodesCache, id, episodes);
    }
    const match = (episodes || []).find(
      (entry) =>
        Number(entry?.tvdb?.season) === requestedSeason &&
        Number(entry?.tvdb?.episode) === requestedEpisode
    );
    const resolved = Number(match?.episode);
    return Number.isFinite(resolved) && resolved > 0 ? resolved : requestedEpisode;
  },

  clearCache() {
    idsCache.clear();
    armCache.clear();
    detailsCache.clear();
    seasonsCache.clear();
    episodesCache.clear();
  }
};
