import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear()
  };
}

test("WatchParty Samsung TV defaults to German UI, TMDB, and audio/subtitles", async () => {
  globalThis.localStorage = createMemoryStorage();
  const { ThemeStore } = await import("../js/data/local/themeStore.js");
  const { TmdbSettingsStore } = await import("../js/data/local/tmdbSettingsStore.js");
  const { PlayerSettingsStore } = await import("../js/data/local/playerSettingsStore.js");

  assert.equal(ThemeStore.get().language, "de");
  assert.equal(TmdbSettingsStore.get().enabled, true);
  assert.equal(TmdbSettingsStore.get().language, "de");
  assert.equal(PlayerSettingsStore.get().preferredAudioLanguage, "de");
  assert.equal(PlayerSettingsStore.get().subtitleLanguage, "de");
  assert.equal(PlayerSettingsStore.get().skipIntroEnabled, true);
  assert.deepEqual(PlayerSettingsStore.get().autoSkipSegmentTypes, []);
});

test("WatchParty official server enables email/username login and Watch Party", async () => {
  globalThis.localStorage = createMemoryStorage();
  globalThis.__NUVIO_ENV__ = {
    NUVIO_SUPABASE_URL: "https://sync.mudworld.space",
    NUVIO_SUPABASE_ANON_KEY: "test-anon-key"
  };
  const { ServerConfigurationStore } = await import("../js/data/local/serverConfigurationStore.js");
  ServerConfigurationStore.clearCache();
  const cfg = ServerConfigurationStore.getActive();
  assert.equal(cfg.capabilities.emailPasswordAuth, true);
  assert.equal(cfg.capabilities.tvLogin, false);
  assert.equal(cfg.capabilities.watchParty, true);
});

test("WatchParty updater points to MudWorld/NuvioTVSmart and accepts WatchParty-Tizen WGT", async () => {
  const { parseTizenPackage } = await import("../js/core/update/appUpdateService.js");
  const sha = "a".repeat(64);
  const manifestSha = "b".repeat(64);
  const parsed = parseTizenPackage(
    {
      assets: [
        {
          name: "WatchParty-Tizen-1.6.6.wgt",
          size: 123456,
          digest: `sha256:${sha}`,
          browser_download_url:
            "https://github.com/MudWorld/NuvioTVSmart/releases/download/v1.6.6/WatchParty-Tizen-1.6.6.wgt"
        },
        {
          name: "WatchParty-Tizen-1.6.6.wgt.json",
          size: 4096,
          digest: `sha256:${manifestSha}`,
          browser_download_url:
            "https://github.com/MudWorld/NuvioTVSmart/releases/download/v1.6.6/WatchParty-Tizen-1.6.6.wgt.json"
        }
      ]
    },
    "v1.6.6"
  );
  assert.ok(parsed);
  assert.equal(parsed.sha256, sha);
  assert.equal(parsed.manifest.sha256, manifestSha);
});

test("animeIdResolver falls back to keyless ARM API when SIMKL_CLIENT_ID is empty", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /arm\.haglund\.dev\/api\/v2\/ids\?source=imdb&id=tt0131179/);
    return {
      ok: true,
      json: async () => [{ myanimelist: 235, anilist: 235, kitsu: 210, imdb: "tt0131179" }]
    };
  };
  try {
    const { animeIdResolver } = await import("../js/data/repository/animeIdResolver.js");
    animeIdResolver.clearCache();
    const resolved = await animeIdResolver.resolveAnimeIds({ imdbId: "tt0131179", season: 1 });
    assert.equal(resolved?.mal, "235");
    assert.equal(resolved?.anilist, "235");
    assert.equal(resolved?.kitsu, "210");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("packaged WatchParty Tizen WGT contains WatchParty app id, services, and sync.mudworld.space", async () => {
  const pkgJson = JSON.parse(await readFile(path.join(rootDir, "package.json"), "utf8"));
  const wgtPath = path.join(rootDir, `WatchParty-Tizen-${pkgJson.version}.wgt`);
  const zip = await JSZip.loadAsync(await readFile(wgtPath));
  const configXml = await zip.file("config.xml").async("string");
  const envJs = await zip.file("nuvio.env.js").async("string");

  assert.match(configXml, /<name>WatchParty<\/name>/);
  assert.match(configXml, /id="WatchPrty1\.WatchParty"/);
  assert.match(configXml, /package="WatchPrty1"/);
  assert.match(configXml, /id="WatchPrty1\.PluginService"/);
  assert.match(configXml, /id="WatchPrty1\.EngineFsService"/);
  assert.match(envJs, /https:\/\/sync\.mudworld\.space/);
  assert.match(envJs, /https:\/\/api\.introdb\.app\//);
  assert.ok(zip.file("update.json"));
  assert.ok(zip.file("services/tizen/plugin-service.js"));
  assert.ok(zip.file("services/tizen/enginefs-service.js"));
});
