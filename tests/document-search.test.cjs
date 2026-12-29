const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup() {
  const elements = {};
  const element = (selector) => elements[selector] ||= {
    value: "", disabled: false, validity: "",
    addEventListener(type, handler) { this[type] = handler; },
    setCustomValidity(message) { this.validity = message; },
    click() { if (this.onClick) this.onClick(); }
  };
  const products = [
    { id: "1", name: "Rice", barcode: "001" },
    { id: "2", name: "Flour", barcode: "002" }
  ];
  const added = [], messages = [];
  let scan, stopped = false, timer;
  element(".document-stop").onClick = () => { stopped = true; };
  const context = vm.createContext({
    DB: { products }, uiTranslate: (value) => value, toast: (message) => messages.push(message),
    setTimeout(callback) { timer = callback; return 1; },
    clearTimeout() { timer = null; },
    setupProductBarcodeScanner(_row, _search, callback) { scan = callback; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../js/invoices.js"), "utf8"), context);
  const setEnabled = context.setupDocumentProductSearch({ querySelector: element }, (product) => added.push(product.id));
  return { element, products, added, messages, setEnabled, scan: (value) => scan(value),
    flush: () => { const callback = timer; timer = null; if (callback) callback(); }, stopped: () => stopped };
}

test("row barcode entry selects the matching product and prevents ambiguous or unknown scans", () => {
  const f = setup(), input = f.element(".document-barcode-input");
  input.value = "001";
  input.input();
  f.flush();
  assert.deepEqual(f.added, ["1"]);
  assert.equal(input.validity, "");
  input.value = "unknown";
  input.input();
  assert.match(input.validity, /No product/);
  input.keydown({ key: "Enter", preventDefault() {} });
  assert.match(f.messages.pop(), /No product/);
  f.products[1].barcode = "001";
  input.value = "001";
  input.input();
  input.keydown({ key: "Enter", preventDefault() {} });
  assert.match(f.messages.pop(), /Multiple products/);
  assert.match(input.validity, /Multiple products/);
  assert.deepEqual(f.added, ["1"]);
});

test("row scanner stops on disable and ignores stale barcode timers", () => {
  const f = setup(), input = f.element(".document-barcode-input");
  input.value = "001";
  input.input();
  f.setEnabled(false);
  f.flush();
  assert.deepEqual(f.added, []);
  assert.equal(input.disabled, true);
  assert.equal(f.element(".document-scan").disabled, true);
  assert.equal(f.stopped(), true);
  f.setEnabled(true);
  f.scan("002");
  assert.deepEqual(f.added, ["2"]);
});

test("barcode prefixes wait for a complete scan or explicit Enter", () => {
  const f = setup(), input = f.element(".document-barcode-input");
  f.products[1].barcode = "0019";
  input.value = "001";
  input.input();
  f.flush();
  assert.deepEqual(f.added, []);
  input.keydown({ key: "Enter", preventDefault() {} });
  assert.deepEqual(f.added, ["1"]);
  input.value = "0019";
  input.input();
  f.flush();
  assert.deepEqual(f.added, ["1", "2"]);
});
