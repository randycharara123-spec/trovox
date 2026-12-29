const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function setup() {
  const elements = {};
  const element = (id) => elements[id] ||= {
    value: "", innerHTML: "", textContent: "", attrs: {},
    addEventListener(type, handler) { this[type] = handler; }, focus() {},
    setAttribute(name, value) { this.attrs[name] = value; },
    removeAttribute(name) { delete this.attrs[name]; },
    setCustomValidity(value) { this.validationMessage = value; },
    replaceWith(value) { elements[id] = value; },
    select() {},
    reportValidity() { return true; }
  };
  const messages = [];
  let saved, failWrite = false, navigated, printed, failPrint = false;
  const printButton = {
    dataset: {},
    addEventListener(type, handler) { this[type] = handler; }
  };
  const container = {
    innerHTML: "",
    querySelectorAll(selector) { return selector === "[data-print-payment]" ? [printButton] : []; }
  };
  const classes = new Set();
  const context = vm.createContext({
    console: { error() {} },
    document: {
      getElementById: element, addEventListener() {},
      body: { classList: { add(name) { classes.add(name); }, remove(name) { classes.delete(name); } } }
    },
    window: { print() { printed = { html: element("paymentReceiptPrint").innerHTML, printing: classes.has("printing-payment-receipt") }; if (failPrint) throw new Error("printer unavailable"); } },
    localStorage: {
      getItem() { return null; },
      setItem(key, value) { if (failWrite) throw new Error("storage unavailable"); saved = JSON.parse(value); }
    },
    FormData: class { constructor(form) { return Object.entries(form.data); } },
    navigate(tab) { navigated = tab; },
    uiTranslate(value) { return value; }
  });
  const root = path.join(__dirname, "..", "js");
  for (const file of ["storage.js", "invoices.js", "creditnotes.js", "endofday.js", "receipts.js", "payment-receipts.js"]) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context);
  }
  context.toast = (message) => messages.push(message);
  vm.runInContext('DB.invoices[0].status = "Sent"; DB.invoices[0].date = "2026-03-01";', context);
  const invoiceId = vm.runInContext("DB.invoices[0].id", context);
  const customerId = vm.runInContext("DB.customers[0].id", context);
  const form = element("invoicePaymentForm");
  form.querySelector = (selector) => element(selector.slice(1));
  form.data = {
    receiptNumber: "RCT-1001", invoiceId, invoiceNumber: "INV-1001", customerId, date: "2026-03-02", amount: "20.00", paymentMethod: "Cash",
    bankName: "Example Bank", bankAccount: "123", bankReference: "Transfer 1", clearingDate: "2026-03-03", signature: " Jane "
  };
  context.renderPaymentReceipts(container);
  element("paymentManualChoice").hidden = true;
  return {
    context, container, element, form, printButton, invoiceId, customerId, messages, classes,
    submit(value) { form.submit({ preventDefault() {}, submitter: { value } }); },
    get saved() { return saved; }, get navigated() { return navigated; },
    get printed() { return printed; }, set failWrite(value) { failWrite = value; },
    set failPrint(value) { failPrint = value; }
  };
}

test("receipt form has the metadata, method tabs, four panels and footer without storing card secrets", () => {
  const f = setup();
  const html = f.container.innerHTML;
  const flow = ["Payment Receipt", 'id="paymentReceiptNumber"', 'id="paymentInvoiceSearch"', 'id="paymentCustomerSearch"',
    'id="invoicePaymentDate"', 'class="pr-tabs"', 'id="paymentCashFields"', 'id="paymentCardFields"', 'id="paymentCryptoFields"',
    'id="paymentBankFields"', 'id="paymentInvoicePayable"', 'id="invoicePaymentAmount"', 'id="paymentInvoiceBalance"',
    'id="invoicePaymentSignature"', 'id="paymentNotes"', 'value="print"', 'id="paymentCancel"', "Payment Receipt History",
    'id="paymentReceiptPrint"'].map((part) => html.indexOf(part));
  assert.ok(flow.every((index) => index >= 0));
  assert.deepEqual(flow, [...flow].sort((a, b) => a - b));
  for (const id of ["paymentInvoiceSearch", "paymentCustomerSearch"]) {
    assert.match(html, new RegExp(`<div class="search-field"><svg class="search-icon" aria-hidden="true" focusable="false"><use href="resource-icons.svg#search"></use></svg><input id="${id}"`));
  }
  assert.match(html, /id="paymentInvoiceSearch"[^>]*role="combobox"[^>]*aria-controls="paymentInvoiceResults"[^>]*><\/div>\s*<div id="paymentInvoiceResults"[^>]*role="listbox"/);
  assert.deepEqual([...html.matchAll(/name="paymentMethod" value="([^"]+)"/g)].map((match) => match[1]),
    ["Cash", "Card", "Crypto", "Bank transfer"]);
  assert.doesNotMatch(html, /paymentDrawerReference|name="drawerReference"/);
  for (const id of ["paymentCardNumber", "paymentCardExpiry", "paymentCardCvc"]) {
    assert.doesNotMatch(html.match(new RegExp(`<input id="${id}"[^>]*>`))[0], / name=/, id);
  }
});

test("new cash receipts omit the drawer reference while historical references remain readable", () => {
  const f = setup();
  f.form.data.cashTendered = "25";
  f.form.data.drawerReference = "old register";
  f.submit();
  assert.equal(f.saved.receipts[0].cashTendered, 25);
  assert.equal(f.saved.receipts[0].drawerReference, undefined);
  f.saved.receipts[0].drawerReference = "legacy register";
  const restored = f.context.validateDB(JSON.parse(JSON.stringify(f.saved)));
  assert.equal(restored.receipts[0].drawerReference, "legacy register");
  assert.match(f.context.formatPaymentReceipt(restored.receipts[0]), /legacy register/);
});

test("selected invoice currency is shown on the amount field and shared receipt", () => {
  const f = setup();
  vm.runInContext('DB.invoices[0].currency = "EUR";', f.context);
  f.element("paymentInvoiceSearch").value = "INV-1001";
  f.element("paymentInvoiceSearch").input();
  assert.equal(f.element("paymentAmountCurrency").textContent, "(EUR)");
  f.submit();
  assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /€20\.00/);
});

test("invoice receipts allocate partial and final payments without double-crediting the ledger", () => {
  const f = setup();
  f.element("paymentInvoiceSearch").value = "INV-1001";
  f.element("invoicePaymentAmount").value = "20";
  f.element("paymentInvoiceSearch").input();
  assert.match(f.element("paymentFoundInvoiceDetails").textContent, /\$96\.00/);
  assert.equal(f.element("paymentInvoiceBalance").textContent, "$76.00");
  f.submit();
  assert.equal(f.saved.invoices[0].status, "Sent");
  assert.equal(f.saved.receipts[0].amountPayable, 96);
  assert.equal(f.saved.receipts[0].balanceDue, 76);
  assert.equal(f.saved.receipts[0].signature, "Jane");
  assert.equal(f.context.getCustomerBalance("Green Market"), 76);
  assert.equal(f.context.getFinancialSummary().outstanding, 76);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").expectedCash, 20);
  assert.equal(f.navigated, "paymentreceipts");

  f.form.data = { ...f.form.data, receiptNumber: "RCT-1002", amount: "76", date: "2026-03-03", paymentMethod: "Bank transfer" };
  f.submit();
  assert.equal(f.saved.invoices[0].status, "Paid");
  assert.equal(f.saved.receipts[1].amountPayable, 76);
  assert.equal(f.saved.receipts[1].balanceDue, 0);
  assert.equal(f.context.getCustomerLedger("Green Market").amountPaid, 96);
  assert.equal(f.context.getCustomerBalance("Green Market"), 0);
  assert.equal(f.context.getFinancialSummary().outstanding, 0);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-01").expectedCash, 0);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-03").expectedCash, 0);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").expectedCash, 20);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts.length, 2);
});

test("a stale receipt number is refreshed without saving and can be confirmed", () => {
  const f = setup();
  vm.runInContext(`DB.receipts.push({id: "earlier", number: "RCT-1001", date: "2026-03-01",
    customer: "Green Market", amount: 1, paymentMethod: "Cash", signature: "Jane"});`, f.context);
  f.submit();
  assert.match(f.messages.at(-1), /number changed/);
  assert.equal(f.element("paymentReceiptNumber").value, "RCT-1002");
  assert.equal(vm.runInContext("DB.receipts.length", f.context), 1);
  assert.equal(f.saved, undefined);
  f.form.data.receiptNumber = f.element("paymentReceiptNumber").value;
  f.submit();
  assert.equal(f.saved.receipts.length, 2);
  assert.equal(f.saved.receipts[1].number, "RCT-1002");
});

test("linked return sales reduce the invoice payable and preserve a customer refund after later returns", () => {
  const f = setup();
  vm.runInContext(`
    const invoice = DB.invoices[0];
    const item = invoice.items[0];
    DB.creditNotes.push(buildCreditNote(
      {customer: invoice.customer, number: "CN-1", date: "2026-03-01", reason: "", discountRate: 0, taxRate: 0},
      [{productId: item.productId || "", invoiceLine: 0, name: item.name, qty: 1, price: item.price}], invoice.id));
  `, f.context);
  f.form.data.amount = "72";
  f.submit();
  assert.equal(f.saved.receipts[0].amountPayable, 72);
  assert.equal(f.saved.invoices[0].status, "Paid");
  assert.equal(f.context.getCustomerBalance("Green Market"), 0);
  vm.runInContext(`
    DB.creditNotes.push(buildCreditNote(
      {customer: invoice.customer, number: "CN-2", date: "2026-03-04", reason: "", discountRate: 0, taxRate: 0},
      [{productId: item.productId || "", invoiceLine: 0, name: item.name, qty: 1, price: item.price}], invoice.id));
    saveDB();
  `, f.context);
  assert.equal(f.context.getCustomerBalance("Green Market"), -24);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).creditNotes.length, 2);
});

test("invalid or failed payments do not mutate receipts or invoice status", () => {
  const f = setup();
  for (const [field, value, error] of [
    ["amount", "96.01", /exceed/], ["amount", "0.001", /valid payment/],
    ["date", "2026-02-28", /date/], ["paymentMethod", "Credit", /payment method/],
    ["invoiceId", "missing", /invoice/], ["signature", " ", /signature/]
  ]) {
    const original = f.form.data[field];
    f.form.data[field] = value;
    f.submit();
    assert.match(f.messages.at(-1), error);
    f.form.data[field] = original;
  }
  f.failWrite = true;
  f.form.data.amount = "96";
  f.submit();
  assert.match(f.messages.at(-1), /storage unavailable/);
  assert.equal(vm.runInContext("DB.receipts.length", f.context), 0);
  assert.equal(vm.runInContext("DB.invoices[0].status", f.context), "Sent");
});

test("payment receipt sharing and printing include escaped invoice and bank details", () => {
  const f = setup();
  f.form.data.paymentMethod = "Bank transfer";
  f.form.data.bankName = "Bank <&>";
  f.submit();
  const receipt = f.saved.receipts[0];
  const text = f.context.formatPaymentReceipt(receipt);
  for (const part of ["INV-1001", "$96.00", "$20.00", "$76.00", "Bank <&>", "123", "Transfer 1"]) {
    assert.ok(text.includes(part), part);
  }
  f.context.renderPaymentReceipts(f.container);
  assert.ok(f.container.innerHTML.includes(`https://wa.me/?text=${encodeURIComponent(text)}`));
  assert.ok(f.container.innerHTML.includes(`body=${encodeURIComponent(text)}`));
  f.printButton.dataset.printPayment = receipt.id;
  f.printButton.click();
  assert.equal(f.printed.printing, true);
  assert.match(f.printed.html, /Bank &lt;&amp;&gt;/);
  assert.match(f.printed.html, /INV-1001/);
  assert.equal(f.classes.has("printing-payment-receipt"), false);
});

test("invoice search filters by number or customer and clears stale selections", () => {
  const f = setup();
  vm.runInContext(`DB.invoices.push({ ...DB.invoices[0], id: "other", number: "INV-2000", customer: "City Corner" });`, f.context);
  f.context.renderPaymentReceipts(f.container);
  const search = f.element("paymentInvoiceSearch");
  const select = f.element("paymentInvoice");
  search.value = "INV-1001";
  search.input();
  assert.equal(select.value, f.invoiceId);
  assert.match(f.element("paymentFoundInvoiceDetails").textContent, /INV-1001.*Green Market/);
  search.value = "city";
  search.input();
  assert.match(f.element("paymentInvoiceResults").innerHTML, /INV-2000/);
  assert.doesNotMatch(f.element("paymentInvoiceResults").innerHTML, /INV-1001/);
  assert.equal(select.value, "");
  assert.equal(f.element("paymentFoundInvoice").hidden, true);
  search.value = "no match";
  search.input();
  assert.equal(f.element("paymentInvoiceSearchStatus").textContent, "Not found");
  search.value = "1001";
  search.input();
  assert.match(f.element("paymentInvoiceResults").innerHTML, /INV-1001/);
  assert.doesNotMatch(f.element("paymentInvoiceResults").innerHTML, /INV-2000/);
});

test("unfinished receipt survives rerender and invalidates an invoice no longer payable", () => {
  const f = setup();
  const search = f.element("paymentInvoiceSearch");
  search.value = "INV-1001";
  search.input();
  f.element("invoicePaymentAmount").value = "20";
  f.element("paymentNotes").value = "Keep these notes";
  const attachment = { name: "transfer.png" };
  f.element("paymentBankAttachment").files = [attachment];
  f.context.renderPaymentReceipts(f.container);
  assert.equal(f.element("invoicePaymentForm"), f.form);
  assert.equal(search.value, "INV-1001");
  assert.equal(f.element("paymentInvoice").value, f.invoiceId);
  assert.equal(f.element("invoicePaymentAmount").value, "20");
  assert.equal(f.element("paymentNotes").value, "Keep these notes");
  assert.equal(f.element("paymentBankAttachment").files[0], attachment);

  vm.runInContext('DB.invoices[0].status = "Paid"', f.context);
  f.context.renderPaymentReceipts(f.container);
  assert.equal(f.element("paymentInvoice").value, "");
  assert.equal(search.value, "INV-1001");
  assert.equal(f.element("paymentNotes").value, "Keep these notes");
  assert.match(f.element("paymentAllocationStatus").textContent, /matching unpaid invoice/);
});

test("cancelling or successfully saving discards the receipt draft", () => {
  for (const action of ["cancel", "save"]) {
    const f = setup();
    if (action === "cancel") f.element("paymentCancel").click();
    else f.submit();
    assert.equal(vm.runInContext("paymentReceiptDraft", f.context), null);
  }
});

test("navigating away while an attachment is read keeps the draft without saving", async () => {
  const f = setup();
  let reader;
  f.context.FileReader = class {
    constructor() { reader = this; }
    readAsDataURL() {}
  };
  f.form.data.paymentMethod = "Bank transfer";
  f.element("paymentBankAttachment").files = [{ type: "image/png", size: 3 }];
  f.submit("print");
  const getElement = f.context.document.getElementById;
  f.context.document.getElementById = (id) => id === "invoicePaymentForm" ? null : getElement(id);
  reader.result = "data:image/png;base64,YWJj";
  reader.onload();
  await new Promise(setImmediate);
  assert.equal(f.saved, undefined);
  assert.equal(f.form.inert, false);
  assert.match(f.messages.at(-1), /not saved/);
  f.context.document.getElementById = getElement;
  f.context.renderPaymentReceipts(f.container);
  assert.equal(f.element("invoicePaymentForm"), f.form);
  assert.equal(f.element("paymentBankAttachment").files.length, 1);
});

test("invoice search displays live, selectable matches including exact-number prefixes", () => {
  const f = setup();
  vm.runInContext(`DB.invoices.push(
    { ...DB.invoices[0], id: "longer", number: "INV-1001-EXT", customer: "City Corner" },
    { ...DB.invoices[0], id: "draft", number: "INV-1001-DRAFT", status: "Draft" });`, f.context);
  const search = f.element("paymentInvoiceSearch");
  const results = f.element("paymentInvoiceResults");
  search.value = "inv-1001";
  search.input();
  assert.equal(f.element("paymentInvoice").value, "");
  assert.equal(results.hidden, false);
  assert.equal(search.attrs["aria-expanded"], "true");
  assert.match(results.innerHTML, /INV-1001 — Green Market/);
  assert.match(results.innerHTML, /INV-1001-EXT — City Corner/);
  assert.doesNotMatch(results.innerHTML, /DRAFT/);

  const options = [0, 1].map((index) => ({
    id: `paymentInvoiceOption${index}`, attrs: {},
    setAttribute(name, value) { this.attrs[name] = value; }, scrollIntoView() {}
  }));
  results.querySelectorAll = () => options;
  const key = (name) => ({ key: name, preventDefault() {}, stopPropagation() {} });
  search.keydown(key("ArrowDown"));
  search.keydown(key("ArrowDown"));
  assert.equal(search.attrs["aria-activedescendant"], "paymentInvoiceOption1");
  search.keydown(key("Enter"));
  assert.equal(f.element("paymentInvoice").value, "longer");
  assert.equal(f.element("paymentCustomerAccount").value, vm.runInContext("DB.customers[1].id", f.context));
  assert.equal(search.value, "INV-1001-EXT");
  assert.equal(results.hidden, true);
  assert.equal(search.attrs["aria-expanded"], "false");
  Object.assign(f.form.data, {
    invoiceId: f.element("paymentInvoice").value,
    invoiceNumber: search.value,
    customerId: f.element("paymentCustomerAccount").value
  });
  f.submit();
  assert.equal(f.saved.receipts[0].invoiceId, "longer");
  assert.equal(f.saved.receipts[0].customer, "City Corner");

  search.value = "late";
  search.input();
  assert.equal(results.hidden, true);
  vm.runInContext(`DB.invoices.push({ ...DB.invoices[0], id: "late", number: "LATE-1" });`, f.context);
  search.input();
  assert.match(results.innerHTML, /LATE-1/);
  vm.runInContext('DB.invoices.find((invoice) => invoice.id === "late").status = "Paid";', f.context);
  results.click({ target: { closest() { return { dataset: { invoiceResult: "late" } }; } } });
  assert.equal(f.element("paymentInvoice").value, "");
  assert.equal(results.hidden, true);
});

test("choosing an invoice result synchronizes the customer and editing the customer clears the link", () => {
  const f = setup();
  vm.runInContext(`DB.invoices.push({ ...DB.invoices[0], id: "other", number: "INV-2000", customer: "City Corner" });`, f.context);
  f.context.renderPaymentReceipts(f.container);
  const customerSelect = f.element("paymentCustomerAccount");
  const search = f.element("paymentInvoiceSearch");
  search.value = "city";
  search.input();
  f.element("paymentInvoiceResults").click({ target: { closest() { return { dataset: { invoiceResult: "other" } }; } } });
  const otherId = vm.runInContext("DB.customers[1].id", f.context);
  assert.equal(customerSelect.value, otherId);
  assert.match(f.element("paymentFoundInvoiceDetails").textContent, /City Corner/);
  assert.equal(search.value, "INV-2000");
  f.element("paymentCustomerSearch").value = "Green";
  f.element("paymentCustomerSearch").input();
  assert.equal(f.element("paymentInvoice").value, "");
  assert.equal(customerSelect.value, "");
  assert.match(f.element("paymentAllocationStatus").textContent, /matching unpaid invoice/);
  f.element("paymentCustomerResults").click({ target: { closest() { return { dataset: { customerResult: otherId } }; } } });
  assert.equal(f.element("paymentInvoice").value, "other");
  assert.match(f.element("paymentCustomerSearch").value, /City Corner/);
  f.form.data.customerId = otherId;
  f.submit();
  assert.match(f.messages.at(-1), /account matching/);
  assert.equal(vm.runInContext("DB.receipts.length", f.context), 0);
});

test("customer search filters by name or ID, selects by keyboard and clears stale selection", () => {
  const f = setup();
  const search = f.element("paymentCustomerSearch"), results = f.element("paymentCustomerResults");
  search.value = "city";
  search.input();
  assert.match(results.innerHTML, /City Corner/);
  assert.doesNotMatch(results.innerHTML, /Green Market/);
  assert.equal(search.validationMessage, "Select customer");
  const option = { id: "paymentCustomerOption0", setAttribute() {}, scrollIntoView() {} };
  results.querySelectorAll = () => [option];
  search.keydown({ key: "ArrowDown", preventDefault() {} });
  assert.equal(search.attrs["aria-activedescendant"], option.id);
  search.keydown({ key: "Enter", preventDefault() {} });
  const otherId = vm.runInContext("DB.customers[1].id", f.context);
  assert.equal(f.element("paymentCustomerAccount").value, otherId);
  assert.equal(search.validationMessage, "");
  assert.equal(results.hidden, true);
  search.value = "missing";
  search.input();
  assert.equal(f.element("paymentCustomerAccount").value, "");
  assert.equal(search.validationMessage, "Select customer");
  assert.equal(f.element("paymentCustomerSearchStatus").textContent, "No customers found");
  search.value = otherId;
  search.input();
  assert.match(results.innerHTML, /City Corner/);
  search.keydown({ key: "Enter", preventDefault() {} });
  assert.equal(f.element("paymentCustomerAccount").value, otherId);
  search.keydown({ key: "Enter", preventDefault() {} });
  assert.equal(f.element("paymentCustomerAccount").value, otherId);
});

test("manual receipts credit the customer but do not allocate to an invoice", () => {
  const f = setup();
  Object.assign(f.form.data, { invoiceId: "", invoiceNumber: "EXT-101", notes: "Manual payment" });
  f.submit("print");
  const receipt = f.saved.receipts[0];
  assert.equal(receipt.kind, "manualPayment");
  assert.equal(receipt.invoiceNumber, "EXT-101");
  assert.equal(receipt.invoiceId, undefined);
  assert.equal(receipt.balanceDue, undefined);
  assert.equal(f.saved.invoices[0].status, "Sent");
  assert.equal(f.context.invoiceBalanceCents(f.saved.invoices[0]), 9600);
  assert.equal(f.context.getCustomerBalance("Green Market"), 76);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").expectedCash, 20);
  assert.match(f.printed.html, /Unlinked account payment/);
  assert.match(f.printed.html, /EXT-101/);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].notes, "Manual payment");
  const invalid = JSON.parse(JSON.stringify(f.saved));
  invalid.receipts[0].customerId = "missing";
  assert.throws(() => f.context.validateDB(invalid), /customer/);
});

test("manual payments require an account and cannot bypass existing invoice links", () => {
  const f = setup();
  Object.assign(f.form.data, { invoiceId: "", invoiceNumber: " inv-1001 " });
  f.submit();
  assert.match(f.messages.at(-1), /matching invoice/);
  f.form.data.invoiceNumber = "EXT-101";
  f.form.data.customerId = "missing";
  f.submit();
  assert.match(f.messages.at(-1), /account/);
  assert.equal(vm.runInContext("DB.receipts.length", f.context), 0);
  f.element("paymentInvoiceSearch").value = "INV-1001";
  vm.runInContext('DB.invoices[0].status = "Paid"', f.context);
  f.context.renderPaymentReceipts(f.container);
  f.element("paymentInvoiceSearch").input();
  assert.match(f.element("paymentInvoiceSearchStatus").textContent, /not available/);
});

test("partial matches require choosing an invoice or explicitly confirming a manual payment", () => {
  const f = setup();
  f.element("paymentInvoiceSearch").value = "INV-100";
  f.element("paymentInvoiceSearch").input();
  Object.assign(f.form.data, { invoiceId: "", invoiceNumber: "INV-100" });
  f.submit();
  assert.match(f.messages.at(-1), /confirm an unlinked account payment/);
  assert.equal(vm.runInContext("DB.receipts.length", f.context), 0);
  f.element("paymentUseManual").checked = true;
  f.submit();
  assert.equal(f.saved.receipts[0].kind, "manualPayment");
});

test("manual payment method details survive backups and count as non-cash", () => {
  const f = setup();
  Object.assign(f.form.data, { invoiceId: "", invoiceNumber: "EXT-201", paymentMethod: "Crypto",
    cryptoAddress: "wallet", cryptoNetwork: "network" });
  f.submit();
  assert.equal(f.saved.receipts[0].cryptoNetwork, "network");
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].cryptoAddress, "wallet");
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").expectedCash, 0);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").categories.find((c) => c.key === "Account payment (non-cash)").total, 20);
});

test("manual bank transfer attachments are retained, and failed saves roll back account credits", () => {
  const f = setup();
  Object.assign(f.form.data, { invoiceId: "", invoiceNumber: "EXT-301", paymentMethod: "Bank transfer",
    bankName: "Bank", bankReference: "42", attachment: "data:image/png;base64,YWJj" });
  f.failWrite = true;
  f.submit();
  assert.equal(f.context.getCustomerBalance("Green Market"), 96);
  assert.match(f.messages.at(-1), /could not be saved/i);
  f.failWrite = false;
  f.submit();
  const receipt = f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0];
  assert.equal(receipt.attachment, "data:image/png;base64,YWJj");
  assert.equal(receipt.bankReference, "42");
  assert.equal(f.context.getCustomerBalance("Green Market"), 76);
});

test("selection displays invoice summary and remaining balance without adding tax", () => {
  const f = setup();
  vm.runInContext(`DB.invoices[0].customerEmail = "invoice@example.com"; DB.invoices[0].customerPhone = "555-0123";
    DB.invoices[0].taxRate = 10; DB.invoices[0].taxAmount = 8.73;`, f.context);
  f.element("paymentInvoiceSearch").value = "INV-1001";
  f.element("invoicePaymentAmount").value = "20.25";
  f.element("paymentInvoiceSearch").input();
  assert.match(f.element("paymentFoundInvoiceDetails").textContent, /INV-1001.*Green Market.*\$96\.00/);
  assert.equal(f.element("paymentInvoicePayable").textContent, "$96.00");
  assert.equal(f.element("paymentInvoiceBalance").textContent, "$75.75");
  f.element("invoicePaymentAmount").value = "96.01";
  f.element("invoicePaymentAmount").input();
  assert.equal(f.element("paymentInvoiceBalance").textContent, "—");
  f.form.data.amount = "20.25";
  f.form.data.notes = " Thank you <customer> ";
  f.submit();
  assert.equal(f.saved.receipts[0].invoiceTaxAmount, 8.73);
  assert.equal(f.saved.receipts[0].amountPayable, 96);
  assert.equal(f.saved.receipts[0].balanceDue, 75.75);
  assert.equal(f.saved.receipts[0].notes, "Thank you <customer>");
  assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /Invoice tax: \$8\.73/);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].notes, "Thank you <customer>");
});

test("payment method fields toggle and only valid relevant details are saved", () => {
  const f = setup();
  f.form.change({ target: { name: "paymentMethod", value: "Bank transfer" } });
  assert.equal(f.element("paymentBankFields").hidden, false);
  assert.equal(f.element("paymentBankFields").disabled, false);
  assert.equal(f.element("paymentCardFields").disabled, true);
  f.form.change({ target: { name: "paymentMethod", value: "Card" } });
  assert.equal(f.element("paymentBankFields").hidden, true);
  assert.equal(f.element("paymentBankFields").disabled, true);
  assert.equal(f.element("paymentCardFields").hidden, false);
  f.form.data.paymentMethod = "Card";
  f.form.data.cardLast4 = "1234567890123456";
  f.submit();
  assert.match(f.messages.at(-1), /too long/);
  f.form.data.cardLast4 = "12ab";
  f.submit();
  assert.match(f.messages.at(-1), /four card digits/);
  f.form.data.cardLast4 = "1234";
  f.submit();
  assert.equal(f.saved.receipts[0].cardLast4, "1234");
  assert.equal(f.saved.receipts[0].bankAccount, "");
  assert.equal(f.saved.receipts[0].bankReference, "");
  assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /Card last 4 digits: 1234/);
  const invalid = JSON.parse(JSON.stringify(f.saved));
  invalid.receipts[0].cardLast4 = "1234567890123456";
  assert.throws(() => f.context.validateDB(invalid), /cardLast4/);
});

test("crypto details are required, saved, shared, printed and validated", () => {
  const f = setup();
  f.form.change({ target: { name: "paymentMethod", value: "Crypto" } });
  assert.equal(f.element("paymentCryptoFields").disabled, false);
  f.form.data.paymentMethod = "Crypto";
  f.submit();
  assert.match(f.messages.at(-1), /Wallet ID/);
  Object.assign(f.form.data, { cryptoAddress: " wallet <123> ", cryptoNetwork: " Ethereum ", cryptoAsset: "USDT",
    cryptoAmount: "20.00", transactionHash: " 0xabc ", signature: "Jane <Doe>" });
  f.submit("print");
  const receipt = f.saved.receipts[0];
  assert.match(f.printed.html, /Authorized Online Signature/);
  assert.match(f.printed.html, /Jane &lt;Doe&gt;/);
  assert.match(f.printed.html, /wallet &lt;123&gt;/);
  const normalized = f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0];
  assert.equal(normalized.cryptoAddress, "wallet <123>");
  assert.equal(normalized.transactionHash, "0xabc");
  assert.equal(normalized.cryptoAmount, "20.00");
  assert.match(f.context.formatPaymentReceipt(receipt), /Wallet ID: wallet <123>/);
  const invalid = JSON.parse(JSON.stringify(f.saved));
  invalid.receipts[0].cryptoAddress = "";
  assert.throws(() => f.context.validateDB(invalid), /wallet/i);
});

test("older check payments remain valid", () => {
  const f = setup();
  f.submit();
  const legacy = JSON.parse(JSON.stringify(f.saved));
  Object.assign(legacy.receipts[0], { paymentMethod: "Check", bankName: "Bank", checkNumber: "CH-42" });
  assert.equal(f.context.validateDB(legacy).receipts[0].checkNumber, "CH-42");
});

for (const [outcome, balance, status] of [["Cleared", 0, "Paid"], ["Failed / Returned", 9600, "Sent"]]) {
  test(`a pending transfer counts only once cleared (${outcome})`, () => {
    const f = setup();
    Object.assign(f.form.data, { paymentMethod: "Bank transfer", amount: "96", transferStatus: "Pending Verification" });
    f.submit();
    const invoice = () => vm.runInContext("DB.invoices[0]", f.context);
    assert.equal(f.context.invoiceBalanceCents(invoice()), 9600);
    assert.equal(f.context.getCustomerBalance("Green Market"), 96);
    assert.equal(invoice().status, "Sent");
    assert.equal(f.context.summarizeDay(f.saved, "2026-03-02").categories.find((c) => c.key === "Invoice payment (non-cash)").total, 0);
    assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /Settlement status: Not settled/);
    assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].transferStatus, "Pending Verification");
    assert.equal(f.context.updateTransferStatus(f.saved.receipts[0].id, outcome, "2026-03-05"), true);
    assert.equal(f.context.invoiceBalanceCents(invoice()), balance);
    assert.equal(invoice().status, status);
    f.context.validateDB(JSON.parse(JSON.stringify(f.saved)));
  });
}

test("cleared bank transfers use the verified clearing date and legacy dates require review", () => {
  const f = setup();
  Object.assign(f.form.data, { paymentMethod: "Bank transfer", transferStatus: "Pending Verification" });
  f.submit();
  const id = f.saved.receipts[0].id;
  assert.equal(f.context.updateTransferStatus(id, "Cleared", ""), false);
  assert.equal(f.context.updateTransferStatus(id, "Cleared", "2026-02-30"), false);
  assert.equal(f.context.updateTransferStatus(id, "Cleared", "2026-03-05"), true);
  const total = (date) => f.context.summarizeDay(f.saved, date).categories.find((c) => c.key === "Invoice payment (non-cash)").total;
  assert.equal(total("2026-03-02"), 0);
  assert.equal(total("2026-03-05"), 20);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].clearingDate, "2026-03-05");
  vm.runInContext('delete DB.receipts[0].clearingDate; saveDB()', f.context);
  assert.equal(total("2026-03-02"), 0);
  assert.equal(total("2026-03-05"), 0);
  assert.equal(f.context.reviewTransferClearingDate(id, "2026-03-06"), true);
  assert.equal(total("2026-03-06"), 20);
  assert.equal(f.context.reviewTransferClearingDate(id, "2026-03-07"), true);
  assert.equal(total("2026-03-06"), 0);
  assert.equal(total("2026-03-07"), 20);
});

test("a transfer initially recorded as cleared requires an actual clearing date", () => {
  const f = setup();
  Object.assign(f.form.data, { paymentMethod: "Bank transfer", clearingDate: "" });
  f.submit();
  assert.equal(f.saved, undefined);
  assert.match(f.messages.at(-1), /clearing date/i);
  f.form.data.clearingDate = "2026-03-04";
  f.submit();
  assert.equal(f.saved.receipts[0].clearingDate, "2026-03-04");
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-04").categories.find((c) => c.key === "Invoice payment (non-cash)").total, 20);
});

test("legacy account bank transfers retain a reviewed clearing date", () => {
  const f = setup();
  vm.runInContext(`DB.receipts.push({id:"old-bank", number:"RCT-OLD", date:"2026-03-01",
    customer:"Green Market", amount:15, paymentMethod:"Bank transfer", signature:"Jane"}); saveDB();`, f.context);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-01").categories.find((c) => c.key === "Account payment (non-cash)").total, 0);
  assert.equal(f.context.reviewTransferClearingDate("old-bank", "2026-03-04"), true);
  assert.equal(f.context.summarizeDay(f.saved, "2026-03-04").categories.find((c) => c.key === "Account payment (non-cash)").total, 15);
  assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].clearingDate, "2026-03-04");
});

test("crypto network is required for new payments but older receipts remain valid", () => {
  const f = setup();
  Object.assign(f.form.data, { paymentMethod: "Crypto", cryptoAddress: "wallet" });
  f.submit();
  assert.match(f.messages.at(-1), /network is required/);
  f.form.data.cryptoNetwork = "Bitcoin";
  f.submit();
  assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /Network: Bitcoin/);
  const legacy = JSON.parse(JSON.stringify(f.saved));
  delete legacy.receipts[0].cryptoNetwork;
  assert.equal(f.context.validateDB(legacy).receipts[0].cryptoAddress, "wallet");
});

test("settlement status follows the entered payment and is included in the receipt", () => {
  const f = setup();
  f.element("paymentInvoiceSearch").value = "INV-1001";
  const amount = f.element("invoicePaymentAmount");
  amount.value = "20";
  f.element("paymentInvoiceSearch").input();
  assert.equal(f.element("paymentSettlementStatus").textContent, "Partial Payment");
  amount.value = "96";
  amount.input();
  assert.equal(f.element("paymentSettlementStatus").textContent, "Paid in Full");
  amount.value = "96.01";
  amount.input();
  assert.equal(f.element("paymentSettlementStatus").textContent, "—");
  f.form.data.amount = "96";
  f.submit();
  assert.match(f.context.formatPaymentReceipt(f.saved.receipts[0]), /Settlement status: Fully settled/);
});

test("optional payment images are saved, downloadable and validated without duplicate submissions", async () => {
  for (const [method, id] of [["Bank transfer", "paymentBankAttachment"]]) {
    const f = setup();
    const image = "data:image/png;base64,YWJj";
    let reader;
    f.context.FileReader = class {
      constructor() { reader = this; }
      readAsDataURL() {}
    };
    f.form.data.paymentMethod = method;
    f.element(id).files = [{ type: "image/png", size: 3 }];
    f.submit();
    f.submit();
    assert.equal(vm.runInContext("DB.receipts.length", f.context), 0);
    reader.result = image;
    reader.onload();
    await new Promise(setImmediate);
    assert.equal(f.saved.receipts.length, 1);
    assert.equal(f.context.validateDB(JSON.parse(JSON.stringify(f.saved))).receipts[0].attachment, image);
    f.context.renderPaymentReceipts(f.container);
    assert.match(f.container.innerHTML, /download="receipt-attachment"/);
    const invalid = JSON.parse(JSON.stringify(f.saved));
    invalid.receipts[0].attachment = "data:text/html;base64,YWJj";
    assert.throws(() => f.context.validateDB(invalid), /attachment/);
    invalid.receipts[0].attachment = image;
    invalid.receipts[0].paymentMethod = "Cash";
    assert.throws(() => f.context.validateDB(invalid), /attachment/);
  }
});

test("invalid images, read errors and storage failures do not save a receipt", async () => {
  for (const mode of ["type", "size", "read", "storage"]) {
    const f = setup();
    f.form.data.paymentMethod = "Bank transfer";
    f.element("paymentBankAttachment").files = [{
      type: mode === "type" ? "image/svg+xml" : "image/png",
      size: mode === "size" ? 1024 * 1024 + 1 : 3
    }];
    f.context.FileReader = class {
      readAsDataURL() {
        if (mode === "read") this.onerror();
        else { this.result = "data:image/png;base64,YWJj"; this.onload(); }
      }
    };
    if (mode === "storage") f.failWrite = true;
    f.submit();
    await new Promise(setImmediate);
    assert.equal(vm.runInContext("DB.receipts.length", f.context), 0, mode);
    assert.match(f.messages.at(-1), /could not be saved/i);
    assert.equal(f.form.inert, false);
  }
});

test("attachment validation enforces the exact 1 MB limit", () => {
  const f = setup();
  const dataUrl = (bytes) => `data:image/png;base64,${Buffer.alloc(bytes).toString("base64")}`;
  assert.equal(f.context.validReceiptAttachment(dataUrl(1024 * 1024)), true);
  assert.equal(f.context.validReceiptAttachment(dataUrl(1024 * 1024 + 1)), false);
  assert.equal(f.context.validReceiptAttachment("data:image/png;base64,YQ="), false);
});

test("save and print saves once and reports print failure without losing the receipt", () => {
  const f = setup();
  f.form.data.paymentMethod = "Bank transfer";
  f.form.data.bankReference = "CHK-7";
  f.form.data.notes = "Paid <partially>";
  f.submit("print");
  assert.equal(f.saved.receipts.length, 1);
  assert.equal(f.saved.receipts[0].bankReference, "CHK-7");
  assert.equal(f.printed.printing, true);
  assert.match(f.printed.html, /CHK-7/);
  assert.match(f.printed.html, /Paid &lt;partially&gt;/);
  assert.equal(f.classes.has("printing-payment-receipt"), false);
  const failed = setup();
  failed.failPrint = true;
  failed.submit("print");
  assert.equal(failed.saved.receipts.length, 1);
  assert.equal(failed.classes.has("printing-payment-receipt"), false);
  assert.match(failed.messages.at(-1), /saved, but printing failed/);
  assert.equal(failed.navigated, "paymentreceipts");
});

test("legacy unlinked payments remain available to print and share on the Receipts page", () => {
  const f = setup();
  vm.runInContext(`DB.receipts.push({id: "legacy", number: "RCT-1001", date: "2026-03-02",
    customer: "Green Market", amount: 10, paymentMethod: "Cash", signature: "Jane"}); saveDB();`, f.context);
  f.context.renderPaymentReceipts(f.container);
  assert.match(f.container.innerHTML, /RCT-1001/);
  assert.doesNotMatch(f.container.innerHTML, />undefined</);
  f.printButton.dataset.printPayment = "legacy";
  f.printButton.click();
  assert.match(f.printed.html, /\$10\.00/);
  assert.doesNotMatch(f.printed.html, /Invoice number/);
});

test("older linked invoice payments without an account ID remain valid", () => {
  const f = setup();
  f.submit();
  const legacy = JSON.parse(JSON.stringify(f.saved));
  delete legacy.receipts[0].customerId;
  assert.equal(f.context.validateDB(legacy).receipts[0].invoiceId, f.invoiceId);
});

test("backup validation rejects tampered invoice payment links and balances", () => {
  const f = setup();
  f.submit();
  const invalid = JSON.parse(JSON.stringify(f.saved));
  invalid.receipts[0].balanceDue = 0;
  assert.throws(() => f.context.validateDB(invalid), /balance/);
  invalid.receipts[0].balanceDue = 76;
  invalid.receipts[0].invoiceId = "missing";
  assert.throws(() => f.context.validateDB(invalid), /match an issued invoice/);
  invalid.receipts[0].invoiceId = f.invoiceId;
  invalid.invoices[0].status = "Paid";
  assert.throws(() => f.context.validateDB(invalid), /outstanding balance/);
});
