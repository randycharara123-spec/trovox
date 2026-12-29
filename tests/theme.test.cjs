const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("both palettes are shared by the main screens and dialogs", () => {
  const css = read("css/style.css");
  assert.match(css, /:root\s*\{[^}]*color-scheme:\s*light/s);
  assert.match(css, /:root\[data-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark/s);
  for (const selector of [".invoice-list", ".pos-screen", ".pr-screen", ".modal"]) {
    const block = css.match(new RegExp(`^\\${selector}\\s*\\{([^}]*)\\}`, "m"));
    assert.ok(block, selector);
    assert.doesNotMatch(block[1], /--(?:bg|panel|text|primary|border)[\w-]*\s*:/, selector);
  }
  assert.match(read("index.html"), /id="endOfDayBtn"[\s\S]*id="themeToggle"[\s\S]*id="logoutBtn"/);
});

test("dark accent keeps primary controls and indicators distinguishable", () => {
  const dark = read("css/style.css").match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/s)[1];
  const value = (name) => dark.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))[1];
  const luminance = (hex) => {
    const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const contrast = (a, b) => {
    const [darkest, lightest] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (lightest + 0.05) / (darkest + 0.05);
  };
  const panel = value("panel"), button = value("button-primary");
  assert.ok(contrast("#ffffff", button) >= 4.5, "primary button text");
  assert.ok(contrast("#ffffff", value("button-hover")) >= 4.5, "hovered button text");
  assert.ok(contrast(button, panel) >= 3, "active item against sidebar");
  assert.ok(contrast(value("primary"), panel) >= 3, "active indicators against panels");
  assert.ok(contrast(value("primary-dark"), panel) >= 3, "focus ring against panels");
});

test("dark dashboard gradient keeps text and financial figures readable across its surface", () => {
  const css = read("css/style.css");
  const dark = css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/s)[1];
  const value = (name) => dark.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i"))[1];
  const gradient = dark.match(/--navy-blue-purple:\s*linear-gradient\(([^;]+)\);/)[1];
  const stops = [...gradient.matchAll(/#[0-9a-f]{6}/gi)].map(([hex]) =>
    [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)));
  assert.equal(stops.length, 3);
  const luminance = (rgb) => rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const textColors = ["text", "muted", "financial-positive", "financial-negative"].map((name) =>
    [1, 3, 5].map((index) => parseInt(value(name).slice(index, index + 2), 16)));
  for (let segment = 0; segment < stops.length - 1; segment++) {
    for (let step = 0; step <= 100; step++) {
      const surface = stops[segment].map((channel, index) => channel + (stops[segment + 1][index] - channel) * step / 100);
      for (const text of textColors) {
        const [low, high] = [luminance(surface), luminance(text)].sort((a, b) => a - b);
        assert.ok((high + 0.05) / (low + 0.05) >= 4.5, "dashboard text contrasts with gradient");
      }
    }
  }
});

test("dark navigation and dashboard share the gradient without changing light mode", () => {
  const css = read("css/style.css");
  assert.match(css, /:root\[data-theme="dark"\]\s*:is\(\.sidebar, \.topbar\)\s*\{\s*background:\s*var\(--navy-blue-purple\)/);
  assert.match(css, /background:\s*var\(--navy-blue-purple\) padding-box, var\(--dashboard-edge\) border-box/);
  assert.match(css, /\.logo\s*\{[^}]*background:\s*#fff/);
});

test("light borders match dark border contrast and dashboard gradient styling", () => {
  const css = read("css/style.css");
  const light = css.match(/:root\s*\{([^}]*)\}/s)[1];
  const dark = css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/s)[1];
  const token = (block, name) => block.match(new RegExp(`--${name}:\\s*(#[0-9a-f]{6}|#fff)`, "i"))[1];
  const luminance = (hex) => {
    if (hex === "#fff") hex = "#ffffff";
    return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
  };
  const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + .05) / (low + .05);
  };
  for (const name of ["border", "border-strong"]) {
    assert.ok(Math.abs(contrast(token(light, name), token(light, "panel")) -
      contrast(token(dark, name), token(dark, "panel"))) < .02, name);
  }
  const stops = (block, name) => [...block.match(new RegExp(`--${name}:\\s*linear-gradient\\(([^;]+)`))[1]
    .matchAll(/#[0-9a-f]{6}/gi)].map(([hex]) => hex);
  const darkSurfaces = stops(dark, "navy-blue-purple");
  const darkEdge = stops(css.match(/:root\[data-theme="dark"\] #content:has\(> \.welcome-banner\)\s*\{([^}]*)\}/s)[1], "dashboard-edge");
  const lightEdge = stops(css.match(/:root:not\(\[data-theme="dark"\]\) #content:has\(> \.welcome-banner\)\s*\{([^}]*)\}/s)[1], "dashboard-edge");
  darkEdge.forEach((color, index) => assert.ok(
    Math.abs(contrast(color, darkSurfaces[index]) - contrast(lightEdge[index], token(light, "panel"))) < .02,
    `dashboard gradient stop ${index}`));
  assert.match(css, /linear-gradient\(var\(--panel\), var\(--panel\)\) padding-box, var\(--dashboard-edge\) border-box/);
  assert.match(css, /:root:not\(\[data-theme="dark"\]\).*\.dashboard-card:focus-visible\s*\{[^}]*outline:/);
});

test("table outlines and header contrast use shared theme tokens", () => {
  const css = read("css/style.css");
  assert.match(css, /\.table-wrap\s*\{[^}]*border:\s*1px solid var\(--border\)[^}]*border-radius:\s*8px/);
  assert.match(css, /\.table-wrap thead th\s*\{[^}]*background:\s*var\(--bg-soft\)[^}]*border-bottom-color:\s*var\(--border-strong\)/);
  assert.match(css, /\.panel-header\s*\{[^}]*border-bottom:\s*1px solid var\(--border-strong\)/);
  assert.match(css, /\.modal-header\s*\{[^}]*border-bottom-color:\s*var\(--border-strong\)/);
});

function setupTheme(initial, unavailable = false) {
  const saved = new Map(initial ? [["trovox-theme", initial]] : []);
  const events = {}, windowEvents = {}, messages = [];
  const button = {
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, callback) { this[name] = callback; }
  };
  const label = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } };
  let ready = false;
  const document = {
    documentElement: { dataset: {} },
    getElementById(id) { return ready ? ({ themeToggle: button, themeLabel: label })[id] : null; },
    addEventListener(name, callback) { events[name] = callback; }
  };
  const context = vm.createContext({
    document, window: { addEventListener(name, callback) { windowEvents[name] = callback; } },
    localStorage: {
      getItem(key) { if (unavailable) throw new Error("blocked"); return saved.get(key); },
      setItem(key, value) { if (unavailable) throw new Error("blocked"); saved.set(key, value); }
    },
    console: { error() {} },
    toast(message) { messages.push(message); },
    uiTranslate: (text) => `translated:${text}`
  });
  vm.runInContext(read("js/theme.js"), context);
  ready = true;
  events.DOMContentLoaded();
  return { document, saved, button, label, messages, windowEvents };
}

test("theme toggle updates and persists the selection and syncs across tabs", () => {
  const app = setupTheme();
  assert.equal(app.document.documentElement.dataset.theme, "light");
  assert.equal(app.label.textContent, "translated:Dark Mode");
  app.button.click();
  assert.equal(app.document.documentElement.dataset.theme, "dark");
  assert.equal(app.button.attributes["aria-pressed"], "true");
  assert.equal(app.label.attributes["data-i18n"], "Light Mode");
  assert.equal(app.saved.get("trovox-theme"), "dark");
  const reloaded = setupTheme(app.saved.get("trovox-theme"));
  assert.equal(reloaded.document.documentElement.dataset.theme, "dark");
  reloaded.windowEvents.storage({ key: "trovox-theme", newValue: "light" });
  assert.equal(reloaded.label.textContent, "translated:Dark Mode");
  reloaded.button.click();
  reloaded.button.click();
  assert.equal(reloaded.saved.get("trovox-theme"), "light");
});

test("theme toggle remains usable and reports a storage failure", () => {
  const app = setupTheme(null, true);
  app.button.click();
  assert.equal(app.document.documentElement.dataset.theme, "dark");
  assert.deepEqual(app.messages, ["Could not save theme preference."]);
});

test("Receipt Book navigation retains the Payment Receipt page title", () => {
  assert.match(read("index.html"), /data-tab="paymentreceipts"[^>]*><span data-i18n="Receipt Book">Receipt Book<\/span>/);
  assert.match(read("js/app.js"), /paymentreceipts:\s*"Payment Receipt"/);
});
