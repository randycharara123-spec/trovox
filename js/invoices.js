function renderInvoices(container) {
  const invoices = overviewMonthFilter ? DB.invoices.filter((invoice) => invoice.date.startsWith(`${overviewMonthFilter}-`)) : DB.invoices;
  container.innerHTML = `
    <div class="panel invoice-list"><div class="panel-header section-header document-header"><div class="section-header-actions"><button class="btn" id="addInvoiceBtn" data-i18n="Create Invoice">Create Invoice</button><h2 data-i18n="Invoices">Invoices</h2></div>${sectionSearchMarkup("invoiceSearch", "Search invoices")}<span class="badge badge-blue" id="invoiceRecordCount" data-i18n="{{count}} records" data-i18n-param-count="${invoices.length}">${invoices.length} records</span></div>
      <div class="panel-body">
        ${overviewMonthFilter ? `<div class="overview-filter"><span data-i18n="Showing live records for {{month}}" data-i18n-param-month="${overviewMonthFilter}">Showing live records for ${overviewMonthFilter}</span><button type="button" class="btn btn-secondary btn-sm" id="clearInvoiceMonth" data-i18n="Clear month filter">Clear month filter</button></div>` : ""}
        <div class="document-tabs" role="group" aria-label="Invoice status" data-i18n-aria-label="Invoice status">
          ${["All", "Draft", "Sent", "Paid"].map((status) => `<button type="button" class="document-tab ${status === "All" ? "active" : ""}" aria-pressed="${status === "All"}" data-invoice-status="${status}" data-i18n="${status}">${status}</button>`).join("")}
        </div>
        <div class="table-wrap invoice-table-wrap"><table class="invoice-table"><thead><tr><th data-i18n="Number">Number</th><th data-i18n="Customer">Customer</th><th data-i18n="Date">Date</th><th data-i18n="Status">Status</th><th data-i18n="Currency">Currency</th><th class="text-right" data-i18n="Total">Total</th><th></th></tr></thead>
      <tbody id="invoiceRowsList">${invoices.slice().reverse().map((invoice, index) => `
        <tr class="invoice-row" data-invoice-status="${escapeHTML(invoice.status)}" data-invoice-search="${escapeHTML(`${invoice.number} ${invoice.customer}`.toLowerCase())}" data-summary-id="invoice-summary-${index}"><td class="invoice-number"><button type="button" class="invoice-expand" aria-expanded="false" aria-controls="invoice-summary-${index}"><span aria-hidden="true" class="invoice-chevron"></span><strong>${escapeHTML(invoice.number)}</strong></button></td><td class="invoice-customer">${escapeHTML(invoice.customer)}</td><td class="invoice-date">${formatDate(invoice.date)}</td>
        <td class="invoice-status"><span class="badge ${invoice.status === "Paid" ? "badge-green" : "badge-yellow"}" data-i18n="${escapeHTML(invoice.status)}">${escapeHTML(invoice.status)}</span></td>
        <td class="invoice-currency">${escapeHTML(invoice.currency || "USD")}</td>
        <td class="text-right invoice-total">${money(invoice.total, invoice.currency)}</td><td class="invoice-actions"><div class="document-row-actions">
        ${invoice.status === "Draft" ? `<button type="button" class="btn btn-secondary btn-sm" data-edit-invoice="${escapeHTML(invoice.id)}" data-i18n="Edit">Edit</button>` : ""}
        <button type="button" class="btn btn-secondary btn-sm" data-view-invoice="${escapeHTML(invoice.id)}" data-i18n="View">View</button>
        <button type="button" class="btn btn-secondary btn-sm" data-print-invoice="${escapeHTML(invoice.id)}" data-i18n="Print">Print</button></div></td></tr>
        <tr class="invoice-summary-row" id="invoice-summary-${index}" hidden><td colspan="7"><div class="invoice-summary"><strong data-i18n="Items">Items</strong><ul>${(invoice.items || []).map((item) => `<li><span>${escapeHTML(item.name)} &times; ${item.qty}</span><span>${money(item.qty * item.price, invoice.currency)}</span></li>`).join("")}</ul>${invoice.dueDate ? `<p><span data-i18n="Due date">Due date</span>: ${formatDate(invoice.dueDate)}</p>` : ""}<p><span data-i18n="Tax">Tax</span>: ${invoice.taxRate || 0}% &middot; <span data-i18n="Discount">Discount</span>: ${invoice.discountRate || 0}%</p></div></td></tr>`).join("") ||
        `<tr><td colspan="7" class="empty" data-i18n="No invoices yet">No invoices yet</td></tr>`}</tbody></table></div><p id="invoiceNoMatches" class="empty" data-i18n="No matching invoices" hidden>No matching invoices</p></div>
    </div>`;
  document.getElementById("addInvoiceBtn").addEventListener("click", () => {
    editInvoice();
    document.querySelector("#modalBackdrop:not(.hidden) #invoiceForm .document-barcode-input")?.focus();
  });
  container.querySelectorAll("[data-edit-invoice]").forEach((button) => {
    button.addEventListener("click", () => editInvoice(button.dataset.editInvoice));
  });
  container.querySelector("#clearInvoiceMonth")?.addEventListener("click", () => {
    overviewMonthFilter = "";
    renderInvoices(container);
  });
  container.querySelectorAll("[data-print-invoice]").forEach((button) => {
    button.addEventListener("click", () => printDocument("invoice", button.dataset.printInvoice));
  });
  container.querySelectorAll("[data-view-invoice]").forEach((button) => {
    button.addEventListener("click", () => viewInvoice(button.dataset.viewInvoice));
  });
  let selectedStatus = "All";
  const search = container.querySelector("#invoiceSearch");
  function filterInvoices() {
    const query = (search?.value || "").trim().toLowerCase();
    let count = 0;
    container.querySelectorAll("#invoiceRowsList tr[data-invoice-status]").forEach((row) => {
      const visible = (selectedStatus === "All" || row.dataset.invoiceStatus === selectedStatus) &&
        (!query || (row.dataset.invoiceSearch || "").includes(query));
      row.hidden = !visible;
      const summary = row.dataset.summaryId && document.getElementById(row.dataset.summaryId);
      if (summary) summary.hidden = !visible || row.querySelector(".invoice-expand").getAttribute("aria-expanded") !== "true";
      if (visible) count += 1;
    });
    const countBadge = document.getElementById("invoiceRecordCount");
    countBadge.textContent = typeof uiTranslate === "function" ? uiTranslate("{{count}} records", { count }) : `${count} records`;
    countBadge.dataset.i18nParamCount = String(count);
    const noMatches = container.querySelector("#invoiceNoMatches");
    if (noMatches) noMatches.hidden = count !== 0 || !invoices.length;
  }
  search?.addEventListener("input", filterInvoices);
  container.querySelectorAll(".invoice-row").forEach((row) => {
    const button = row.querySelector(".invoice-expand");
    const summary = document.getElementById(row.dataset.summaryId);
    function toggleSummary() {
      const expanded = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(expanded));
      summary.hidden = !expanded;
    }
    button.addEventListener("click", toggleSummary);
    row.addEventListener("click", (event) => {
      if (!event.target.closest("button, a")) toggleSummary();
    });
  });
  container.querySelectorAll("[data-invoice-status].document-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      container.querySelectorAll("[data-invoice-status].document-tab").forEach((item) => {
        item.classList.toggle("active", item === tab);
        item.setAttribute("aria-pressed", String(item === tab));
      });
      selectedStatus = tab.dataset.invoiceStatus;
      filterInvoices();
    });
  });
}

function viewInvoice(id) {
  const invoice = DB.invoices.find((item) => item.id === id);
  if (!invoice) { toast("Invoice not found.", "error"); return; }
  const totals = savedInvoiceTotals(invoice);
  openModal(invoice.number, salesDocumentMarkup("Invoice", invoice, totals, invoice.total),
    `<button class="btn btn-secondary" data-close-modal data-i18n="Close">Close</button>`);
}

function salesDocumentMarkup(type, data, totals, total) {
  const label = (key) => `<span data-i18n="${escapeHTML(key)}">${escapeHTML(typeof uiTranslate === "function" ? uiTranslate(key) : key)}</span>`;
  const value = (text) => escapeHTML(text || "—");
  const linkedInvoice = data.invoiceId ? DB.invoices.find((invoice) => invoice.id === data.invoiceId) : null;
  const currency = data.currency || linkedInvoice?.currency || "USD";
  const amount = (number) => escapeHTML(money(number, currency));
  const date = (text) => text ? escapeHTML(formatDate(text)) : "—";
  const row = (key, text) => `<div><dt>${label(key)}</dt><dd>${text}</dd></div>`;
  const contact = [data.customerEmail || linkedInvoice?.customerEmail, data.customerPhone || linkedInvoice?.customerPhone]
    .filter(Boolean).map(value).join("<br>");
  return `<article class="sales-document">
    <header class="sales-document-header"><h2>${label(type)}</h2></header>
    <div class="sales-document-body">
      <div class="sales-document-meta">
        <div class="sales-document-parties">
          <section><h3>${label("Customer")}</h3><strong>${value(data.customer)}</strong><p>${label("Address")}: ${label("Not specified")}<br>${contact || `${label("Contact")}: ${label("Not specified")}`}</p></section>
          <section><h3>${label("Delivery to")}</h3><p>${label("Not specified")}</p></section>
        </div>
        <dl class="sales-document-details">
          ${row("Document #", value(data.number))}${row("Issue date", date(data.date))}
          ${row("P.O. #", "—")}${row("Due date", date(data.dueDate))}
          ${row("Currency", value(currency))}
          ${data.status ? row("Status", label(data.status)) : ""}
          ${linkedInvoice ? row("Invoice", value(linkedInvoice.number)) : ""}
        </dl>
      </div>
      <section class="sales-document-issuer"><h3>${label("Company details")}</h3><p>${label("Company name")}: ${label("Not specified")}<br>${label("Address")}: ${label("Not specified")}<br>${label("Contact")}: ${label("Not specified")}</p></section>
      ${data.reason ? `<p class="sales-document-reason"><strong>${label("Reason")}:</strong> ${value(data.reason)}</p>` : ""}
      ${data.items?.length ? `<div class="sales-document-table-wrap" tabindex="0" role="region" aria-label="${escapeHTML(typeof uiTranslate === "function" ? uiTranslate("Line items") : "Line items")}" data-i18n-aria-label="Line items"><table class="sales-document-table">
        <thead><tr><th>${label("Description")}</th><th>${label("Unit price")}</th><th>${label("Qty")}</th><th>${label("Amount")}</th></tr></thead>
        <tbody>${data.items.map((item) => `<tr><td>${value(item.name)}</td><td>${amount(item.price)}</td><td>${escapeHTML(item.qty)}</td><td>${amount(item.qty * item.price)}</td></tr>`).join("")}</tbody>
      </table></div>` : `<p class="sales-document-empty">${label("No line item details available")}</p>`}
      <div class="sales-document-bottom"><dl class="sales-document-totals">
        ${row("Subtotal", totals ? amount(totals.itemsTotal) : label("Unavailable"))}
        ${totals && (data.discountRate || totals.discount) ? row("Discount", `${escapeHTML(data.discountRate || 0)}% &minus; ${amount(totals.discount)}`) : ""}
        ${row(data.taxInclusive ? "Tax included" : "Tax", totals ? `${escapeHTML(data.taxRate || 0)}% ${data.taxInclusive ? "" : "&plus; "}${amount(totals.tax)}` : label("Unavailable"))}
        <div class="sales-document-total"><dt>${label("Total")}</dt><dd>${amount(total)}</dd></div>
      </dl></div>
      <div class="sales-document-signature"><span>${label("Authorized signature")}</span></div>
      <footer class="sales-document-footer"><section><h3>${label("Terms & conditions")}</h3><p>${label("Not specified")}</p></section><section><h3>${label("Payment instructions")}</h3><p>${label("Not specified")}</p></section><p class="sales-document-thanks">${label("Thank you for using Trovox!")}</p></footer>
    </div><div class="sales-document-accent" aria-hidden="true"></div>
  </article>`;
}

function savedInvoiceTotals(invoice) {
  if (!invoice.items.length) return null;
  const totals = invoiceTotals(invoice.items, invoice.discountRate || 0, invoice.taxRate || 0, invoice.taxInclusive);
  return Math.round(totals.total * 100) === Math.round(invoice.total * 100) ? totals : null;
}

function invoiceTotals(items, discountRate, taxRate, inclusive = false) {
  return salesDocumentTotals(items, discountRate, taxRate, inclusive);
}

function invoiceStockQuantities(lines) {
  const quantities = new Map();
  lines.forEach(({ product, qty, location }) => {
    const stockLocation = location || product.location || "Store";
    if (!PRODUCT_LOCATIONS.includes(stockLocation)) throw new Error("Choose a valid stock location for each item.");
    if (!quantities.has(product.id)) quantities.set(product.id, new Map());
    const byLocation = quantities.get(product.id);
    byLocation.set(stockLocation, (byLocation.get(stockLocation) || 0) + qty);
  });
  for (const [id, byLocation] of quantities) {
    const product = lines.find((line) => line.product.id === id).product;
    for (const [location, qty] of byLocation) {
      if (!Number.isSafeInteger(qty) || qty > productStockAt(product, location)) {
        throw new Error(`The combined quantity for a product cannot exceed available stock at ${location}.`);
      }
    }
  }
  return quantities;
}

function invoiceCreditError(name, total, receipt = false, currency = "USD") {
  if (currency !== "USD") return "Non-USD credit invoices require a currency-aware credit limit.";
  const customer = DB.customers.find((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!customer || customer.allowCredit !== true) return receipt ? "Enable credit for this customer before saving a credit receipt." : "Enable credit for this customer before saving a sent invoice.";
  if (customer.creditLimit == null) return receipt ? "Set a credit limit for this customer before saving a credit receipt." : "Set a credit limit for this customer before saving a sent invoice.";
  const balance = Math.round(getCustomerLedger(customer.name).remaining * 100);
  const limit = Math.round(customer.creditLimit * 100);
  const amount = Math.round(total * 100);
  if (![balance, limit, amount, balance + amount].every(Number.isSafeInteger)) {
    return "Customer credit balance is outside the supported range.";
  }
  if (balance + amount > limit) return receipt ? "Receipt would exceed the customer's credit limit." : "Invoice would exceed the customer's credit limit.";
  return "";
}

function documentBarcodeMarkup(value = "", disabled = false) {
  return `<div class="document-barcode"><div class="barcode-input">
    <input class="document-barcode-input" value="${escapeHTML(value)}" aria-label="Barcode" data-i18n-aria-label="Barcode" autocomplete="off" ${disabled ? "disabled" : ""}>
    <button type="button" class="btn btn-secondary btn-sm document-scan" aria-label="Scan barcode with camera" data-i18n-aria-label="Scan barcode with camera" title="Scan barcode with camera" data-i18n-title="Scan barcode with camera" ${disabled ? "disabled" : ""}><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M2 4h2v16H2zm3 0h1v16H5zm3 0h3v16H8zm4 0h1v16h-1zm3 0h2v16h-2zm3 0h1v16h-1zm2 0h2v16h-2z"/></svg></button></div>
    <div class="search-scanner document-scanner hidden"><video class="document-video" playsinline muted aria-label="Camera barcode preview" data-i18n-aria-label="Camera barcode preview"></video><p class="document-status muted" role="status" data-i18n-live></p><button type="button" class="btn btn-secondary document-stop" data-i18n="Close scanner">Close scanner</button></div></div>`;
}

function documentItemsHeader() {
  return `<thead><tr><th data-i18n="Line">Line</th><th data-i18n="Barcode">Barcode</th><th data-i18n="Description">Description</th><th data-i18n="Pack">Pack</th><th data-i18n="Quantity">Quantity</th><th data-i18n="Price">Price</th><th data-i18n="Total Win">Total Win</th><th data-i18n="Location">Location</th><th data-i18n="Available">Available</th><th data-i18n="Total">Total</th><th data-i18n="Win Percentage">Win Percentage</th><th><span class="sr-only" data-i18n="Remove line">Remove line</span></th></tr></thead>`;
}

function documentSectionHeading(id, title, number) {
  return `<div class="document-section-heading"><span class="document-section-badge" aria-hidden="true">${number}</span><h3 id="${id}" data-i18n="${title}">${title}</h3></div>`;
}

function documentCustomerField(id, listId) {
  return `<div class="field document-customer"><label for="${id}" data-i18n="Customer">Customer</label><div class="document-customer-control">
    <input id="${id}" name="customer" autocomplete="off" placeholder="Search customer" data-i18n-placeholder="Search customer" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${listId}" required>
    <button type="button" class="document-customer-toggle" aria-label="Select customer" data-i18n-aria-label="Select customer" aria-controls="${listId}">▾</button></div>
    <div id="${listId}" class="document-customer-results receipt-product-results" role="listbox" hidden></div></div>`;
}

function setupDocumentCustomer(form, listId) {
  const input = form.elements.customer;
  const results = document.getElementById(listId);
  const toggle = form.querySelector(".document-customer-toggle");
  let matches = [], active = -1;
  const close = () => {
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const show = (all = false) => {
    if (input.readOnly || input.disabled) { close(); return; }
    const term = all ? "" : input.value.trim().toLowerCase();
    matches = DB.customers.filter((customer) => [customer.name, customer.id].some((value) => value.toLowerCase().includes(term)));
    results.innerHTML = matches.map((customer, index) => `<button type="button" role="option" tabindex="-1" id="${listId}-option-${index}" data-customer-index="${index}" aria-selected="false">${escapeHTML(customer.name)} — ${escapeHTML(customer.id)}</button>`).join("");
    results.hidden = !matches.length;
    input.setAttribute("aria-expanded", String(!results.hidden));
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };
  const choose = (index) => {
    if (!matches[index] || input.readOnly) return;
    input.value = matches[index].name;
    close();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    close();
    input.focus();
  };
  input.addEventListener("input", () => show());
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") { close(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.hidden) show();
      if (!matches.length) return;
      active = active < 0 ? (event.key === "ArrowDown" ? 0 : matches.length - 1)
        : (active + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length;
      results.querySelectorAll('[role="option"]').forEach((option, index) => option.setAttribute("aria-selected", String(index === active)));
      const option = results.querySelector(`#${listId}-option-${active}`);
      input.setAttribute("aria-activedescendant", option.id);
      option.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !results.hidden && active >= 0) {
      event.preventDefault();
      choose(active);
    }
  });
  input.addEventListener("blur", close);
  results.addEventListener("pointerdown", (event) => event.preventDefault());
  results.addEventListener("click", (event) => {
    const option = event.target.closest("[data-customer-index]");
    if (option) choose(Number(option.dataset.customerIndex));
  });
  toggle.addEventListener("click", () => {
    if (input.readOnly || input.disabled) return;
    if (results.hidden) { input.focus(); show(true); } else close();
  });
}

function documentCellLabel(label) {
  return `<span class="document-cell-label" data-i18n="${label}">${label}</span>`;
}

function activateDocumentRow(rows, row) {
  rows.querySelectorAll("tr").forEach((item) => item.classList.toggle("document-active-row", item === row));
  return row;
}

function setupDocumentProductSearch(row, addProduct) {
  const search = row.querySelector(".document-barcode-input");
  let barcodeTimer;
  const addBarcode = (value) => {
    clearTimeout(barcodeTimer);
    const found = DB.products.filter((product) => product.barcode && product.barcode.trim() === value.trim());
    if (found.length !== 1) {
      const message = found.length ? "Multiple products match this barcode." : "No product matches this barcode.";
      search.setCustomValidity(uiTranslate(message));
      toast(message, "error");
      return;
    }
    search.setCustomValidity("");
    addProduct(found[0]);
  };
  search.addEventListener("input", (event) => {
    clearTimeout(barcodeTimer);
    const value = search.value.trim();
    const barcodes = DB.products.filter((product) => product.barcode && product.barcode.trim() === value);
    search.setCustomValidity(value ? uiTranslate(barcodes.length > 1 ? "Multiple products match this barcode." : "No product matches this barcode.") : "");
    if (event?.isComposing) return;
    const hasLongerBarcode = DB.products.some((product) => product.barcode &&
      product.barcode.trim().length > value.length && product.barcode.trim().startsWith(value));
    if (value && barcodes.length === 1 && !hasLongerBarcode) {
      barcodeTimer = setTimeout(() => {
        if (!search.disabled && search.value.trim() === value) addBarcode(value);
      }, 200);
    }
  });
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    clearTimeout(barcodeTimer);
    if (search.value.trim()) addBarcode(search.value);
  });
  setupProductBarcodeScanner(row, true, addBarcode, { panel: ".document-scanner", video: ".document-video", status: ".document-status", barcode: ".document-barcode-input", stop: ".document-stop", start: ".document-scan" });
  return (enabled) => {
    if (!enabled) {
      clearTimeout(barcodeTimer);
      search.setCustomValidity("");
      row.querySelector(".document-stop").click();
    }
    search.disabled = !enabled;
    row.querySelector(".document-scan").disabled = !enabled;
  };
}

function editInvoice(id = "") {
  const draft = id ? DB.invoices.find((invoice) => invoice.id === id && invoice.status === "Draft") : null;
  if (id && !draft) { toast("Draft invoice not found.", "error"); return; }
  if (!DB.products.length) {
    toast("Add a product before creating an invoice.", "error");
    return;
  }
  if (draft && draft.items.some((item) => !DB.products.some((product) => product.id === item.productId))) {
    toast("A product in this draft no longer exists.", "error");
    return;
  }
  const inclusive = draft ? draft.taxInclusive === true : true;
  openModal("New invoice", `
    <form id="invoiceForm" class="document-form" data-explicit-save>
      <section id="invoiceDetailsTab" class="invoice-section invoice-details" aria-labelledby="invoiceHeaderTitle">
        ${documentSectionHeading("invoiceHeaderTitle", "Invoice details", "01")}
        <div class="form-grid form-grid-3">
          ${documentCustomerField("invoiceCustomer", "customerNames")}
          <div class="field document-wide"><label for="invoiceCustomerEmail" data-i18n="Customer email">Customer email</label><input id="invoiceCustomerEmail" name="customerEmail" type="email"></div>
          <div class="field"><label for="invoiceCustomerPhone" data-i18n="Customer phone">Customer phone</label><input id="invoiceCustomerPhone" name="customerPhone" type="tel"></div>
          <div class="field"><label for="invoiceNumber" data-i18n="Invoice number">Invoice number</label><input id="invoiceNumber" name="number" value="${nextDocumentNumber("INV", DB.invoices)}" required></div>
          <div class="field"><label for="invoiceCurrency" data-i18n="Currency">Currency</label><select id="invoiceCurrency" name="currency">${SUPPORTED_CURRENCIES.map((currency) => `<option value="${currency}" ${currency === "USD" ? "selected" : ""}>${currency}</option>`).join("")}</select></div>
          <div class="field document-date"><label for="invoiceDate" data-i18n="Date">Date</label><input id="invoiceDate" name="date" type="date" value="${now()}" required></div>
          <div class="field"><label for="invoiceDueDate" data-i18n="Due date">Due date</label><input id="invoiceDueDate" name="dueDate" type="date"></div>
          <div class="field"><label for="invoiceStatus" data-i18n="Status">Status</label><select id="invoiceStatus" name="status"><option value="Draft" data-i18n="Draft">Draft</option><option value="Sent" data-i18n="Sent">Sent</option><option value="Paid" data-i18n="Paid">Paid</option></select></div>
          <div class="field"><label for="invoicePriceType" data-i18n="Price type">Price type</label><select id="invoicePriceType" name="priceType"><option value="Standard" data-i18n="Standard">Standard</option></select></div>
        </div>
        <p id="invoiceCreditStatus" class="muted" role="status" data-i18n-live></p>
      </section>
      <section id="invoiceItemsTab" class="invoice-section" aria-labelledby="invoiceItemsTitle">
        ${documentSectionHeading("invoiceItemsTitle", "Items", "02")}
        <div class="table-wrap"><table class="invoice-items">${documentItemsHeader()}
          <tbody id="invoiceRows" data-enter-add="addInvoiceLine"></tbody></table></div>
        <button type="button" class="btn btn-secondary btn-sm" id="addInvoiceLine" data-i18n="Add item">Add item</button>
        <p class="muted" data-i18n="Choose a stock location for each invoice line.">Choose a stock location for each invoice line.</p>
        <p class="muted" data-i18n="Draft invoices do not affect stock. Sent and paid invoices deduct stock when saved.">Draft invoices do not affect stock. Sent and paid invoices deduct stock when saved.</p>
      </section>
      <section id="invoiceSummaryTab" class="invoice-section" aria-labelledby="invoiceSummaryTitle">
        ${documentSectionHeading("invoiceSummaryTitle", "Summary", "03")}
        <div class="document-summary">
            <div class="field"><label data-i18n="Items Total">Items Total</label><strong id="invoiceItemsTotal"></strong></div>
            <div class="field"><label for="invoiceDiscount" data-i18n="Discount (%)">Discount (%)</label><input id="invoiceDiscount" name="discountRate" type="number" min="0" max="100" step=".01" value="0" required><span id="invoiceDiscountAmount"></span></div>
            <div class="field"><label for="invoiceTax" data-i18n="${inclusive ? "Tax included (%)" : "Tax (%)"}">${inclusive ? "Tax included (%)" : "Tax (%)"}</label><input id="invoiceTax" name="taxRate" type="number" min="0" max="100" step=".01" value="${taxRate("sales")}" required><span id="invoiceTaxAmount"></span></div>
            <div class="field"><label data-i18n="Invoice total">Invoice total</label><strong id="invoiceTotal"></strong></div>
        </div>
        <p class="muted" data-i18n="Discount is applied first; tax is calculated on the discounted total.">Discount is applied first; tax is calculated on the discounted total.</p>
      </section>
    </form>`,
    `<button class="btn" id="saveInvoiceBtn" data-i18n="Save invoice">Save invoice</button><button type="button" class="btn btn-secondary btn-icon" id="printInvoiceBtn" aria-label="Print" data-i18n-aria-label="Print" title="Print" data-i18n-title="Print"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><path d="M6 14h12v7H6zM18 12h.01"></path></svg></button><button class="btn btn-secondary" data-close-modal data-i18n="Cancel">Cancel</button>`);

  const form = document.getElementById("invoiceForm");
  const rows = document.getElementById("invoiceRows");
  setupDocumentCustomer(form, "customerNames");
  let activeRow;
  const selectRowProduct = (row, product) => {
    row.querySelector(".invoice-product").value = product.id;
    row.querySelector(".document-barcode-input").value = product.barcode || "";
    row.querySelector(".document-barcode-input").setCustomValidity("");
    row.querySelector(".invoice-pack").textContent = product.packSize || "—";
    row.querySelector(".invoice-price").value = product.price;
    row.querySelector(".invoice-location").value = PRODUCT_LOCATIONS.includes(product.location) && productStockAt(product, product.location) > 0
      ? product.location : PRODUCT_LOCATIONS.find((place) => productStockAt(product, place) > 0) || product.location || "Store";
  };
  const updateCreditStatus = (total) => {
    const name = form.elements.customer.value.trim();
    const status = document.getElementById("invoiceCreditStatus");
    if (!name) { status.textContent = ""; return; }
    const customer = DB.customers.find((item) => item.name.trim().toLowerCase() === name.toLowerCase());
    if (!customer || customer.allowCredit !== true || customer.creditLimit == null) {
      status.textContent = invoiceCreditError(name, total);
      return;
    }
    const currency = form.elements.currency?.value || "USD";
    const error = form.elements.status.value === "Sent" ? invoiceCreditError(name, total, false, currency) : "";
    status.textContent = error || `${uiTranslate("Credit Limit")}: ${money(customer.creditLimit, "USD")}. ${uiTranslate("Remaining balance")}: ${money(getCustomerLedger(customer.name, "USD").remaining, "USD")}.`;
  };
  const items = () => Array.from(rows.querySelectorAll("tr")).map((row) => {
    const product = DB.products.find((item) => item.id === row.querySelector(".invoice-product").value);
    return { product, qty: Number(row.querySelector(".invoice-qty").value), price: Number(row.querySelector(".invoice-price").value),
      location: row.querySelector(".invoice-location").value };
  });
  const update = () => {
    const currency = form.elements.currency?.value || "USD";
    const lines = items();
    const tax = Number(form.elements.taxRate.value);
    const validTax = Number.isFinite(tax) && tax >= 0 && tax <= 100 ? tax : 0;
    rows.querySelectorAll("tr").forEach((row, index) => {
      const { product, qty, price, location } = lines[index];
      row.querySelector(".invoice-line-number").textContent = index + 1;
      const valid = product && Number.isSafeInteger(qty) && qty > 0 && Number.isFinite(price) && price >= 0;
      const validCost = valid && product.costCurrency === currency;
      const total = valid ? Math.round(price * 100) * qty / 100 : 0;
      const net = valid && inclusive ? total - invoiceTotals([{ price, qty }], 0, validTax, true).tax : total;
      const win = validCost ? Math.round((net - product.cost * qty) * 100) / 100 : 0;
      row.querySelector(".invoice-stock").textContent = product ? productStockAt(product, location) : "—";
      row.querySelector(".invoice-line-total").textContent = valid ? money(total, currency) : "—";
      row.querySelector(".invoice-win").textContent = validCost ? money(win, currency) : "—";
      row.querySelector(".invoice-win-percent").textContent = validCost && net ? `${(win / net * 100).toFixed(2)}%` : "—";
      row.querySelector(".invoice-remove").disabled = lines.length === 1;
    });
    const validLines = lines.filter(({ product, qty, price }) => product && Number.isSafeInteger(qty) && qty > 0 && Number.isFinite(price) && price >= 0);
    const discount = Number(form.elements.discountRate.value);
    const totals = invoiceTotals(validLines, Number.isFinite(discount) && discount >= 0 && discount <= 100 ? discount : 0,
      validTax, inclusive);
    document.getElementById("invoiceItemsTotal").textContent = money(totals.itemsTotal, currency);
    document.getElementById("invoiceDiscountAmount").textContent = `− ${money(totals.discount, currency)}`;
    document.getElementById("invoiceTaxAmount").textContent = `${inclusive ? "" : "+ "}${money(totals.tax, currency)}`;
    document.getElementById("invoiceTotal").textContent = money(totals.total, currency);
    updateCreditStatus(totals.total);
  };
  const addLine = (selectedProduct = DB.products[0]) => {
    const row = document.createElement("tr");
    const firstProduct = selectedProduct;
    const defaultLocation = PRODUCT_LOCATIONS.includes(firstProduct.location) &&
      productStockAt(firstProduct, firstProduct.location) > 0
      ? firstProduct.location
      : PRODUCT_LOCATIONS.find((location) => productStockAt(firstProduct, location) > 0) || firstProduct.location || "Store";
    row.innerHTML = `<td>${documentCellLabel("Line")}<span class="invoice-line-number"></span></td><td>${documentCellLabel("Barcode")}${documentBarcodeMarkup(firstProduct.barcode || "")}</td>
      <td>${documentCellLabel("Description")}<select class="invoice-product" aria-label="Product" data-i18n-aria-label="Product" required>${DB.products.map((product) => `<option value="${escapeHTML(product.id)}" ${product.id === firstProduct.id ? "selected" : ""}>${escapeHTML(product.name)}</option>`).join("")}</select></td>
      <td>${documentCellLabel("Pack")}<span class="invoice-pack">${escapeHTML(firstProduct.packSize || "—")}</span></td><td>${documentCellLabel("Quantity")}<input class="invoice-qty" aria-label="Quantity" data-i18n-aria-label="Quantity" type="number" min="1" step="1" value="1" required></td>
      <td>${documentCellLabel("Price")}<input class="invoice-price" aria-label="Price" data-i18n-aria-label="Price" type="number" min="0" step=".01" value="${firstProduct.price}" required></td>
      <td>${documentCellLabel("Total Win")}<span class="invoice-win"></span></td><td>${documentCellLabel("Location")}<select class="invoice-location" aria-label="Stock location" data-i18n-aria-label="Stock location">${PRODUCT_LOCATIONS.map((location) => `<option value="${location}" data-i18n="${location}" ${location === defaultLocation ? "selected" : ""}>${location}</option>`).join("")}</select></td><td>${documentCellLabel("Available")}<span class="invoice-stock"></span></td>
      <td>${documentCellLabel("Total")}<span class="invoice-line-total"></span></td><td>${documentCellLabel("Win Percentage")}<span class="invoice-win-percent"></span></td>
      <td><button type="button" class="btn btn-secondary btn-sm invoice-remove" aria-label="Remove item" data-i18n-aria-label="Remove item" data-i18n="Remove">Remove</button></td>`;
    rows.appendChild(row);
    setupDocumentProductSearch(row, (product) => { selectRowProduct(row, product); update(); });
    activeRow = activateDocumentRow(rows, row);
    update();
  };
  rows.addEventListener("focusin", (event) => {
    const row = event.target.closest("tr");
    if (row) activeRow = activateDocumentRow(rows, row);
  });
  rows.addEventListener("change", (event) => {
    if (event.target.matches(".invoice-product")) {
      const product = DB.products.find((item) => item.id === event.target.value);
      if (product) {
        const row = event.target.closest("tr");
        selectRowProduct(row, product);
      }
    }
    update();
  });
  rows.addEventListener("input", update);
  rows.addEventListener("click", (event) => {
    if (event.target.closest(".invoice-remove") && rows.children.length > 1) {
      const row = event.target.closest("tr");
      if (row === activeRow) activeRow = activateDocumentRow(rows, row.nextElementSibling || row.previousElementSibling);
      row.remove();
      update();
    }
  });
  document.getElementById("addInvoiceLine").addEventListener("click", () => addLine());
  form.elements.discountRate.addEventListener("input", update);
  form.elements.taxRate.addEventListener("input", update);
  form.elements.status.addEventListener("change", update);
  form.elements.currency?.addEventListener("change", update);
  form.elements.customer.addEventListener("input", update);
  form.elements.customer.addEventListener("change", () => {
    const customer = DB.customers.find((item) => item.name.trim().toLowerCase() === form.elements.customer.value.trim().toLowerCase());
    if (customer) {
      form.elements.customerEmail.value = customer.email;
      form.elements.customerPhone.value = customer.phone;
    } else {
      form.elements.customerEmail.value = "";
      form.elements.customerPhone.value = "";
    }
    update();
  });
  if (draft) {
    ["customer", "customerEmail", "customerPhone", "number", "currency", "priceType", "date", "dueDate", "status", "discountRate", "taxRate"].forEach((key) => {
      if (form.elements[key] && draft[key] != null) form.elements[key].value = draft[key];
    });
    draft.items.forEach((item) => {
      addLine(DB.products.find((product) => product.id === item.productId));
      const row = rows.lastElementChild;
      row.querySelector(".invoice-qty").value = item.qty;
      row.querySelector(".invoice-price").value = item.price;
      row.querySelector(".invoice-location").value = item.location || "Store";
    });
    if (!draft.items.length) addLine();
    update();
  } else addLine();
  const prepareInvoice = () => {
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    const number = data.number.trim();
    const customer = data.customer.trim();
    if (!number || !customer) {
      toast("Invoice number and customer are required.", "error");
      return;
    }
    if (data.dueDate && data.dueDate < data.date) {
      toast("Due date cannot be before the invoice date.", "error");
      return;
    }
    if (DB.invoices.some((invoice) => invoice.id !== id && invoice.number.trim().toLowerCase() === number.toLowerCase())) {
      toast("That invoice number is already in use.", "error");
      return;
    }
    const lines = items();
    if (lines.some(({ product, qty, price }) => !product || !Number.isSafeInteger(qty) || qty < 1 || !Number.isFinite(price) || price < 0)) {
      toast("Choose valid products, prices, and whole-number quantities.", "error");
      return;
    }
    const totals = invoiceTotals(lines, Number(data.discountRate), Number(data.taxRate), inclusive);
    if (!Number.isSafeInteger(Math.round(totals.itemsTotal * 100)) || !Number.isSafeInteger(Math.round(totals.total * 100))) {
      toast("Invoice total is outside the supported range.", "error");
      return;
    }
    if (data.status === "Sent") {
      const error = invoiceCreditError(customer, totals.total, false, data.currency || "USD");
      if (error) { toast(error, "error"); return; }
    }
    let quantities;
    if (data.status !== "Draft") {
      try {
        quantities = invoiceStockQuantities(lines);
      } catch (error) {
        toast(error.message, "error");
        return;
      }
    }
    const invoice = {
      id: draft?.id || uid("INV"), number, customer, customerEmail: data.customerEmail.trim(), customerPhone: data.customerPhone.trim(),
      currency: data.currency || "USD", priceType: data.priceType, date: data.date, dueDate: data.dueDate, status: data.status,
      discountRate: Number(data.discountRate), taxRate: Number(data.taxRate), taxAmount: totals.tax, taxInclusive: inclusive,
      items: lines.map(({ product, qty, price, location }) => ({ productId: product.id, name: product.name, qty, price, cost: product.cost, ...(product.costCurrency ? { costCurrency: product.costCurrency } : {}), location })),
      total: totals.total
    };
    return { data, customer, invoice, totals, quantities };
  };
  document.getElementById("printInvoiceBtn").addEventListener("click", () => {
    const prepared = prepareInvoice();
    if (!prepared) return;
    try {
      printSalesDocument("Invoice", prepared.invoice, prepared.totals, prepared.invoice.total);
    } catch (error) {
      console.error("Could not print invoice.", error);
      toast("Could not print invoice.", "error");
    }
  });
  document.getElementById("saveInvoiceBtn").addEventListener("click", () => {
    const prepared = prepareInvoice();
    if (!prepared) return;
    const { data, customer, invoice, quantities } = prepared;
    const previous = JSON.parse(JSON.stringify(DB));
    try {
      if (data.status !== "Draft") quantities.forEach((byLocation, id) =>
        byLocation.forEach((qty, location) => recordStockMovement(DB.products.find((product) => product.id === id), "Invoice", qty, data.date, location)));
      if (!DB.customers.some((item) => item.name.trim().toLowerCase() === customer.toLowerCase())) {
        DB.customers.push({ id: uid("C"), name: customer, email: data.customerEmail.trim(), phone: data.customerPhone.trim() });
      }
      if (draft) {
        const index = DB.invoices.findIndex((entry) => entry.id === draft.id && entry.status === "Draft");
        if (index < 0) throw new Error("Draft invoice is no longer available.");
        DB.invoices[index] = invoice;
      } else DB.invoices.push(invoice);
      saveDB();
    } catch (error) {
      DB = previous;
      toast(`Invoice could not be saved: ${error.message}`, "error");
      return;
    }
    closeModal();
    navigate("invoices");
    toast("Invoice saved", "success");
  });
}
