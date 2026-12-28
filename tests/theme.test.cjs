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
