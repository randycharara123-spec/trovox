const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("the light palette is shared by the main screens and dialogs", () => {
  const css = read("css/style.css");
  assert.match(css, /:root\s*\{[^}]*color-scheme:\s*light/s);
  assert.doesNotMatch(css, /color-scheme:\s*dark|\[data-theme=["']dark["']\]/);
  for (const selector of [".invoice-list", ".pos-screen", ".pr-screen", ".modal"]) {
    const block = css.match(new RegExp(`^\\${selector}\\s*\\{([^}]*)\\}`, "m"));
    assert.ok(block, selector);
    assert.doesNotMatch(block[1], /--(?:bg|panel|text|primary|border)[\w-]*\s*:/, selector);
  }
  assert.doesNotMatch(read("js/enhancements.js"), /supermart-theme|dataset\.theme/);
  assert.doesNotMatch(read("index.html"), /id="themeToggle"/);
});

test("Receipt Book navigation retains the Payment Receipt page title", () => {
  assert.match(read("index.html"), /data-tab="paymentreceipts"[^>]*><span data-i18n="Receipt Book">Receipt Book<\/span>/);
  assert.match(read("js/app.js"), /paymentreceipts:\s*"Payment Receipt"/);
});
