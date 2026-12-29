const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("document customer dropdown filters names and IDs, supports keyboard selection and respects readonly", () => {
  const input = {
    value: "", attributes: {}, handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    focus() {},
    dispatchEvent(event) { this.handlers[event.type]?.(event); }
  };
  const option = { id: "customerOptions-option-0", setAttribute() {}, scrollIntoView() {} };
  const results = {
    hidden: true, innerHTML: "", handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    querySelectorAll() { return [option]; },
    querySelector() { return option; }
  };
  const toggle = { addEventListener(_type, handler) { this.click = handler; } };
  const context = vm.createContext({
    document: { getElementById: () => results },
    DB: { customers: [{ id: "C1", name: "Alpha" }, { id: "C2", name: "Beta" }] },
    escapeHTML: (value) => String(value),
    Event: class { constructor(type) { this.type = type; } }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/invoices.js"), "utf8"), context);
  context.setupDocumentCustomer({ elements: { customer: input }, querySelector: () => toggle }, "customerOptions");
  input.value = "c2";
  input.handlers.input();
  assert.match(results.innerHTML, /Beta/);
  assert.doesNotMatch(results.innerHTML, /Alpha/);
  input.handlers.keydown({ key: "ArrowDown", preventDefault() {} });
  input.handlers.keydown({ key: "Enter", preventDefault() {} });
  assert.equal(input.value, "Beta");
  assert.equal(results.hidden, true);
  assert.equal(input.attributes["aria-expanded"], "false");
  input.readOnly = true;
  toggle.click();
  assert.equal(results.hidden, true);
});
