const EOD_CATEGORIES = [
  { key: "Sale", cash: 1 },
  { key: "Sale (non-cash)", cash: 0 },
  { key: "Paid invoice (payment unknown)", cash: 0 },
  { key: "Sale Credit", cash: 0 },
  { key: "Invoice payment (cash)", cash: 1 },
  { key: "Invoice payment (non-cash)", cash: 0 },
  { key: "Account payment (cash)", cash: 1 },
  { key: "Account payment (non-cash)", cash: 0 },
  { key: "Return Sale", cash: -1 },
  { key: "Return Sale (non-cash)", cash: 0 },
  { key: "Return Sale Credit", cash: 0 },
  { key: "Purchase", cash: -1 },
  { key: "Purchase Credit", cash: 0 },
  { key: "Return Purchase", cash: 1 },
  // Expenses saved before "Paid from" existed have no method and never move drawer cash.
  { key: "Expense (cash)", cash: -1 },
  { key: "Expense (non-cash)", cash: 0 }
];

// Linked payments are counted on their payment date, not as cash on the invoice date.
function summarizeDay(db, date, currency = "USD") {
  const invoiceCurrency = (id) => db.invoices.find((invoice) => invoice.id === id)?.currency || "USD";
  db = { ...db,
    invoices: db.invoices.filter((row) => (row.currency || "USD") === currency),
    receipts: (db.receipts || []).filter((row) => (row.currency || (row.invoiceId ? invoiceCurrency(row.invoiceId) : "USD")) === currency),
    creditNotes: db.creditNotes.filter((row) => (row.currency || (row.invoiceId ? invoiceCurrency(row.invoiceId) : "USD")) === currency),
    transactions: currency === "USD" ? (db.transactions || []) : [],
    expenses: currency === "USD" ? (db.expenses || []) : [] };
  const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);
  // Pending or failed transfers are not money received.
  const received = (db.receipts || []).filter(isClearedPayment);
  const paymentDate = (receipt) => receipt.paymentMethod === "Bank transfer" ? receipt.clearingDate : receipt.date;
  const hasInvoicePayments = (invoice) => received.some((receipt) =>
    receipt.kind === "invoicePayment" && receipt.invoiceId === invoice.id);
  const invoiceRows = (status) => db.invoices.filter((i) => i.date === date &&
    (status === "Paid" ? i.status === "Paid" && !hasInvoicePayments(i) :
      i.status === "Sent" || (i.status === "Paid" && hasInvoicePayments(i))))
    .map((i) => ({ amount: status === "Paid" ? Math.max(0, Math.round(i.total * 100) -
      db.creditNotes.filter((note) => note.invoiceId === i.id && note.status !== "Draft")
        .reduce((total, note) => total + Math.round(note.amount * 100), 0)) / 100 : i.total }))
    .filter((row) => row.amount > 0);
  const txRows = (type) => (db.transactions || []).filter((t) => t.date === date && t.type === type && t.status !== "Cancelled");
  const rows = {
    "Sale": (db.receipts || []).filter((r) => r.kind === "sale" && r.paymentMethod === "Cash" && r.date === date),
    "Sale (non-cash)": (db.receipts || []).filter((r) => r.kind === "sale" && ["Visa", "Crypto"].includes(r.paymentMethod) && r.date === date),
    "Paid invoice (payment unknown)": invoiceRows("Paid"),
    "Sale Credit": [...invoiceRows("Sent"), ...(db.receipts || []).filter((r) => r.kind === "sale" && r.paymentMethod === "Credit" && r.date === date)],
    "Invoice payment (cash)": received.filter((r) => r.kind === "invoicePayment" && r.paymentMethod === "Cash" && r.date === date),
    "Invoice payment (non-cash)": received.filter((r) => r.kind === "invoicePayment" && r.paymentMethod !== "Cash" && paymentDate(r) === date),
    "Account payment (cash)": received.filter((r) => (r.kind === "manualPayment" || !r.kind) && r.paymentMethod === "Cash" && r.date === date),
    "Account payment (non-cash)": received.filter((r) => (r.kind === "manualPayment" || !r.kind) && r.paymentMethod !== "Cash" && paymentDate(r) === date),
    "Return Sale": [...txRows("Return Sale"), ...(db.receipts || []).filter((r) => r.kind === "return" && r.paymentMethod === "Cash" && r.date === date)],
    "Return Sale (non-cash)": (db.receipts || []).filter((r) => r.kind === "return" && ["Visa", "Crypto"].includes(r.paymentMethod) && r.date === date),
    "Return Sale Credit": [...db.creditNotes.filter((c) => c.status !== "Draft" && c.date === date), ...(db.receipts || []).filter((r) => r.kind === "return" && r.paymentMethod === "Credit" && r.date === date)],
    "Purchase": txRows("Purchase"),
    "Purchase Credit": txRows("Purchase Credit"),
    "Return Purchase": txRows("Return Purchase"),
    "Expense (cash)": (db.expenses || []).filter((e) => e.date === date && e.paymentMethod === "Cash"),
    "Expense (non-cash)": (db.expenses || []).filter((e) => e.date === date && e.paymentMethod !== "Cash")
  };
  const categories = EOD_CATEGORIES.map(({ key, cash }) => ({
    key, cash, count: rows[key].length, total: sum(rows[key])
  }));
  const expectedCash = categories.reduce((total, c) => total + c.cash * c.total, 0);
  const financials = getFinancialSummary((recordDate) => recordDate === date, db, currency);
  const cents = (value) => Math.round(value * 100) / 100;
  const profit = { netSales: cents(financials.sales), costOfGoods: cents(financials.costOfGoods),
    expenses: cents(financials.expenses), netProfit: cents(financials.profit) };
  return { date, currency, categories, expectedCash, profit,
    ...(currency !== "USD" && financials.incompleteCosts ? { profitUnavailable: true } : {}) };
}

function eodDiscrepancy(counted, expected) {
  return Math.round((counted - expected) * 100) / 100;
}

function saveDailyReport(summary, countedCash) {
  const previous = DB;
  DB = { ...DB, dailyReports: [
    ...(DB.dailyReports || []).filter((report) => report.date !== summary.date || (report.currency || "USD") !== (summary.currency || "USD")),
    { ...summary, countedCash, savedAt: new Date().toISOString() }
  ] };
  try {
    saveDB();
  } catch (error) {
    DB = previous;
    throw error;
  }
}

function renderEndOfDayBody(summary, counted = "", saved = false) {
  const date = summary.date;
  const currency = summary.currency || "USD";
  const currencies = [...new Set(["USD", ...DB.invoices.map((row) => row.currency || "USD"),
    ...(DB.creditNotes || []).map((row) => row.currency || "USD"),
    ...(DB.receipts || []).map((row) => row.currency || "USD"),
    ...(DB.dailyReports || []).map((row) => row.currency || "USD")])].sort();
  const rows = summary.categories.map((c) => `
    <tr><td data-i18n="${escapeHTML(c.key)}">${escapeHTML(c.key)}</td><td class="text-right">${c.count}</td>
    <td class="text-right">${c.cash ? (c.cash > 0 ? "+" : "−") : "—"}</td>
    <td class="text-right">${money(c.total, currency)}</td></tr>`).join("");
  const savedDates = (DB.dailyReports || []).filter((report) => (report.currency || "USD") === currency).slice().sort((a, b) => b.date.localeCompare(a.date));
  const unreviewed = (DB.receipts || []).filter((r) => r.paymentMethod === "Bank transfer" &&
    isClearedPayment(r) && !r.clearingDate);
  const status = saved && counted !== "" ? "Settled" : "Not settled";
  const profitRows = summary.profit ? [["Net sales", summary.profit.netSales], ["Cost of goods sold", -summary.profit.costOfGoods],
    ["Expenses", -summary.profit.expenses]].map(([label, amount]) =>
    `<tr><td data-i18n="${label}">${label}</td><td class="text-right">${money(amount, currency)}</td></tr>`).join("") : "";
  return `
    <div class="form-grid eod-controls">
      <div class="field"><label for="eodDate" data-i18n="Date">Date</label><input id="eodDate" type="date" value="${escapeHTML(date)}"></div>
      <div class="field"><label for="eodCurrency" data-i18n="Currency">Currency</label><select id="eodCurrency">${currencies.map((code) => `<option value="${escapeHTML(code)}"${code === currency ? " selected" : ""}>${escapeHTML(code)}</option>`).join("")}</select></div>
      <div class="field"><label for="eodSaved" data-i18n="Saved reports">Saved reports</label>
        <select id="eodSaved"><option value="" data-i18n="Choose a saved date">Choose a saved date</option>${savedDates.map((report) => `<option value="${escapeHTML(report.date)}"${saved && report.date === date ? " selected" : ""}>${escapeHTML(report.date)}</option>`).join("")}</select></div>
    </div>
    <div class="eod-report-heading"><p><strong data-i18n="Date">Date</strong>: ${escapeHTML(date)}</p>
      <p class="muted" data-i18n="${saved ? "Saved snapshot" : "Current summary"}">${saved ? "Saved snapshot" : "Current summary"}</p></div>
    <button type="button" class="btn btn-secondary btn-sm eod-controls" id="eodRefresh" data-i18n="Refresh from current data">Refresh from current data</button>
    <p class="muted" data-i18n="Current reports exclude paid invoices without linked cleared receipts from expected cash; saved snapshots retain their original calculation until refreshed.">Current reports exclude paid invoices without linked cleared receipts from expected cash; saved snapshots retain their original calculation until refreshed.</p>
    ${saved && !summary.currency ? `<p class="muted">Legacy snapshot: amounts may combine currencies. Refresh from current data to recalculate separately.</p>` : ""}
    ${unreviewed.length ? `<p class="muted">Cleared bank transfers with unknown clearing dates are excluded from daily totals. Review their dates in Payment Receipt: ${unreviewed.map((r) => escapeHTML(r.number)).join(", ")}.</p>` : ""}
    <p class="muted">Totals are shown per currency without conversion. Profit excludes costs with no matching currency and may be incomplete. Purchases, expenses and POS sales are recorded in USD.</p>
    <div class="table-wrap"><table><thead><tr><th data-i18n="Category">Category</th><th class="text-right" data-i18n="Count">Count</th><th class="text-right" data-i18n="Cash">Cash</th><th class="text-right" data-i18n="Total">Total</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="3" data-i18n="Expected cash in drawer">Expected cash in drawer</th><th class="text-right" id="eodExpected">${money(summary.expectedCash, currency)}</th></tr></tfoot></table></div>
    <div class="form-grid eod-cash">
      <div class="field"><label for="eodCounted" data-i18n="Physical cash counted">Physical cash counted</label>
        <input class="eod-controls" id="eodCounted" type="number" min="0" step=".01" value="${escapeHTML(String(counted))}" placeholder="0.00"><strong class="eod-print-only" id="eodCountedPrint">—</strong></div>
      <div class="field"><label data-i18n="Discrepancy">Discrepancy</label><strong id="eodDiscrepancy" data-i18n-live>—</strong></div>
      <div class="field"><label data-i18n="Settlement status">Settlement status</label><strong id="eodStatus" data-i18n="${status}">${status}</strong></div>
    </div>
    ${summary.profit ? `<div class="table-wrap"><table><thead><tr><th data-i18n="Daily financial result">Daily financial result</th><th class="text-right" data-i18n="Amount">Amount</th></tr></thead>
      <tbody>${profitRows}</tbody>
      <tfoot><tr><th data-i18n="Net profit (estimated)">Net profit (estimated)</th><th class="text-right" id="eodProfit">${summary.profitUnavailable ? "Unavailable: cost currency missing or mismatched" : money(summary.profit.netProfit, currency)}</th></tr></tfoot></table></div>` : ""}
    ${currency === "USD" ? `<details class="eod-controls" style="margin-top:16px"><summary><strong data-i18n="Record purchase / return">Record purchase / return</strong></summary>
      <form id="eodTxForm" class="form-grid" data-explicit-save style="margin-top:8px">
        <div class="field"><label data-i18n="Type">Type</label><select name="type">
          ${["Return Sale", "Purchase", "Purchase Credit", "Return Purchase"].map((t) => `<option value="${t}" data-i18n="${t}">${t}</option>`).join("")}</select></div>
        <div class="field"><label data-i18n="Amount">Amount</label><input name="amount" type="number" min=".01" step=".01" required></div>
        <div class="field full"><label data-i18n="Note">Note</label><input name="note"></div>
        <div class="field full"><button class="btn btn-secondary" type="submit" data-i18n="Add to {{date}}" data-i18n-param-date="${escapeHTML(date)}">Add to ${escapeHTML(date)}</button></div>
      </form>
    </details>` : ""}`;
}

function updateEodDiscrepancy(summary) {
  const output = document.getElementById("eodDiscrepancy");
  const input = document.getElementById("eodCounted");
  const printCount = document.getElementById("eodCountedPrint");
  if (input.value === "") {
    output.textContent = "—";
    output.className = "";
    printCount.textContent = "—";
    return;
  }
  printCount.textContent = money(Number(input.value), summary.currency || "USD");
  const diff = eodDiscrepancy(Number(input.value), summary.expectedCash);
  output.textContent = diff === 0 ? "Balanced" : `${diff > 0 ? "Over" : "Short"} by ${money(Math.abs(diff), summary.currency || "USD")}`;
  output.className = diff === 0 ? "positive" : "negative";
}

function openEndOfDay(date = now(), options = {}) {
  const currency = options.currency || "USD";
  const snapshot = options.current ? null : (DB.dailyReports || []).find((report) => report.date === date && (report.currency || "USD") === currency);
  const summary = snapshot || summarizeDay(DB, date, currency);
  const counted = options.counted ?? (snapshot?.countedCash ?? "");
  openModal("End of Day", renderEndOfDayBody(summary, counted, !!snapshot),
    `<button type="button" class="btn" id="eodSave" data-i18n="Save">Save</button><button type="button" class="btn btn-secondary" id="eodPdf" data-i18n="Download PDF">Download PDF</button><button type="button" class="btn btn-secondary" data-close-modal data-i18n="Close">Close</button><button type="button" class="btn btn-secondary" id="eodPrint" data-i18n="Print">Print</button>`);
  const input = document.getElementById("eodCounted");
  input.addEventListener("input", () => {
    updateEodDiscrepancy(summary);
    // An edited count is not settled until it is saved.
    const status = document.getElementById("eodStatus");
    if (status?.dataset) status.textContent = status.dataset.i18n = "Not settled";
  });
  document.getElementById("eodDate").addEventListener("change", (event) => {
    if (event.target.value) openEndOfDay(event.target.value, { currency });
  });
  document.getElementById("eodCurrency").addEventListener("change", (event) => openEndOfDay(date, { currency: event.target.value }));
  document.getElementById("eodSaved").addEventListener("change", (event) => {
    if (event.target.value) openEndOfDay(event.target.value, { currency });
  });
  document.getElementById("eodRefresh").addEventListener("click", () => {
    openEndOfDay(date, { current: true, counted: input.value, currency });
  });
  const validCount = () => input.value === "" || input.reportValidity();
  document.getElementById("eodSave").addEventListener("click", () => {
    if (!validCount()) return;
    try {
      saveDailyReport(summary, input.value === "" ? null : Number(input.value));
    } catch (error) {
      return;
    }
    document.getElementById("dailyReportSearch")?.dispatchEvent(new Event("input", { bubbles: true }));
    openEndOfDay(date, { currency });
    toast("Daily report saved", "success");
  });
  document.getElementById("eodPrint").addEventListener("click", () => {
    if (!validCount()) return;
    document.body.classList.add("printing-end-of-day");
    try { window.print(); }
    catch (error) { console.error("Could not print daily report.", error); toast("Could not print daily report.", "error"); }
    finally { document.body.classList.remove("printing-end-of-day"); }
  });
  document.getElementById("eodPdf").addEventListener("click", () => {
    if (!validCount()) return;
    try {
      downloadDailyReportPdf(summary, input.value === "" ? null : Number(input.value), !!snapshot && input.value === String(snapshot.countedCash ?? ""));
    } catch (error) {
      console.error("Could not download daily report PDF.", error);
      toast("Could not download daily report PDF.", "error");
    }
  });
  document.getElementById("eodTxForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    const previous = DB;
    DB = { ...DB, transactions: [...DB.transactions, { id: uid("TX"), date, type: data.type, amount: Number(data.amount), note: data.note.trim() }] };
    try { saveDB(); } catch (error) { DB = previous; return; }
    openEndOfDay(date, { current: true, counted: input.value, currency });
    toast("Transaction recorded", "success");
  });
  updateEodDiscrepancy(summary);
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("endOfDayBtn").addEventListener("click", () => openEndOfDay());
});
