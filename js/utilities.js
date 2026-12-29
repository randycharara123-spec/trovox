const PURCHASE_TYPES = ["Purchase", "Purchase Credit", "Return Purchase"];

// Older product purchases without line items don't say which stock they changed, so they can't be reversed.
function canChangePurchaseStatus(transaction) {
  return Boolean(transaction.items || !transaction.productId);
}

function setPurchaseStatus(id, status) {
  if (!PURCHASE_STATUSES.includes(status)) throw new Error("Choose a valid purchase status.");
  const previous = DB;
  DB = JSON.parse(JSON.stringify(DB));
  try {
    const purchase = DB.transactions.find((item) => item.id === id && PURCHASE_TYPES.includes(item.type));
    if (!purchase) throw new Error("Purchase not found.");
    if ((purchase.status || "Completed") === status) throw new Error("The purchase already has this status.");
    if (!canChangePurchaseStatus(purchase)) throw new Error("This older purchase cannot change status.");
    const quantities = new Map();
    for (const item of purchase.items || []) {
      const location = item.location || purchase.location || "Store";
      const key = JSON.stringify([item.productId, location]);
      const entry = quantities.get(key) || { productId: item.productId, name: item.name, location, pieces: 0 };
      entry.pieces += item.quantity * item.packSize;
      quantities.set(key, entry);
    }
    for (const { productId, name, location, pieces } of quantities.values()) {
      const product = DB.products.find((item) => item.id === productId);
      if (!product) throw new Error(`Product "${name}" no longer exists.`);
      if (status === "Cancelled" && pieces > productStockAt(product, location)) {
        throw new Error(`Not enough "${name}" stock left at ${location} to cancel this purchase.`);
      }
      recordStockMovement(product, status === "Cancelled" ? "Stock out" : "Purchase", pieces, now(), location);
    }
    purchase.status = status;
    saveDB();
  } catch (error) {
    DB = previous;
    throw error;
  }
}

function renderPurchaseList(container, addPurchase, view = { status: "All", query: "", expanded: new Set() }) {
  const purchases = (DB.transactions || []).filter((item) => PURCHASE_TYPES.includes(item.type))
    .sort((a, b) => b.date.localeCompare(a.date));
  const rows = purchases.map((purchase, index) => {
    const status = purchase.status || "Completed";
    const title = purchase.invoiceNumber || DB.products.find((product) => product.id === purchase.productId)?.name ||
      purchase.note || purchase.type;
    const items = purchase.items || [];
    const search = [title, purchase.vendor, purchase.note, purchase.type, ...items.map((item) => item.name)]
      .filter(Boolean).join(" ").toLowerCase();
    const id = escapeHTML(purchase.id);
    const expanded = view.expanded.has(purchase.id);
    const action = !canChangePurchaseStatus(purchase) ? "" : status === "Completed"
      ? `<button type="button" class="btn btn-danger btn-sm" data-purchase-id="${id}" data-purchase-status="Cancelled" data-i18n="Cancel purchase">Cancel purchase</button>`
      : `<button type="button" class="btn btn-secondary btn-sm" data-purchase-id="${id}" data-purchase-status="Completed" data-i18n="Restore purchase">Restore purchase</button>`;
    return `<tr class="invoice-row" data-record-id="${id}" data-status="${status}" data-search="${escapeHTML(search)}" data-summary-id="purchase-summary-${index}">
      <td class="invoice-number"><button type="button" class="invoice-expand" aria-expanded="${expanded}" aria-controls="purchase-summary-${index}"><span aria-hidden="true" class="invoice-chevron"></span><strong>${escapeHTML(title)}</strong></button></td>
      <td class="invoice-customer">${escapeHTML(purchase.vendor || "—")}</td><td class="invoice-date">${formatDate(purchase.date)}</td>
      <td class="invoice-status"><span class="badge ${status === "Completed" ? "badge-green" : "badge-red"}" data-i18n="${status}">${status}</span></td>
      <td class="invoice-currency" data-i18n="${purchase.type}">${purchase.type}</td>
      <td class="text-right invoice-total">${money(purchase.amount)}</td>
      <td class="invoice-actions"><div class="document-row-actions">${action}</div></td></tr>
      <tr class="invoice-summary-row" id="purchase-summary-${index}" ${expanded ? "" : "hidden"}><td colspan="7"><div class="invoice-summary">
      ${items.length ? `<strong data-i18n="Items">Items</strong><ul>${items.map((item) => `<li><span>${escapeHTML(item.name)} &times; ${item.quantity} (${item.quantity * item.packSize} pcs, ${escapeHTML(item.location || purchase.location || "Store")})</span><span>${money(item.quantity * item.unitPrice)}</span></li>`).join("")}</ul>`
        : `<p>${escapeHTML(purchase.note || title)}${purchase.quantity ? ` (${purchase.quantity} pcs)` : ""}</p>`}
      </div></td></tr>`;
  }).join("");
  container.innerHTML = `
    <div class="panel invoice-list"><div class="panel-header section-header document-header"><div class="section-header-actions"><button class="btn" id="addPurchaseBtn" data-i18n="Register Purchase">Register Purchase</button><h2 data-i18n="Purchases">Purchases</h2></div>${sectionSearchMarkup("purchaseSearch", "Search purchases", escapeHTML(view.query))}<span class="badge badge-blue" id="purchaseRecordCount" data-i18n="{{count}} records" data-i18n-param-count="${purchases.length}">${purchases.length} records</span></div>
      <div class="panel-body">
        <div class="document-tabs" role="group" aria-label="Purchase status" data-i18n-aria-label="Purchase status">
          ${["All", ...PURCHASE_STATUSES].map((status) => `<button type="button" class="document-tab ${status === view.status ? "active" : ""}" aria-pressed="${status === view.status}" data-purchase-filter="${status}" data-i18n="${status}">${status}</button>`).join("")}
        </div>
        <div class="table-wrap invoice-table-wrap"><table class="invoice-table"><thead><tr><th data-i18n="Number">Number</th><th data-i18n="Supplier">Supplier</th><th data-i18n="Date">Date</th><th data-i18n="Status">Status</th><th data-i18n="Type">Type</th><th class="text-right" data-i18n="Total">Total</th><th></th></tr></thead>
          <tbody id="purchaseRowsList">${rows || `<tr><td colspan="7" class="empty" data-i18n="No purchases yet">No purchases yet</td></tr>`}</tbody></table></div>
        <p id="purchaseNoMatches" class="empty" data-i18n="No matching purchases" hidden>No matching purchases</p></div>
    </div>`;
  const search = container.querySelector?.("#purchaseSearch");
  function filterPurchases() {
    const query = view.query.trim().toLowerCase();
    let count = 0;
    container.querySelectorAll("#purchaseRowsList .invoice-row").forEach((row) => {
      const visible = (view.status === "All" || row.dataset.status === view.status) &&
        row.dataset.search.includes(query);
      row.hidden = !visible;
      document.getElementById(row.dataset.summaryId).hidden = !visible || !view.expanded.has(row.dataset.recordId);
      if (visible) count += 1;
    });
    const badge = document.getElementById("purchaseRecordCount");
    badge.textContent = typeof uiTranslate === "function" ? uiTranslate("{{count}} records", { count }) : `${count} records`;
    badge.dataset.i18nParamCount = String(count);
    const noMatches = container.querySelector("#purchaseNoMatches");
    if (noMatches) noMatches.hidden = count !== 0 || !purchases.length;
  }
  document.getElementById("addPurchaseBtn").addEventListener("click", addPurchase);
  search?.addEventListener("input", () => {
    view.query = search.value;
    filterPurchases();
  });
  const tabs = container.querySelectorAll?.("[data-purchase-filter]") || [];
  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      view.status = tab.dataset.purchaseFilter;
      tabs.forEach((item) => {
        item.classList.toggle("active", item === tab);
        item.setAttribute("aria-pressed", String(item === tab));
      });
      filterPurchases();
    });
  });
  container.querySelectorAll?.("#purchaseRowsList .invoice-row").forEach((row) => {
    const button = row.querySelector(".invoice-expand");
    function toggleSummary() {
      const expanded = !view.expanded.has(row.dataset.recordId);
      view.expanded[expanded ? "add" : "delete"](row.dataset.recordId);
      button.setAttribute("aria-expanded", String(expanded));
      document.getElementById(row.dataset.summaryId).hidden = !expanded;
    }
    button.addEventListener("click", toggleSummary);
    row.addEventListener("click", (event) => {
      if (!event.target.closest("button, a")) toggleSummary();
    });
  });
  container.querySelectorAll?.("[data-purchase-status]").forEach((button) => {
    button.addEventListener("click", () => {
      const status = button.dataset.purchaseStatus;
      const hasStock = purchases.find((item) => item.id === button.dataset.purchaseId)?.items;
      const message = status === "Cancelled"
        ? (hasStock ? "Cancel this purchase? Its received stock will be removed." : "Cancel this purchase record?")
        : (hasStock ? "Restore this purchase? Its stock will be added again." : "Restore this purchase record?");
      if (!confirm(uiTranslate(message))) return;
      try { setPurchaseStatus(button.dataset.purchaseId, status); }
      catch (error) { toast(error.message, "error"); return; }
      renderPurchaseList(container, addPurchase, view);
      toast(status === "Cancelled" ? "Purchase cancelled" : "Purchase restored", "success");
    });
  });
  if (view.status !== "All" || view.query) filterPurchases();
}

function renderUtilities(container, page = "expenses") {
  const addExpense = (values = {}) => {
    openModal("Add expense",`<form id="expenseForm" class="form-grid" data-explicit-save>
      <div class="field"><label data-i18n="Description">Description</label><input name="description" value="${escapeHTML(values.description || "")}" required></div><div class="field"><label data-i18n="Date">Date</label><input name="date" type="date" value="${escapeHTML(values.date || now())}" required></div>
      <div class="field"><label data-i18n="Category">Category</label><select name="category">${["Operations", "Utilities", "Payroll", "Marketing", "Other"].map((category) => `<option value="${category}" data-i18n="${category}" ${values.category === category ? "selected" : ""}>${category}</option>`).join("")}</select></div>
      <div class="field"><label data-i18n="Amount">Amount</label><input name="amount" type="number" min=".01" step=".01" value="${values.amount == null ? "" : escapeHTML(values.amount)}" required></div>
      <div class="field"><label data-i18n="Paid from">Paid from</label><select name="paymentMethod">${[["Cash", "Cash drawer"], ["Bank", "Bank / other"]].map(([value, label]) => `<option value="${value}" data-i18n="${label}">${label}</option>`).join("")}</select></div>
    </form>`,`<button class="btn" id="saveExpenseBtn" data-i18n="Save">Save</button><button class="btn btn-secondary" data-close-modal data-i18n="Cancel">Cancel</button>`);
    document.getElementById("saveExpenseBtn").addEventListener("click",()=>{
      const form=document.getElementById("expenseForm");if(!form.reportValidity())return;
      const data=Object.fromEntries(new FormData(form));data.description=data.description.trim();data.amount=Number(data.amount);
      if(!data.description){toast("Description is required.","error");return;}
      DB.expenses.push({id:uid("EX"),...data});saveDB();closeModal();navigate("Expenses");toast("Expense saved","success");
    });
  };
  const addPurchase = () => {
    if (!DB.products.length) {
      toast("Add a product before recording a purchase.", "error");
      return;
    }
    const initialDate = now();
    const suppliers = [...new Map([...DB.customers.filter((account) => account.customerType === "Supplier").map((account) => account.name),
      ...DB.products.map((product) => product.supplier || "")].map((name) => name.trim())
      .filter(Boolean).map((name) => [name.toLowerCase(), name])).values()].sort((a, b) => a.localeCompare(b));
    openModal("Record purchase", `<form id="purchaseForm" class="record-purchase-form" data-explicit-save>
      <input id="purchaseInvoiceImage" type="file" accept="image/*" capture="environment" class="hidden">
      <p id="purchaseScanStatus" class="muted" role="status" aria-live="polite" data-i18n-live></p>
      <div class="purchase-reference-row">
        <div class="field"><label for="purchaseInvoiceNumber" data-i18n="Invoice number">Invoice number</label>
          <div class="document-scan-input"><input id="purchaseInvoiceNumber" name="invoiceNumber" placeholder="e.g. INV-2026-041" data-i18n-placeholder="Invoice number example" required>
          <button type="button" class="document-scan-button" id="scanPurchaseInvoiceBtn" aria-label="Scan invoice" data-i18n-aria-label="Scan invoice" title="Invoice OCR runs in your browser. The image stays on this device; the OCR engine and English model are downloaded on first use." data-i18n-title="Invoice OCR runs in your browser. The image stays on this device; the OCR engine and English model are downloaded on first use."><svg aria-hidden="true" focusable="false"><use href="resource-icons.svg?v=document-scan-1#scan"></use></svg></button></div></div>
        <div class="field"><label for="purchaseVendor" data-i18n="Supplier">Supplier</label>
          <input type="hidden" id="purchaseSupplierId" name="supplierId">
          <div class="purchase-control"><input id="purchaseVendor" name="vendor" list="purchaseVendors" placeholder="Supplier..." maxlength="200" autocomplete="off" required><datalist id="purchaseVendors">${suppliers.map((name) => `<option value="${escapeHTML(name)}"></option>`).join("")}</datalist><span class="purchase-control-chevron" aria-hidden="true">⌄</span></div></div>
        <div class="field"><label for="purchaseLocation" data-i18n="Receiving location">Receiving location</label>
          <div class="purchase-control purchase-location-control"><span class="purchase-store-icon" aria-hidden="true">▦</span><select id="purchaseLocation" name="location"><option value="Store" data-i18n="Store" selected>Store</option><option value="Warehouse" data-i18n="Warehouse">Warehouse</option></select><span class="purchase-control-chevron" aria-hidden="true">⌄</span></div></div>
      </div>
      <section class="purchase-items-card" aria-labelledby="purchaseItemsHeading">
        <h3 id="purchaseItemsHeading" data-i18n="Items">Items</h3>
        <div class="table-wrap purchase-items"><table><thead><tr>
        <th data-i18n="Barcode">Barcode</th><th data-i18n="Product">Product</th><th data-i18n="Quantity (packs)">Quantity (packs)</th>
        <th data-i18n="Pack size (units)">Pack size (units)</th><th data-i18n="Unit price per pack">Unit price per pack</th>
        <th data-i18n="Total">Total</th><th></th>
      </tr></thead><tbody id="purchaseItems">${purchaseLineHTML()}</tbody></table></div>
      <input type="hidden" id="productBarcode"><button type="button" id="scanProductBarcode" hidden></button>
      <div class="search-scanner hidden" id="barcodeScanner"><video id="barcodeVideo" playsinline muted aria-label="Camera barcode preview" data-i18n-aria-label="Camera barcode preview"></video><p id="barcodeStatus" class="muted" role="status" data-i18n-live></p><button type="button" class="btn btn-secondary" id="stopBarcodeScanner" data-i18n="Close scanner">Close scanner</button></div>
      <button type="button" class="purchase-add-item" id="addPurchaseItem" aria-label="Add item" data-i18n-aria-label="Add item"><span aria-hidden="true">+</span><span data-i18n="Add item">Add item</span></button>
      </section>
      <div class="purchase-footer-summary">
        <div class="field purchase-date"><label for="purchaseDate" data-i18n="Purchase date">Purchase date</label>
          <div class="purchase-control purchase-date-control"><span aria-hidden="true">▣</span><input id="purchaseDate" name="date" type="date" value="${initialDate}" required></div></div>
        <div class="field purchase-tax"><label for="purchaseTax" data-i18n="Tax (%)">Tax (%)</label>
          <input id="purchaseTax" name="taxRate" type="number" min="0" max="100" step=".01" value="${taxRate("purchase")}" required></div>
        <div class="purchase-grand-total"><span data-i18n="Total">Total</span><output id="purchaseTotal" aria-live="polite">$0.00</output></div>
      </div>
    </form>`, `<button class="btn" id="savePurchaseBtn" data-i18n="Save">Save</button><button class="btn btn-secondary" data-close-modal data-i18n="Cancel">Cancel</button>`);
    const form = document.getElementById("purchaseForm");
    const invoiceNumber = document.getElementById("purchaseInvoiceNumber");
    const purchaseDate = document.getElementById("purchaseDate");
    const scanButton = document.getElementById("scanPurchaseInvoiceBtn");
    const scanFile = document.getElementById("purchaseInvoiceImage");
    const scanStatus = document.getElementById("purchaseScanStatus");
    const locationInput = document.getElementById("purchaseLocation");
    const vendorInput = document.getElementById("purchaseVendor");
    const supplierIdInput = document.getElementById("purchaseSupplierId");
    let dateEdited = false;
    purchaseDate.addEventListener("input", () => { dateEdited = true; });
    purchaseDate.addEventListener("change", () => { dateEdited = true; });
    const formIsOpen = () => document.getElementById("purchaseForm") === form &&
      !document.getElementById("modalBackdrop").classList.contains("hidden");
    scanButton.addEventListener("click", () => scanFile.click());
    scanFile.addEventListener("change", async () => {
      const file = scanFile.files[0];
      scanFile.value = "";
      if (!file) return;
      if (!file.type.startsWith("image/")) {
        scanStatus.textContent = uiTranslate("Choose an invoice image.");
        return;
      }
      scanButton.disabled = true;
      scanStatus.textContent = uiTranslate("Loading invoice OCR...");
      let worker;
      try {
        const engine = await loadInvoiceOCR();
        if (!formIsOpen()) return;
        worker = await engine.createWorker("eng");
        if (!formIsOpen()) return;
        const result = await worker.recognize(file);
        if (!formIsOpen()) return;
        const values = parsePurchaseInvoiceOCR(result.data.text);
        if (values.invoiceNumber && !invoiceNumber.value.trim()) invoiceNumber.value = values.invoiceNumber;
        if (values.date && !dateEdited && purchaseDate.value === initialDate) purchaseDate.value = values.date;
        scanStatus.textContent = uiTranslate(values.invoiceNumber || values.date
          ? "Review the scanned invoice number and date. Enter product items manually."
          : "No invoice number or date found. Enter the details manually.");
      } catch (error) {
        console.error("Could not scan purchase invoice.", error);
        if (formIsOpen()) scanStatus.textContent = uiTranslate("Could not scan invoice: {{error}}", { error: error.message });
      } finally {
        if (worker) {
          try { await worker.terminate(); }
          catch (error) {
            console.error("Could not stop invoice OCR.", error);
            if (formIsOpen()) toast("Could not stop invoice OCR.", "error");
          }
        }
        if (formIsOpen()) scanButton.disabled = false;
      }
    });
    const items = document.getElementById("purchaseItems");
    let scanRow, scannerReady = false;
    const totalOutput = document.getElementById("purchaseTotal");
    const taxInput = document.getElementById("purchaseTax");
    const updateTotal = () => {
      let totalCents = 0;
      let valid = true;
      items.querySelectorAll("tr").forEach((row) => {
        const quantity = Number(row.querySelector('[name="quantity"]').value);
        const packSize = Number(row.querySelector('[name="packSize"]').value);
        const price = Number(row.querySelector('[name="unitPrice"]').value);
        const cents = Math.round(price * 100) * quantity;
        let hint = null;
        try { hint = row.querySelector(".purchase-units-hint"); } catch (error) { hint = null; }
        if (hint) hint.textContent = Number.isSafeInteger(quantity) && quantity > 0 &&
          Number.isSafeInteger(packSize) && packSize > 0
          ? `${quantity * packSize} units`
          : "";
        const rowValid = Number.isSafeInteger(quantity) && quantity > 0 &&
          Number.isFinite(price) && price > 0 && Math.abs(price * 100 - Math.round(price * 100)) < 1e-7 &&
          Number.isSafeInteger(cents);
        row.querySelector("output").textContent = rowValid ? money(cents / 100) : "—";
        if (!rowValid || !Number.isSafeInteger(totalCents + cents)) valid = false;
        else totalCents += cents;
      });
      const rate = Number(taxInput.value) || 0;
      totalOutput.textContent = valid ? money((totalCents + Math.round(totalCents * rate / 100)) / 100) : "—";
    };
    taxInput.addEventListener("input", updateTotal);
    const selectProduct = (row, product) => {
      const selected = row.querySelector('[name="productId"]');
      const barcode = row.querySelector('[name="barcode"]');
      if (selected.value !== product.id) {
        selected.value = product.id;
        row.querySelector('[name="packSize"]').value = String(product.packSize || 1);
        row.querySelector('[name="unitPrice"]').value = String(product.boxCost ?? product.cost * (product.packSize || 1));
      }
      barcode.value = product.barcode || "";
      barcode.setCustomValidity("");
    };
    const resolveBarcode = (row) => {
      const input = row.querySelector('[name="barcode"]');
      const barcode = input.value.trim();
      const selected = DB.products.find((product) => product.id === row.querySelector('[name="productId"]').value);
      if (!barcode) {
        input.value = selected?.barcode || "";
        input.setCustomValidity("");
        return true;
      }
      if (barcode === (selected?.barcode || "").trim()) {
        input.value = selected.barcode;
        input.setCustomValidity("");
        return true;
      }
      const matches = DB.products.filter((product) => product.barcode && product.barcode.trim() === barcode);
      if (matches.length !== 1) {
        input.setCustomValidity(uiTranslate(matches.length ? "Multiple products match this barcode." : "No product matches this barcode."));
        return false;
      }
      selectProduct(row, matches[0]);
      return true;
    };
    items.addEventListener("input", (event) => {
      if (event.target.name === "barcode") {
        const row = event.target.closest("tr");
        const selected = DB.products.find((product) => product.id === row.querySelector('[name="productId"]').value);
        event.target.setCustomValidity(event.target.value.trim() === (selected?.barcode || "").trim() ? "" : uiTranslate("Select a matching product barcode."));
      }
      updateTotal();
    });
    items.addEventListener("change", (event) => {
      if (event.target.name === "productId") {
        const product = DB.products.find((item) => item.id === event.target.value);
        const row = event.target.closest("tr");
        if (product) {
          row.querySelector('[name="barcode"]').value = product.barcode || "";
          row.querySelector('[name="barcode"]').setCustomValidity("");
          row.querySelector('[name="packSize"]').value = String(product.packSize || 1);
          row.querySelector('[name="unitPrice"]').value = String(product.boxCost ?? product.cost * (product.packSize || 1));
        }
      } else if (event.target.name === "barcode") {
        resolveBarcode(event.target.closest("tr"));
      }
      updateTotal();
    });
    items.addEventListener("click", (event) => {
      const step = event.target.closest(".purchase-step-down, .purchase-step-up");
      if (step) {
        const field = step.parentElement.querySelector("input");
        const delta = step.classList.contains("purchase-step-up") ? 1 : -1;
        const minimum = Number(field.min) || 1;
        field.value = String(Math.max(minimum, (Number(field.value) || minimum) + delta));
        updateTotal();
        field.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      const scan = event.target.closest("[data-scan-purchase-barcode]");
      if (scan) {
        scanRow = scan.closest("tr");
        if (!scannerReady) {
          setupProductBarcodeScanner(form, false, (value) => {
            if (!scanRow || !scanRow.isConnected) return;
            const input = scanRow.querySelector('[name="barcode"]');
            input.value = value;
            resolveBarcode(scanRow);
            updateTotal();
            input.focus();
          });
          scannerReady = true;
        }
        form.querySelector("#scanProductBarcode").click();
        return;
      }
      const button = event.target.closest("[data-remove-purchase-item]");
      if (!button) return;
      if (items.querySelectorAll("tr").length === 1) {
        toast("A purchase needs at least one item.", "error");
        return;
      }
      const row = button.closest("tr");
      const nextRow = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      updateTotal();
      nextRow?.querySelector('[name="barcode"]')?.focus();
    });
    document.getElementById("addPurchaseItem").addEventListener("click", () => {
      items.insertAdjacentHTML("beforeend", purchaseLineHTML());
      updateTotal();
    });
    form.addEventListener("keydown", (event) => {
      const target = event.target;
      if (event.defaultPrevented || event.key !== "Enter" || event.isComposing || event.keyCode === 229 ||
          event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !["INPUT", "SELECT"].includes(target.tagName) || target.type === "file" || target.readOnly || target.disabled) return;
      event.preventDefault();
      const row = target.closest("tr") || items.lastElementChild;
      if (!row) return;
      resolveBarcode(row);
      for (const field of row.querySelectorAll("input, select")) {
        if (!field.reportValidity()) return;
      }
      document.getElementById("addPurchaseItem").click();
      items.lastElementChild?.querySelector('[name="barcode"]')?.focus();
    });
    updateTotal();
    document.getElementById("savePurchaseBtn").addEventListener("click", () => {
      if (!form.reportValidity()) return;
      const data = Object.fromEntries(new FormData(form));
      data.vendor = data.vendor?.trim() || "";
      if (!data.vendor) {
        toast("Supplier is required.", "error");
        vendorInput.focus();
        return;
      }
      const supplier = findSupplierAccount(data.vendor);
      supplierIdInput.value = supplier?.id || "";
      const lines = [...items.querySelectorAll("tr")].map((row) => ({
        productId: row.querySelector('[name="productId"]').value,
        quantity: Number(row.querySelector('[name="quantity"]').value),
        packSize: Number(row.querySelector('[name="packSize"]').value),
        unitPrice: Number(row.querySelector('[name="unitPrice"]').value)
      }));
      if (!lines.length || lines.some((line) => !line.productId ||
          !Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
          !Number.isSafeInteger(line.packSize) || line.packSize < 1 ||
          !Number.isFinite(line.unitPrice) || line.unitPrice <= 0)) {
        toast("Enter at least one valid item.", "error");
        return;
      }
      const grandTotal = lines.reduce((sum, line) =>
        sum + Math.round(line.unitPrice * 100) * line.quantity, 0) / 100;
      const purchasePayload = {
        invoiceNumber: data.invoiceNumber.trim(),
        supplierId: supplierIdInput.value,
        receivingLocation: data.location,
        purchaseDate: data.date,
        items: [...items.querySelectorAll("tr")].map((row) => {
          const lineProductId = row.querySelector('[name="productId"]').value;
          const barcodeInput = row.querySelector('[name="barcode"]');
          const barcode = barcodeInput?.value || "";
          return {
            id: barcode || lineProductId,
            barcode,
            productId: lineProductId,
            productName: DB.products.find((product) => product.id === lineProductId)?.name || "",
            quantityPacks: Number(row.querySelector('[name="quantity"]').value),
            packSizeUnits: Number(row.querySelector('[name="packSize"]').value),
            unitPricePerPack: Number(row.querySelector('[name="unitPrice"]').value)
          };
        }),
        grandTotal
      };
      const previous = JSON.parse(JSON.stringify(DB));
      try {
        recordPurchaseInvoice(data.invoiceNumber, data.date, lines, data.location, data.vendor, Number(data.taxRate) || 0, supplierIdInput.value);
        saveDB();
      } catch (error) {
        DB = previous;
        toast(error.message, "error");
        return;
      }
      closeModal(); navigate("purchases"); toast("Purchase recorded", "success");
    });
  };
  const total=DB.expenses.reduce((sum,e)=>sum+e.amount,0);
  const expenses = DB.expenses.map((expense) => ({ ...expense, recordType: "Expense" }))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (page === "purchases") {
    renderPurchaseList(container, addPurchase);
    return;
  }
  const recordsTable = (records, emptyKey, formatRecordDate = formatDate) => `<div class="table-wrap"><table><thead><tr><th data-i18n="Date">Date</th><th data-i18n="Description">Description</th><th data-i18n="Category">Category</th><th class="text-right" data-i18n="Amount">Amount</th></tr></thead><tbody>
    ${records.map((record)=>`<tr><td>${formatRecordDate(record.date)}</td><td>${escapeHTML(record.description)}</td><td>${escapeHTML(record.category)}</td><td class="text-right">${money(record.amount)}</td></tr>`).join("")||`<tr><td colspan="4" class="empty" data-i18n="${emptyKey}">${emptyKey}</td></tr>`}</tbody></table></div>`;
  const months = new Map();
  for (const expense of expenses) {
    const date = expense.date;
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;
    const valid = parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date;
    const key = valid ? date.slice(0,7) : "";
    if (!months.has(key)) months.set(key, new Map());
    const days = months.get(key);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(expense);
  }
  const expenseGroups = [...months.entries()].sort(([a],[b]) => b.localeCompare(a)).map(([month,days]) => {
    const label = month
      ? new Intl.DateTimeFormat(document.documentElement?.lang || "en", { month:"long", year:"numeric", timeZone:"UTC" }).format(new Date(`${month}-01T00:00:00Z`))
      : "";
    const amount = [...days.values()].flat().reduce((sum,expense)=>sum+expense.amount,0);
    const daily = [...days.entries()].sort(([a],[b]) => b.localeCompare(a)).map(([date,records]) => {
      const dailyTotal = records.reduce((sum,expense)=>sum+expense.amount,0);
      const displayDate = month ? formatDate(date) : escapeHTML(date);
      return `<details class="expense-day"><summary><span>${displayDate}</span><strong>${money(dailyTotal)}</strong></summary>${recordsTable(records, "No expenses yet", month ? formatDate : escapeHTML)}</details>`;
    }).join("");
    return `<details class="expense-month"><summary><span ${month ? "" : 'data-i18n="Other dates"'}>${month ? escapeHTML(label) : "Other dates"}</span><strong>${money(amount)}</strong></summary><div class="expense-days">${daily}</div></details>`;
  }).join("");
  container.innerHTML=`<div class="panel"><div class="panel-header section-header expense-header"><h2 data-i18n="Expense records">Expense records</h2>${sectionSearchMarkup("expenseSearch", "Search expenses")}<div class="expense-header-actions">
    <button class="btn compact-action" id="addExpenseBtn" title="Add expense" data-i18n-title="Add expense"><span aria-hidden="true">+</span><span class="compact-action-label" data-i18n="Add expense">Add expense</span></button>
    <input id="importDBFile" type="file" accept=".json,application/json" class="hidden">
    <button type="button" class="btn btn-secondary btn-icon" id="importDBBtn" aria-label="Import backup" data-i18n-aria-label="Import backup" title="Import backup" data-i18n-title="Import backup"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3"></path></svg></button>
    <button type="button" class="btn btn-secondary btn-icon" id="exportFullBackupBtn" aria-label="Export backup" data-i18n-aria-label="Export backup" title="Export backup" data-i18n-title="Export backup"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3m-4 4 4-4 4 4M4 17v3h16v-3"></path></svg></button>
  </div></div><div class="panel-body">
      <div class="expense-groups">${expenseGroups || '<p class="empty" data-i18n="No expenses yet">No expenses yet</p>'}</div>
      <p id="expenseNoMatches" class="empty" data-i18n="No matching records" hidden>No matching records</p>
      <div class="card"><div class="card-label" data-i18n="Total expenses">Total expenses</div><div class="card-value negative">${money(total)}</div></div>
  </div></div>`;
  bindSectionSearch(document.getElementById("expenseSearch"), container.querySelectorAll?.(".expense-groups tbody tr") || [], document.getElementById("expenseNoMatches"));
  document.getElementById("exportFullBackupBtn").addEventListener("click", exportDB);
  document.getElementById("importDBBtn").addEventListener("click", () => document.getElementById("importDBFile").click());
  document.getElementById("importDBFile").addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file && confirm(uiTranslate("Restore the full backup? This replaces all current data."))) importDB(file);
  });
  document.getElementById("addExpenseBtn").addEventListener("click", () => addExpense());
}

function renderPurchases(container) {
  renderUtilities(container, "purchases");
}

function expenseCSV(records) {
  const cell = (value, text = true) => {
    let result = String(value);
    if (text && /^(?:\s*[=+\-@']|[\t\r])/.test(result)) result = `'${result}`;
    return `"${result.replace(/"/g, '""')}"`;
  };
  return [["id", "date", "description", "category", "amount"].join(","),
    ...records.map((expense) => [cell(expense.id), cell(expense.date), cell(expense.description),
      cell(expense.category), cell(expense.amount, false)].join(","))].join("\r\n") + "\r\n";
}

function parseExpenseCSV(text) {
  const rows = [];
  let row = [], field = "", quoted = false, closed = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === '"' && !field && !closed) quoted = true;
    else if (char === "," || char === "\n" || char === "\r") {
      row.push(field); field = ""; closed = false;
      if (char !== ",") {
        rows.push(row); row = [];
        if (char === "\r" && input[i + 1] === "\n") i++;
      }
    } else {
      if (closed || char === '"') throw new Error("Invalid CSV quoting.");
      field += char;
    }
  }
  if (quoted) throw new Error("Unclosed CSV field.");
  if (field || row.length || closed) { row.push(field); rows.push(row); }
  if (!rows.length || rows.shift().join(",") !== "id,date,description,category,amount") {
    throw new Error("Expected expense CSV columns: id,date,description,category,amount.");
  }
  return rows.map((values) => {
    if (values.length !== 5 || !values[4].trim() || !Number.isFinite(Number(values[4]))) throw new Error("Invalid expense CSV row.");
    const decode = (value) => /^'(?:\s*[=+\-@']|[\t\r])/.test(value) ? value.slice(1) : value;
    return { id: decode(values[0]), date: decode(values[1]), description: decode(values[2]), category: decode(values[3]), amount: Number(values[4]) };
  });
}

function exportExpenses() {
  let url;
  try {
    url = URL.createObjectURL(new Blob([expenseCSV(DB.expenses)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `expenses-${now()}.csv`;
    link.click();
  } catch (error) {
    console.error("Could not export expenses.", error);
    toast(`Could not export expenses: ${error.message}`, "error");
  } finally {
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function importExpenses(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let imported;
    try { imported = validateDB({ ...DB, expenses: parseExpenseCSV(reader.result) }).expenses; }
    catch (error) { toast(`Expenses were not imported: ${error.message}`, "error"); return; }
    if (!confirm(uiTranslate("Replace all current expenses with the selected file?"))) return;
    const previous = DB;
    DB = { ...DB, expenses: imported };
    try { saveDB(); }
    catch (error) { DB = previous; toast(`Expenses were not imported: ${error.message}`, "error"); return; }
    navigate("Expenses");
    toast("Expenses imported", "success");
  };
  reader.onerror = () => toast("Could not read the selected expense file.", "error");
  reader.readAsText(file);
}

function purchaseLineHTML() {
  const product = DB.products[0];
  const packSize = product.packSize || 1;
  const unitPrice = product.boxCost ?? product.cost * packSize;
  return `<tr>
    <td class="purchase-mobile-top"><div class="document-scan-input purchase-control"><input name="barcode" aria-label="Barcode" data-i18n-aria-label="Barcode" autocomplete="off" value="${escapeHTML(product.barcode || "")}" tabindex="0"><button type="button" class="document-scan-button" data-scan-purchase-barcode aria-label="Scan barcode with camera" data-i18n-aria-label="Scan barcode with camera" title="Scan barcode with camera" data-i18n-title="Scan barcode with camera"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M8 9v6m3-6v6m3-6v6m2-6v6"/></svg></button></div></td>
    <td class="purchase-mobile-product" data-label="Product"><select name="productId" aria-label="Product" data-i18n-aria-label="Product" required>${DB.products.map((item) => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join("")}</select></td>
    <td class="purchase-mobile-quantity" data-label="Quantity (packs)"><div class="purchase-stepper"><button type="button" class="purchase-step-down" aria-label="Decrease quantity" tabindex="-1">−</button><input name="quantity" aria-label="Quantity (packs)" data-i18n-aria-label="Quantity (packs)" type="number" min="1" step="1" value="1" required><button type="button" class="purchase-step-up" aria-label="Increase quantity" tabindex="-1">+</button></div></td>
    <td class="purchase-mobile-pack" data-label="Pack size (units)"><div class="purchase-stepper"><button type="button" class="purchase-step-down" aria-label="Decrease pack size" tabindex="-1">−</button><input name="packSize" aria-label="Pack size (units)" data-i18n-aria-label="Pack size (units)" type="number" min="1" step="1" value="${packSize}" required><button type="button" class="purchase-step-up" aria-label="Increase pack size" tabindex="-1">+</button></div><small class="purchase-units-hint"></small></td>
    <td class="purchase-mobile-price" data-label="Unit price (per pack)"><div class="purchase-price-control"><span aria-hidden="true">$</span><input name="unitPrice" aria-label="Unit price per pack" data-i18n-aria-label="Unit price per pack" type="number" min="0" step=".01" value="${unitPrice}" required></div></td>
    <td class="purchase-mobile-total" data-label="Total"><output></output></td>
    <td class="purchase-mobile-delete"><button type="button" class="purchase-remove" data-remove-purchase-item aria-label="Remove item" data-i18n-aria-label="Remove item" title="Remove item" data-i18n-title="Remove item"><span aria-hidden="true">×</span></button></td>
  </tr>`;
}

function recordPurchaseInvoice(invoiceNumber, date, lines, location = "Store", vendor = "", rate = 0, supplierAccountId = "") {
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) throw new Error("Tax rate must be between 0 and 100.");
  if (!invoiceNumber || !invoiceNumber.trim()) throw new Error("Invoice number is required.");
  if (!date) throw new Error("Date is required.");
  if (!PRODUCT_LOCATIONS.includes(location)) throw new Error("Choose a valid receiving location.");
  if (typeof vendor !== "string" || vendor.length > 200) throw new Error("Enter a valid vendor name.");
  if (!supplierAccountId) supplierAccountId = findSupplierAccount(vendor)?.id || "";
  if (supplierAccountId && findSupplierAccount(vendor)?.id !== supplierAccountId) throw new Error("Supplier account does not match the supplier name.");
  if (!Array.isArray(lines) || !lines.length) throw new Error("A purchase needs at least one item.");
  let totalCents = 0;
  const stockByProduct = new Map();
  const items = lines.map((line) => {
    const product = DB.products.find((item) => item.id === line.productId);
    if (!product) throw new Error("Choose a valid product.");
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 ||
        !Number.isSafeInteger(line.packSize) || line.packSize < 1) throw new Error("Quantity and pack size must be positive whole numbers.");
    if (!Number.isFinite(line.unitPrice) || line.unitPrice <= 0 ||
        !Number.isSafeInteger(Math.round(line.unitPrice * 100)) ||
        Math.abs(line.unitPrice * 100 - Math.round(line.unitPrice * 100)) > 1e-7) throw new Error("Unit price must be a valid amount greater than zero.");
    const pieces = line.quantity * line.packSize;
    const lineCents = line.quantity * Math.round(line.unitPrice * 100);
    if (!Number.isSafeInteger(pieces) || !Number.isSafeInteger(lineCents) ||
        !Number.isSafeInteger(totalCents + lineCents)) throw new Error("The purchase is outside the supported range.");
    totalCents += lineCents;
    const stock = (stockByProduct.get(product.id) || 0) + pieces;
    if (!Number.isSafeInteger(stock) || !Number.isSafeInteger(product.stock + stock) ||
        !Number.isSafeInteger(product.stockByLocation[location] + stock)) throw new Error("The resulting stock level is outside the supported range.");
    stockByProduct.set(product.id, stock);
    return { productId: product.id, name: product.name, quantity: line.quantity, packSize: line.packSize, unitPrice: line.unitPrice, location };
  });
  for (const [productId, quantity] of stockByProduct) {
    recordStockMovement(DB.products.find((product) => product.id === productId), "Purchase", quantity, date, location);
  }
  const taxCents = Math.round(totalCents * rate / 100);
  DB.transactions.push({ id: uid("TX"), date, type: "Purchase", amount: (totalCents + taxCents) / 100,
    ...(rate ? { taxRate: rate, taxAmount: taxCents / 100 } : {}),
    note: "", invoiceNumber: invoiceNumber.trim(), vendor: vendor.trim(),
    ...(supplierAccountId ? { supplierAccountId } : {}), location, items, status: "Completed" });
}

let invoiceOCRPromise;
function loadInvoiceOCR() {
  if (typeof Tesseract !== "undefined") return Promise.resolve(Tesseract);
  if (!invoiceOCRPromise) {
    invoiceOCRPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      script.onload = () => typeof Tesseract === "undefined"
        ? reject(new Error("OCR engine did not initialize."))
        : resolve(Tesseract);
      script.onerror = () => {
        invoiceOCRPromise = null;
        reject(new Error("Could not load the OCR engine. Check your internet connection and try again."));
      };
      document.head.appendChild(script);
    });
  }
  return invoiceOCRPromise;
}

function parseInvoiceOCR(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const normalized = lines.join("\n");
  const date = parseInvoiceDate(normalized) || now();
  const descriptionLine = lines.find((line) => /^description\s*[:#-]\s*\S/i.test(line)) ||
    lines.find((line) => /^(?:vendor|supplier|merchant)\s*[:#-]\s*\S/i.test(line));
  const description = (descriptionLine
    ? descriptionLine.replace(/^(?:description|vendor|supplier|merchant)\s*[:#-]\s*/i, "")
    : lines.find((line) => !/^(?:invoice|receipt|tax invoice|date|tel|phone|email|www\.|https?:)/i.test(line) &&
      !/(?:invoice|receipt)\s*(?:no|number|#)\s*[:#-]?\s*\w+/i.test(line) && line.length > 2)) || "";
  const category = inferExpenseCategory(normalized);
  const amount = parseInvoiceAmount(lines);
  return { date, description, category, amount: amount ?? "" };
}

function parsePurchaseInvoiceOCR(text) {
  const lines = String(text).split(/\r?\n/);
  const numberLine = lines.find((line) => /\b(?:invoice|inv)\s*(?:number\b|no\b\.?|#)\s*[:#-]?\s*[a-z0-9]/i.test(line));
  const number = numberLine?.match(/\b(?:invoice|inv)\s*(?:number\b|no\b\.?|#)\s*[:#-]?\s*([a-z0-9][a-z0-9/_-]*)/i);
  const dateLine = lines.find((line) => /\binvoice\s+date\b/i.test(line) && parseInvoiceDate(line)) ||
    lines.find((line) => /^\s*date\b/i.test(line) && parseInvoiceDate(line));
  return { invoiceNumber: number?.[1] || "", date: dateLine ? parseInvoiceDate(dateLine) : "" };
}

function parseInvoiceDate(text) {
  const iso = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  if (iso) return validInvoiceDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numeric = /\b(\d{1,2})[/. -](\d{1,2})[/. -](20\d{2})\b/.exec(text);
  if (numeric) return validInvoiceDate(Number(numeric[3]), Number(numeric[1]), Number(numeric[2]));
  const named = /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(20\d{2})\b/i.exec(text);
  if (named) {
    const month = new Date(`${named[1]} 1, ${named[3]}`).getMonth() + 1;
    return validInvoiceDate(Number(named[3]), month, Number(named[2]));
  }
  return "";
}

function validInvoiceDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseInvoiceAmount(lines) {
  const amountPattern = /(?:[$€£]\s*)?\(?-?\d[\d,]*(?:\.\d{2})\)?/g;
  const preferred = lines.filter((line) => /\b(?:grand\s+total|invoice\s+total|amount\s+due|balance\s+due|total\s+due|total)\b/i.test(line));
  for (const line of [...preferred].reverse()) {
    const matches = [...line.matchAll(amountPattern)];
    if (matches.length) {
      const value = Number(matches.at(-1)[0].replace(/[$€£,\s()]/g, ""));
      if (Number.isFinite(value) && value > 0) return value;
    }
  }
  const values = lines.filter((line) => !/\b(?:date|invoice|receipt|phone|tel|fax|tax\s+id)\b/i.test(line))
    .flatMap((line) => [...line.matchAll(amountPattern)].map((match) =>
    Number(match[0].replace(/[$€£,\s()]/g, ""))))
    .filter((value) => Number.isFinite(value) && value > 0);
  return values.length ? Math.max(...values) : null;
}

function inferExpenseCategory(text) {
  const explicit = /\bcategory\s*[:=-]\s*(operations|utilities|payroll|marketing|other)\b/i.exec(text);
  if (explicit) return explicit[1][0].toUpperCase() + explicit[1].slice(1).toLowerCase();
  const lower = text.toLowerCase();
  if (/\b(?:electricity|water bill|internet|utility|utilities|gas bill)\b/.test(lower)) return "Utilities";
  if (/\b(?:salary|payroll|wages)\b/.test(lower)) return "Payroll";
  if (/\b(?:advertising|marketing|promotion)\b/.test(lower)) return "Marketing";
  if (/\b(?:office|supplies|maintenance|rent|operations)\b/.test(lower)) return "Operations";
  return "Other";
}

function recordPurchase(product, quantity, unitCost, date = now(), location = "Store") {
  if (!product || !DB.products.some((item) => item.id === product.id)) throw new Error("Choose a valid product.");
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("Quantity must be a valid whole number.");
  if (!Number.isFinite(unitCost) || unitCost <= 0 ||
      !Number.isSafeInteger(Math.round(unitCost * 100)) ||
      Math.abs(unitCost * 100 - Math.round(unitCost * 100)) > 1e-7) {
    throw new Error("Cost per piece must be a valid amount greater than zero.");
  }
  const totalCents = Math.round(unitCost * 100) * quantity;
  if (!Number.isSafeInteger(totalCents)) throw new Error("The purchase total is outside the supported range.");
  recordStockMovement(product, "Purchase", quantity, date, location);
  DB.transactions.push({
    id: uid("TX"), date, type: "Purchase", amount: totalCents / 100,
    note: product.name, productId: product.id, quantity, location
  });
}
