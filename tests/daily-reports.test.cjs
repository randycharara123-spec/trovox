const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const source = (name) => fs.readFileSync(path.join(root, "js", name), "utf8");

test("settings archive searches saved reports and opens the selected currency", () => {
  const elements = {};
  const buttons = [];
  const container = {
    innerHTML: "",
    querySelector(selector) {
      return elements[selector] ||= {
        value: "", innerHTML: "", addEventListener(type, handler) { this[type] = handler; }
      };
    },
    querySelectorAll(selector) {
      if (selector !== "[data-report-date]") return [];
      buttons.length = 0;
      for (const match of elements["#dailyReportList"].innerHTML.matchAll(/data-report-date="([^"]+)" data-report-currency="([^"]+)"/g)) {
        buttons.push({ dataset: { reportDate: match[1], reportCurrency: match[2] },
          addEventListener(type, handler) { this[type] = handler; } });
      }
      return buttons;
    }
  };
  let opened;
  const context = vm.createContext({
    AUTH_ROLE: "admin",
    DB: { settings: {}, dailyReports: [
      { date: "2026-03-10", currency: "USD" }, { date: "2026-03-10", currency: "EUR" },
      { date: "2026-03-11", currency: "USD" }
    ] },
    validateSettings: () => ({ taxRules: [], salesTaxId: "", purchaseTaxId: "" }),
    localStorage: { getItem: () => null }, escapeHTML: String,
    openEndOfDay(date, options) { opened = { date, currency: options.currency }; }
  });
  vm.runInContext(source("settings.js"), context);
  context.renderSettings(container);
  assert.match(container.innerHTML, /Daily Reports/);
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].dataset.reportDate, "2026-03-11");
  elements["#dailyReportSearch"].value = "eur";
  elements["#dailyReportSearch"].input();
  assert.equal(buttons.length, 1);
  buttons[0].click();
  assert.deepEqual(opened, { date: "2026-03-10", currency: "EUR" });
  elements["#dailyReportSearch"].value = "not found";
  elements["#dailyReportSearch"].input();
  assert.match(elements["#dailyReportList"].innerHTML, /No matching reports/);
});

test("PDF download contains report amounts, settlement and all pages", () => {
  const drawn = [], actions = [];
  const context2d = {
    fillRect() {}, fillText(value) { drawn.push(value); },
    measureText(value) { return { width: value.length * 14 }; }
  };
  const pdf = { addPage() { actions.push("page"); }, addImage() { actions.push("image"); },
    save(name) { actions.push(name); } };
  const context = vm.createContext({
    uiTranslate: (key, values = {}) => key.replace("{{amount}}", values.amount || ""),
    money: (value, currency) => `${currency} ${Number(value).toFixed(2)}`,
    eodDiscrepancy: (counted, expected) => counted - expected,
    window: { jspdf: { jsPDF: function () { return pdf; } } },
    document: { documentElement: { dir: "ltr" }, createElement: () => ({
      getContext: () => context2d, toDataURL: () => "data:image/jpeg;base64,AA=="
    }) }
  });
  vm.runInContext(source("daily-report-pdf.js"), context);
  const report = { date: "2026-03-10", currency: "EUR", expectedCash: 20,
    categories: Array.from({ length: 60 }, (_, i) => ({ key: `Sale ${i}`, count: 1, cash: 1, total: 2 })),
    profit: { netSales: 100, costOfGoods: 30, expenses: 10, netProfit: 60 } };
  context.downloadDailyReportPdf(report, 15, true);
  assert.ok(drawn.includes("EUR 15.00") || drawn.some((line) => line.includes("EUR 15.00")));
  assert.ok(drawn.some((line) => line.includes("Short by EUR 5.00")));
  assert.ok(drawn.some((line) => line.includes("EUR 60.00")));
  assert.ok(drawn.some((line) => line.includes("Sale 59")));
  assert.ok(actions.includes("page"));
  assert.equal(actions.at(-1), "daily-report-2026-03-10-EUR.pdf");
});
