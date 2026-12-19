import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

function stripModule(source) {
  return source
    .replace(/^import\s+[\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^import\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/export function /g, "function ");
}

function makeStyleTarget() {
  const props = new Map();
  return {
    style: {
      setProperty(name, value, priority) {
        props.set(name, { value: String(value), priority: priority || "" });
      },
      getPropertyValue(name) {
        return props.get(name)?.value || "";
      }
    },
    _props: props
  };
}

test("res/values-de/strings.xml provides German skip labels matching Android TV", async () => {
  const xml = await readFile(
    new URL("../../../../res/values-de/strings.xml", import.meta.url),
    "utf8"
  );
  assert.match(xml, /<string name="skip_intro">Intro überspringen<\/string>/);
  assert.match(xml, /<string name="skip_ending">Ende überspringen<\/string>/);
  assert.match(xml, /<string name="skip_movie_credits">Abspann überspringen<\/string>/);
  assert.match(xml, /<string name="skip_to_post_credits">Zur Abspannszene<\/string>/);
  assert.match(xml, /<string name="skip_recap">Zusammenfassung überspringen<\/string>/);
  assert.match(xml, /<string name="skip_generic">Überspringen<\/string>/);
});

test("buildSkipIntervalLabel maps all skip segment types and post-credits targets", async () => {
  const source = await readFile(
    new URL("./playerScreenHelpers-12-build-skip-interval-label.js", import.meta.url),
    "utf8"
  );
  const deMap = {
    skip_intro: "Intro überspringen",
    skip_ending: "Ende überspringen",
    skip_movie_credits: "Abspann überspringen",
    skip_to_post_credits: "Zur Abspannszene",
    skip_recap: "Zusammenfassung überspringen",
    skip_generic: "Überspringen"
  };
  const context = vm.createContext({
    isAssSubtitle: () => false,
    convertAssBodyToVtt: () => "",
    createAssRenderer: () => null,
    decodeSubtitleResponseBody: () => "",
    sanitizeSubtitleMojibake: (v) => v,
    SUBTITLE_VIRTUALIZATION_DEFAULT_ROW_EXTENT: 0,
    SUBTITLE_VIRTUALIZATION_MIN_WINDOW: 0,
    SUBTITLE_VIRTUALIZATION_OVERSCAN_PX: 0,
    SUBTITLE_VIRTUALIZATION_THRESHOLD: 0,
    buildSubtitleVirtualModel: () => null,
    getSubtitleScrollTopForIndex: () => 0,
    getSubtitleVirtualWindow: () => null,
    t: (key, _args, fallback) => deMap[key] || fallback,
    URL,
    Set,
    String
  });
  vm.runInContext(
    `${stripModule(source)}\nthis.buildSkipIntervalLabel = buildSkipIntervalLabel;`,
    context
  );
  const labelFor = context.buildSkipIntervalLabel;

  assert.equal(labelFor({ type: "intro" }), "Intro überspringen");
  assert.equal(labelFor({ type: "op" }), "Intro überspringen");
  assert.equal(labelFor({ type: "opening" }), "Intro überspringen");
  assert.equal(labelFor({ type: "mixed-op" }), "Intro überspringen");
  assert.equal(labelFor({ type: "recap" }), "Zusammenfassung überspringen");
  assert.equal(labelFor({ type: "outro" }), "Ende überspringen");
  assert.equal(labelFor({ type: "ed" }), "Ende überspringen");
  assert.equal(labelFor({ type: "ending" }), "Ende überspringen");
  assert.equal(labelFor({ type: "credits" }), "Ende überspringen");
  assert.equal(labelFor({ type: "outro" }, { targetsPostCredits: true }), "Zur Abspannszene");
  assert.equal(labelFor({ type: "movie-credits" }), "Abspann überspringen");
  assert.equal(
    labelFor({ type: "movie-credits" }, { targetsPostCredits: true }),
    "Zur Abspannszene"
  );
  assert.equal(labelFor({ type: "unknown" }), "Überspringen");
});

test("syncSkipIntroButtonTheme and progress countdown match Android TV SkipIntroButton design", async () => {
  const source = await readFile(
    new URL("./playerScreenMethods-08-update-active-skip-interval.js", import.meta.url),
    "utf8"
  );
  let currentSecondary = "#f5f5f5";
  const icon = makeStyleTarget();
  const label = makeStyleTarget();
  const track = makeStyleTarget();
  const fill = makeStyleTarget();
  const progressNode = { style: {} };
  const classes = new Set();
  const button = {
    ...makeStyleTarget(),
    classList: {
      contains: (name) => classes.has(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name))
    },
    querySelector(selector) {
      if (selector === ".player-skip-intro-icon") return icon;
      if (selector === ".player-skip-intro-label") return label;
      if (selector === ".player-skip-intro-progress-track") return track;
      if (selector === ".player-skip-intro-progress-fill") return fill;
      if (selector === ".player-skip-intro-progress") return progressNode;
      return null;
    }
  };

  const context = vm.createContext({
    internals: {
      PlayerSettingsStore: { getSnapshot: () => ({ skipIntroEnabled: true }) },
      findActiveSkipIntervalRule: () => null,
      SKIP_INTRO_COUNTDOWN_MS: 10000,
      clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
      isPlayerDomNodeAttached: () => true,
      getSkipIntervalKey: () => ""
    },
    focusWithoutScroll: () => {},
    segmentCategory: () => null,
    scaleUiPx: (v) => v,
    document: { documentElement: {}, activeElement: null, body: {} },
    getComputedStyle: () => ({
      getPropertyValue: (name) => (name === "--player-secondary" ? currentSecondary : "")
    }),
    Number,
    String,
    Boolean,
    Math,
    Date,
    Set
  });
  vm.runInContext(`${stripModule(source)}\nthis.methods = createPlayerScreenMethods08();`, context);

  const screen = Object.assign(Object.create(context.methods), {
    uiRefs: {
      skipIntro: {
        querySelector: (selector) => (selector === ".player-skip-intro-btn" ? button : null)
      }
    },
    skipIntroCountdownProgress: 0.25,
    controlsVisible: false,
    skipIntroAutoHidden: false,
    skipIntervalDismissed: false
  });

  // Unfocused resting state
  screen.syncSkipIntroButtonTheme(button);
  assert.equal(button.style.getPropertyValue("background-color"), "rgba(28, 28, 32, 0.85)");
  assert.equal(button.style.getPropertyValue("color"), "#ffffff");
  assert.equal(button.style.getPropertyValue("border-color"), "rgba(255, 255, 255, 0.22)");
  assert.equal(button.style.getPropertyValue("box-shadow"), "none");
  assert.equal(track.style.getPropertyValue("background"), "rgba(255, 255, 255, 0.18)");
  assert.equal(fill.style.getPropertyValue("background"), "rgba(255, 255, 255, 0.78)");

  // Focused state with light WHITE secondary falls back to dark fill for contrast
  classes.add("focused");
  screen.syncSkipIntroButtonTheme(button);
  assert.equal(button.style.getPropertyValue("background-color"), "rgba(255, 255, 255, 0.98)");
  assert.equal(button.style.getPropertyValue("color"), "#111111");
  assert.equal(button.style.getPropertyValue("border-color"), "#ffffff");
  assert.equal(button.style.getPropertyValue("box-shadow"), "none");
  assert.equal(icon.style.getPropertyValue("color"), "#111111");
  assert.equal(label.style.getPropertyValue("color"), "#111111");
  assert.equal(track.style.getPropertyValue("background"), "rgba(17, 17, 17, 0.14)");
  assert.equal(fill.style.getPropertyValue("background"), "rgba(17, 17, 17, 0.72)");

  // Focused state with colored accent secondary uses accent color
  currentSecondary = "#1e88e5";
  screen.syncSkipIntroButtonTheme(button);
  assert.equal(fill.style.getPropertyValue("background"), "#1e88e5");

  // Countdown bar shrinks from 1 -> 0 over 10s
  screen.syncSkipIntroButtonProgress();
  assert.equal(fill.style.transform, "scaleX(0.75)");
  assert.equal(progressNode.style.opacity, "1");
});

test("Skip-button CSS uses 1080p Android-matched sizing across modern and legacy Tizen stylesheets", async () => {
  const css33 = await readFile(
    new URL("../../../../css/components-33.css", import.meta.url),
    "utf8"
  );
  const css38 = await readFile(
    new URL("../../../../css/components-38.css", import.meta.url),
    "utf8"
  );
  const css49 = await readFile(
    new URL("../../../../css/components-49.css", import.meta.url),
    "utf8"
  );

  for (const css of [css33, css38]) {
    assert.match(css, /height:\s*min\([^,]+,\s*76px\)/);
    assert.match(css, /border-radius:\s*min\([^,]+,\s*20px\)/);
    assert.match(css, /padding:\s*0\s+min\([^,]+,\s*28px\)/);
    assert.match(css, /width:\s*min\([^,]+,\s*32px\)/);
    assert.match(css, /gap:\s*min\([^,]+,\s*16px\)/);
    assert.match(css, /font-size:\s*min\([^,]+,\s*26px\)/);
    assert.match(css, /font-weight:\s*600/);
    assert.match(css, /rgba\(28,\s*28,\s*32,\s*0\.85\)/);
    assert.match(css, /rgba\(255,\s*255,\s*255,\s*0\.22\)/);
    assert.match(css, /height:\s*min\([^,]+,\s*4px\)/);
  }

  assert.match(css33, /rgba\(255,\s*255,\s*255,\s*0\.98\)/);
  assert.match(css33, /transform:\s*scale\(1\.02\)/);
  assert.match(css49, /\.player-skip-intro-btn\s*\{[^}]*height:\s*76px;/s);
  assert.match(css49, /\.player-skip-intro-btn\s*\{[^}]*border-radius:\s*20px;/s);
  assert.match(
    css49,
    /\.player-skip-intro-label\s*\{[^}]*font-size:\s*26px;\s*font-weight:\s*600;/s
  );
  assert.match(css49, /\.player-skip-intro-progress\s*\{[^}]*height:\s*4px;/s);
  assert.match(css49, /transform:\s*scale\(1\.02\)/);
});
