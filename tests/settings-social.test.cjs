const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("settings social links retain their destinations and accessible icon labels", () => {
  const elements = {};
  const container = {
    innerHTML: "",
    querySelector(selector) {
      return elements[selector] ||= { value: "", addEventListener() {} };
    },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({
    AUTH_ROLE: "admin", DB: { settings: {} },
    validateSettings: () => ({ taxRules: [], salesTaxId: "", purchaseTaxId: "" }),
    localStorage: { getItem: () => null }, escapeHTML: (value) => String(value)
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/settings.js"), "utf8"), context);
  context.renderSettings(container);
  const links = [...container.innerHTML.matchAll(/<a class="btn btn-secondary btn-sm"[^>]*>[\s\S]*?<\/a>/g)].map((match) => match[0]);
  assert.equal(links.length, 2);
  for (const [index, [url, label]] of [
    ["https://x.com/Trovox0", "Follow Trovox on X"],
    ["https://www.instagram.com/Trovox0/", "Follow Trovox on Instagram"]
  ].entries()) {
    assert.ok(links[index].includes(`href="${url}"`));
    assert.ok(links[index].includes(`aria-label="${label}"`));
    assert.match(links[index], /rel="noopener noreferrer"/);
    assert.match(links[index], /<svg[^>]*aria-hidden="true"/);
    assert.doesNotMatch(links[index], />Follow Trovox/);
  }
});
