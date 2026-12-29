function formatReceipt(receipt) {
  if (receipt.kind === "invoicePayment") return formatPaymentReceipt(receipt);
  const lines = [
    `${receipt.kind === "return" ? "Return receipt" : "Receipt"}: ${receipt.number}`,
    `Date: ${receipt.timestamp ? receipt.timestamp : formatDate(receipt.date)}`,
    `Customer: ${receipt.customer || "Walk-in customer"}`,
    `Payment method: ${receipt.paymentMethod}`
  ];
  if (receipt.invoiceNumber) lines.push(`Invoice number (reference): ${receipt.invoiceNumber}`);
  if (receipt.referenceNumber) lines.push(`Reference invoice number: ${receipt.referenceNumber}`);
  if (receipt.cardLast4) lines.push(`Card ending: ${receipt.cardLast4}`);
  if (receipt.cryptoNetwork) lines.push(`Crypto network: ${receipt.cryptoNetwork}`);
  if (receipt.cryptoAddress) lines.push(`Crypto address: ${receipt.cryptoAddress}`);
  if (receipt.items) {
    lines.push("", "Items:");
    receipt.items.forEach((item) => lines.push(`${item.name} | ${item.qty} x ${money(item.price)} = ${money((receipt.kind === "return" ? -1 : 1) * item.qty * item.price)}`));
  }
  if (receipt.taxAmount) {
    const sign = receipt.kind === "return" ? -1 : 1;
    lines.push("", `Subtotal: ${money(sign * (receipt.amount - receipt.taxAmount))}`, `${receipt.taxInclusive ? "Tax included" : "Tax"} (${receipt.taxRate}%): ${money(sign * receipt.taxAmount)}`);
  }
  lines.push("", `Total: ${money((receipt.kind === "return" ? -1 : 1) * receipt.amount)}`);
  if (receipt.signature) lines.push(`Signature: ${receipt.signature}`);
  return lines.join("\n");
}

function printSaleReceipt(receipt) {
  document.getElementById("receiptPrintArea").textContent = formatReceipt(receipt);
  document.body.classList.add("printing-receipt");
  try { window.print(); } finally { document.body.classList.remove("printing-receipt"); }
}

function nextCashSaleNumber(referenceNumber = "") {
  const references = DB.receipts.flatMap((receipt) => [
    { number: receipt.invoiceNumber || "" }, { number: receipt.referenceNumber || "" }
  ]);
  return nextDocumentNumber("CS", [...DB.invoices, ...references, { number: referenceNumber }]);
}

const CRYPTO_NETWORKS = {
  BTC: ["Bitcoin"], ETH: ["Ethereum"],
  USDT: ["Ethereum (ERC-20)", "Tron (TRC-20)"], USDC: ["Ethereum (ERC-20)", "Solana"]
};

function totalStock(product) {
  return PRODUCT_LOCATIONS.reduce((sum, location) => sum + productStockAt(product, location), 0);
}

// Splits each cart line across stock locations, starting with the product's own.
function allocateStockLocations(lines, mode) {
  return lines.flatMap((line) => {
    const home = PRODUCT_LOCATIONS.includes(line.product.location) ? line.product.location : PRODUCT_LOCATIONS[0];
    if (mode === "return") return [{ ...line, location: home }];
    let remaining = line.qty;
    const parts = [home, ...PRODUCT_LOCATIONS.filter((location) => location !== home)].flatMap((location) => {
      const qty = Math.min(remaining, productStockAt(line.product, location));
      remaining -= qty;
      return qty > 0 ? [{ ...line, qty, location }] : [];
    });
    if (remaining) throw new Error("The combined quantity for a product cannot exceed available stock.");
    return parts;
  });
}

function cryptoQRCodeSVG(text) {
  const matrix = new ZXing.QRCodeWriter().encode(text, ZXing.BarcodeFormat.QR_CODE, 0, 0, new Map());
  const size = matrix.getWidth();
  let path = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) if (matrix.get(x, y)) path += `M${x} ${y}h1v1h-1z`;
  }
  return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

function setupCryptoPayment(amountDue) {
  const element = (id) => document.getElementById(id);
  const asset = element("receiptCryptoAsset"), network = element("receiptCryptoNetwork");
  const address = element("receiptCryptoAddress"), qr = element("receiptCryptoQR");
  let mode = "sale", rate = 0, status = "", request = 0, timer;
  const currency = () => CRYPTO_NETWORKS[asset.value] ? asset.value : "BTC";
  const label = () => `${currency()} · ${CRYPTO_NETWORKS[currency()].includes(network.value) ? network.value : CRYPTO_NETWORKS[currency()][0]}`;
  function showQR() {
    const text = address.value.trim();
    qr.hidden = mode === "return" || !text || typeof ZXing === "undefined";
    qr.innerHTML = qr.hidden ? "" : cryptoQRCodeSVG(text);
  }
  function update() {
    const rateText = element("receiptCryptoRate"), amountText = element("receiptCryptoAmount");
    rateText.textContent = rate ? `1 ${currency()} = ${money(rate)}` : status && uiTranslate(status);
    amountText.textContent = rate ? `≈ ${(amountDue() / rate).toFixed(["BTC", "ETH"].includes(currency()) ? 8 : 2)} ${currency()}` : "";
  }
  async function loadRate() {
    const id = ++request;
    rate = 0;
    status = "Loading rate…";
    update();
    try {
      const response = await fetch(`https://api.coinbase.com/v2/prices/${currency()}-USD/spot`, { signal: AbortSignal.timeout(10000) });
      const value = response.ok ? Number((await response.json()).data?.amount) : 0;
      if (!(value > 0)) throw new Error("Invalid rate response");
      if (id !== request) return;
      rate = value;
    } catch (error) {
      if (id !== request) return;
      console.error("Could not load the crypto rate.", error);
      status = "Rate unavailable";
    }
    update();
  }
  // Only the address last used to receive a sale on this network is suggested.
  function selectNetwork() {
    const previous = mode === "return" ? null : DB.receipts.slice().reverse().find((receipt) =>
      receipt.kind === "sale" && receipt.cryptoAddress && receipt.cryptoNetwork === label());
    address.value = (mode !== "return" && walletAddress(currency(), network.value)) || previous?.cryptoAddress || "";
    showQR();
  }
  function selectAsset() {
    network.innerHTML = CRYPTO_NETWORKS[currency()].map((name) => `<option value="${name}">${name}</option>`).join("");
    network.value = CRYPTO_NETWORKS[currency()][0];
    selectNetwork();
  }
  function close() {
    request++;
    if (timer) clearInterval(timer);
    timer = undefined;
  }
  asset.addEventListener("change", () => { selectAsset(); loadRate(); });
  network.addEventListener("change", selectNetwork);
  address.addEventListener("input", showQR);
  element("refreshCryptoRate").addEventListener("click", loadRate);
  element("copyCryptoAddress").addEventListener("click", async () => {
    const text = address.value.trim();
    if (!text) { toast("Enter a wallet address first.", "error"); return; }
    try {
      await navigator.clipboard.writeText(text);
      toast("Address copied", "success");
    } catch (error) {
      console.error("Could not copy the address.", error);
      toast("Could not copy the address.", "error");
    }
  });
  return {
    network: label, update, close,
    open(nextMode) {
      close();
      mode = nextMode;
      selectAsset();
      if (typeof fetch !== "function") return;
      loadRate();
      timer = setInterval(() => { if (address.isConnected) loadRate(); else close(); }, 60000);
    }
  };
}

function renderReceipts(container) {
  const canUsePaymentReceipts = () => {
    const allowed = typeof allowedTabs === "function" ? allowedTabs() : null;
    return !allowed || allowed.includes("paymentreceipts");
  };
  const visibleReceipts = DB.receipts.filter((receipt) =>
    canUsePaymentReceipts() || receipt.kind === "sale" || receipt.kind === "return");
  const items = [];
  let mode = "sale";
  container.innerHTML = `
    <div class="pos-screen">
      <div class="pos-header"><h2 data-i18n="Cash Sales">Cash Sales</h2>
        <div id="receiptMode" class="mode-toggle" role="radiogroup" aria-label="Transaction mode" data-i18n-aria-label="Transaction mode">
          <label><input type="radio" name="receiptMode" value="sale" checked><span data-i18n="New sale">New sale</span></label>
          <label><input type="radio" name="receiptMode" value="return"><span data-i18n="Return Sale">Return Sale</span></label>
        </div></div>
        <form id="receiptForm" class="pos-form pos-layout" data-explicit-save>
          <div class="pos-main">
          <div class="field pos-command">
            <label class="sr-only" for="productSearch" data-i18n="Search products or barcode">Search products or barcode</label>
            <div class="pos-commandbar">
              <button type="button" class="btn" id="addReceiptBarcode"><span aria-hidden="true">+</span><span data-i18n="Add Item">Add Item</span></button>
              <div class="search-field"><svg class="search-icon" aria-hidden="true" focusable="false"><use href="resource-icons.svg#search"></use></svg><input id="productSearch" type="search" autocomplete="off" placeholder="Search products or barcode" data-i18n-placeholder="Search products or barcode">
                <button type="button" class="pos-scan-button" id="scanSearchBarcode" aria-label="Scan barcode with camera" data-i18n-aria-label="Scan barcode with camera" title="Scan barcode with camera" data-i18n-title="Scan barcode with camera"><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M8 9v6m3-6v6m3-6v6m2-6v6"/></svg></button></div>
            </div>
            <div id="receiptProductResults" class="receipt-product-results" aria-label="Product search results" data-i18n-aria-label="Product search results"></div>
            <span id="receiptProductSearchEmpty" class="muted" role="status" data-i18n="No products found" hidden>No products found</span></div>
          <div class="field hidden" id="searchBarcodeScanner"><video id="searchBarcodeVideo" playsinline muted aria-label="Camera barcode preview" data-i18n-aria-label="Camera barcode preview"></video>
            <p id="searchBarcodeStatus" class="muted" role="status" data-i18n-live></p><button type="button" class="btn btn-secondary" id="stopSearchBarcodeScanner" data-i18n="Close scanner">Close scanner</button></div>
          <div class="pos-cart"><table><thead><tr><th data-i18n="Description">Description</th><th data-i18n="Quantity">Quantity</th><th data-i18n="Price">Price</th><th data-i18n="Total">Total</th><th></th></tr></thead><tbody id="receiptItems"></tbody></table></div>
          </div>
          <aside class="pos-summary" aria-labelledby="posSummaryTitle">
          <h3 id="posSummaryTitle" data-i18n="Checkout and payment">Checkout and payment</h3>
          <div class="pos-details">
            <div class="field"><label for="receiptInvoiceNumber" data-i18n="Invoice number">Invoice number</label><input id="receiptInvoiceNumber" name="invoiceNumber" value="${escapeHTML(nextCashSaleNumber())}" readonly></div>
            <div class="field"><label for="receiptDate" data-i18n="Date">Date</label><input id="receiptDate" type="date" value="${now()}" readonly></div>
            <div class="field pos-wide"><label for="receiptCustomer" data-i18n="Customer (optional)">Customer (optional)</label><select id="receiptCustomer" name="customer">
              <option value="" data-i18n="Walk-in customer">Walk-in customer</option>${DB.customers.map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("")}</select></div>
          </div>
          <details class="field pos-created"><summary data-i18n="Invoice number (reference)">Invoice number (reference)</summary>
            <label class="sr-only" for="receiptInvoiceReference" data-i18n="Invoice number (reference)">Invoice number (reference)</label><input id="receiptInvoiceReference" name="referenceNumber" maxlength="100" autocomplete="off"></details>
          <details class="field pos-created"><summary data-i18n="Created at (UTC)">Created at (UTC)</summary>
            <label class="sr-only" for="receiptCreatedAt" data-i18n="Created at (UTC)">Created at (UTC)</label><input id="receiptCreatedAt" type="text" placeholder="Recorded on save" data-i18n-placeholder="Recorded on save" readonly></details>
          <dl class="pos-totals">
            <div><dt data-i18n="Subtotal">Subtotal</dt><dd id="receiptSubtotal"></dd></div>
            <div><dt><label for="receiptTaxRate" data-i18n="Tax included (%)">Tax included (%)</label> <input id="receiptTaxRate" type="number" min="0" max="100" step=".01" value="${taxRate("sales")}" inputmode="decimal"></dt><dd id="receiptTax"></dd></div>
            <div class="pos-total"><dt data-i18n="Total">Total</dt><dd id="receiptTotal" aria-live="polite"></dd></div>
          </dl>
          <fieldset class="pos-payment"><legend class="sr-only" data-i18n="Payment method">Payment method</legend><div id="receiptPaymentMethods" class="pos-payment-options">
            ${["Cash", "Visa", "Crypto"].filter(paymentEnabled).map((method) => `<label><input type="radio" name="paymentMethod" value="${method}" ${method === "Cash" ? "checked" : ""} required><span data-i18n="${method}">${method}</span></label>`).join("")}
          </div></fieldset>
          <div class="field" id="receiptVisaDetails" hidden><label for="receiptCardLast4" data-i18n="Card last 4 digits (optional)">Card last 4 digits (optional)</label><input id="receiptCardLast4" name="cardLast4" type="text" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" disabled>${paymentSettings().terminal ? `<p class="muted pos-note"><span data-i18n="Card terminal">Card terminal</span>: ${escapeHTML(paymentSettings().terminal)}</p>` : ""}
            <span class="muted" data-i18n="Do not enter a full card number or security code.">Do not enter a full card number or security code.</span></div>
          <div id="receiptCryptoDetails" class="pos-crypto" hidden>
            <div class="pos-crypto-selects">
              <div class="field"><label for="receiptCryptoAsset" data-i18n="Currency">Currency</label><select id="receiptCryptoAsset">${Object.keys(CRYPTO_NETWORKS).map((asset) => `<option value="${asset}">${asset}</option>`).join("")}</select></div>
              <div class="field"><label for="receiptCryptoNetwork" data-i18n="Network">Network</label><select id="receiptCryptoNetwork"></select></div>
            </div>
            <div class="field"><label for="receiptCryptoAddress" data-i18n="Wallet address (optional)">Wallet address (optional)</label>
              <div class="pos-wallet"><input id="receiptCryptoAddress" name="cryptoAddress" maxlength="200" autocomplete="off" spellcheck="false" disabled><button type="button" class="btn btn-secondary btn-sm" id="copyCryptoAddress" data-i18n="Copy">Copy</button></div></div>
            <div class="pos-crypto-pay"><div id="receiptCryptoQR" class="pos-qr" role="img" aria-label="Wallet address QR code" data-i18n-aria-label="Wallet address QR code" hidden></div>
              <div class="pos-rate" role="status"><span id="receiptCryptoRate"></span><strong id="receiptCryptoAmount"></strong>
                <button type="button" class="btn btn-secondary btn-sm" id="refreshCryptoRate" data-i18n="Refresh rate">Refresh rate</button></div></div>
            <p class="muted pos-note" data-i18n="Verify the currency, network and address. Rates are estimates from Coinbase.">Verify the currency, network and address. Rates are estimates from Coinbase.</p>
          </div>
          <p id="saleNote" class="muted pos-note" data-i18n="Visa and Crypto payments must be completed separately.">Visa and Crypto payments must be completed separately.</p>
          <p id="returnNote" class="muted pos-note" data-i18n="Returns are unlinked; verify the refund price and payment method. Returned items are added to the product's location." hidden>Returns are unlinked; verify the refund price and payment method. Returned items are added to the product's location.</p>
          <button class="btn pos-save" type="submit" data-i18n="Save and Print">Save and Print</button>
          <label class="pos-skip-print"><input id="skipReceiptPrint" type="checkbox"><span data-i18n="Skip printing">Skip printing</span></label>
          </aside>
          <div class="pos-mobilebar"><span><span data-i18n="Total">Total</span><strong id="receiptMobileTotal"></strong></span><button class="btn pos-save" type="submit" data-i18n="Save and Print">Save and Print</button></div>
        </form>
        ${canUsePaymentReceipts() ? `<details class="receipt-payment"><summary data-i18n="Record account payment">Record account payment</summary>
          <form id="accountPaymentForm" class="account-payment-receipt" data-explicit-save>
            <header class="account-payment-heading"><div><strong>Trovox</strong><h3 data-i18n="Payment Receipt">Payment Receipt</h3></div><span class="badge badge-blue" data-i18n="Unlinked account payment">Unlinked account payment</span></header>
            <p class="muted" data-i18n="Receipts credit the customer's account on the receipt date. They do not mark invoices as paid or change accounting totals.">Receipts credit the customer's account on the receipt date. They do not mark invoices as paid or change accounting totals.</p>
            <div class="account-payment-fields">
            <div class="field"><label for="paymentDate" data-i18n="Date">Date</label><input id="paymentDate" name="date" type="date" value="${now()}" required></div>
            <div class="field"><label for="paymentCustomer" data-i18n="Customer">Customer</label><select id="paymentCustomer" name="customer" required><option value="" data-i18n="Select customer">Select customer</option>${DB.customers.map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("")}</select></div>
            <div class="field"><label for="paymentAmount" data-i18n="Amount paid (USD)">Amount paid (USD)</label><input id="paymentAmount" name="amount" type="number" min=".01" step=".01" required></div>
            <div class="field"><label for="paymentMethod" data-i18n="Payment method">Payment method</label><select id="paymentMethod" name="paymentMethod" required>${["Cash", "Card", "Bank transfer", "Other"].filter(paymentEnabled).map((entry) => `<option value="${entry}" data-i18n="${entry}">${entry}</option>`).join("")}</select></div>
            <div class="field full"><label for="paymentSignature" data-i18n="Signature (typed name)">Signature (typed name)</label><input id="paymentSignature" name="signature" required></div>
            </div><div class="account-payment-actions"><button class="btn btn-secondary" type="submit" value="save" data-i18n="Save receipt">Save receipt</button><button class="btn" type="submit" value="print" data-i18n="Save and print / PDF">Save and print / PDF</button></div>
          </form>
        </details>` : ""}
    </div>
    <div class="panel pos-log"><div class="panel-header"><h2 data-i18n="Cash Sales log">Cash Sales log</h2>${sectionSearchMarkup("saleLogSearch", "Search cash sales")}</div>
      <div class="panel-body"><div class="table-wrap"><table id="saleLogTable"><thead><tr><th data-i18n="Number">Number</th><th data-i18n="Date">Date</th><th data-i18n="Customer">Customer</th><th data-i18n="Payment method">Payment method</th><th class="text-right" data-i18n="Amount">Amount</th><th data-i18n="Actions">Actions</th></tr></thead>
        <tbody>${visibleReceipts.slice().reverse().map((r) => {
          const text = formatReceipt(r);
          const customer = DB.customers.find((c) => c.id === r.customerId || c.name === r.customer);
          const email = customer?.email || "";
          return `<tr><td>${escapeHTML(r.number)}${r.kind === "return" ? ' — <span data-i18n="Return Sale">Return Sale</span>' : ""}</td><td>${escapeHTML(r.timestamp || formatDate(r.date))}</td><td>${r.customer ? escapeHTML(r.customer) : '<span data-i18n="Walk-in customer">Walk-in customer</span>'}</td><td data-i18n="${escapeHTML(r.paymentMethod)}">${escapeHTML(r.paymentMethod)}</td><td class="text-right">${money((r.kind === "return" ? -1 : 1) * r.amount)}</td>
            <td><div class="receipt-actions"><button type="button" class="btn btn-secondary btn-sm" data-print-receipt="${escapeHTML(r.id)}" data-i18n="Print">Print</button>
            <a class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(text)}" data-i18n="WhatsApp">WhatsApp</a>
            <a class="btn btn-secondary btn-sm" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Receipt ${r.number}`)}&amp;body=${encodeURIComponent(text)}" data-i18n="Email">Email</a></div></td></tr>`;
        }).join("") || `<tr><td colspan="6" class="empty" data-i18n="No sales or payments yet">No sales or payments yet</td></tr>`}</tbody></table></div><p id="saleLogNoMatches" class="empty" data-i18n="No matching records" hidden>No matching records</p></div>
    </div><pre id="receiptPrintArea" class="receipt-print"></pre><div id="paymentReceiptPrint" class="payment-receipt-print"></div>`;

  bindSectionSearch(document.getElementById("saleLogSearch"), container.querySelectorAll?.("#saleLogTable tbody tr") || [], document.getElementById("saleLogNoMatches"));
  const form = document.getElementById("receiptForm");
  const productSearch = document.getElementById("productSearch");
  const productResults = document.getElementById("receiptProductResults");
  const rows = document.getElementById("receiptItems");
  const total = document.getElementById("receiptTotal");
  const modeToggle = document.getElementById("receiptMode");
  const modeInputs = () => container.querySelectorAll('input[name="receiptMode"]');
  const invoiceNumberInput = document.getElementById("receiptInvoiceNumber");
  const invoiceReference = document.getElementById("receiptInvoiceReference");
  invoiceReference.addEventListener("input", () => { invoiceNumberInput.value = nextCashSaleNumber(invoiceReference.value.trim()); });
  const customerSelect = document.getElementById("receiptCustomer");
  const cardLast4 = document.getElementById("receiptCardLast4");
  const cryptoAddress = document.getElementById("receiptCryptoAddress");
  const taxRateInput = document.getElementById("receiptTaxRate");
  const signed = (cents) => money((mode === "return" && cents ? -cents : cents) / 100);
  const saleTotals = () => {
    const gross = items.reduce((sum, item) => sum + Math.round(item.price * 100) * item.qty, 0);
    const rate = Number(taxRateInput.value) || 0;
    const tax = rate > 0 && rate <= 100 ? Math.round(gross * rate / (100 + rate)) : 0;
    return { rate, subtotal: gross - tax, tax, total: gross };
  };
  const crypto = setupCryptoPayment(() => saleTotals().total / 100);
  const updatePaymentFields = (method) => {
    document.getElementById("receiptVisaDetails").hidden = method !== "Visa";
    document.getElementById("receiptCryptoDetails").hidden = method !== "Crypto";
    cardLast4.disabled = method !== "Visa";
    cryptoAddress.disabled = method !== "Crypto";
    if (method === "Crypto") crypto.open(mode);
    else crypto.close();
  };
  document.getElementById("receiptPaymentMethods").addEventListener("change", (event) => {
    if (event.target.name === "paymentMethod") updatePaymentFields(event.target.value);
  });
  updatePaymentFields("Cash");
  form.addEventListener("focusin", () => { document.getElementById("receiptDate").value = now(); });
  const updateTotal = () => {
    const totals = saleTotals();
    document.getElementById("receiptSubtotal").textContent = signed(totals.subtotal);
    document.getElementById("receiptTax").textContent = signed(totals.tax);
    total.textContent = signed(totals.total);
    document.getElementById("receiptMobileTotal").textContent = signed(totals.total);
    crypto.update();
  };
  taxRateInput.addEventListener("input", updateTotal);
  function renderItems() {
    const label = (text) => `<span class="pos-cell-label" data-i18n="${text}">${text}</span>`;
    rows.innerHTML = !items.length ? `<tr class="pos-empty"><td colspan="5" class="empty" data-i18n="No items yet">No items yet</td></tr>` : items.map((item, index) => `<tr><td class="pos-item-name">${escapeHTML(item.name)}</td><td class="pos-item-qty">${label("Quantity")}<input class="receipt-qty" data-index="${index}" type="number" min="1" step="1" value="${item.qty}" aria-label="Quantity" data-i18n-aria-label="Quantity" required></td><td class="pos-item-price">${label("Price")}${mode === "return" ? `<input class="receipt-price" data-index="${index}" type="number" min="0" step=".01" value="${item.price}" aria-label="Price" data-i18n-aria-label="Price" required>` : `<span>${money(item.price)}</span>`}</td><td class="pos-item-total">${label("Total")}<strong data-line-total="${index}">${money((mode === "return" ? -1 : 1) * item.price * item.qty)}</strong></td><td class="pos-item-remove"><button type="button" class="btn btn-secondary btn-sm btn-icon btn-icon-delete" data-remove-item="${index}" aria-label="Remove" data-i18n-aria-label="Remove" title="Remove" data-i18n-title="Remove"><svg aria-hidden="true" focusable="false"><use href="resource-icons.svg#delete"></use></svg></button></td></tr>`).join("");
    updateTotal();
  }
  modeToggle.addEventListener("change", (event) => {
    const next = event.target.value;
    const restore = () => modeInputs().forEach((input) => { input.checked = input.value === mode; });
    if (!["sale", "return"].includes(next) || next === mode) { restore(); return; }
    if (items.length && !confirm(uiTranslate("Switching mode clears the current items. Continue?"))) { restore(); return; }
    items.length = 0;
    mode = next;
    form.setAttribute("data-mode", mode);
    document.getElementById("returnNote").hidden = mode !== "return";
    document.getElementById("saleNote").hidden = mode === "return";
    clearProductSearch();
    renderItems();
    if (!document.getElementById("receiptCryptoDetails").hidden) crypto.open(mode);
    productSearch.focus();
  });
  function addProduct(product) {
    product = DB.products.find((item) => item.id === product.id);
    if (!product) { toast("Choose a valid product.", "error"); return false; }
    const existing = items.find((item) => item.productId === product.id);
    if (mode === "sale" && (existing?.qty || 0) >= totalStock(product)) { toast("No stock available for this product.", "error"); return false; }
    const priceCents = Math.round(product.price * 100);
    if (!Number.isSafeInteger(priceCents) || priceCents < 0) { toast("Product price is outside the supported range.", "error"); return false; }
    if (existing) existing.qty += 1;
    else items.push({ productId: product.id, name: product.name, qty: 1, price: priceCents / 100, cost: product.cost,
      ...(product.costCurrency ? { costCurrency: product.costCurrency } : {}) });
    renderItems();
    return true;
  }
  function addBarcode(value) {
    const matches = DB.products.filter((p) => p.barcode && p.barcode.trim() === value.trim());
    if (matches.length !== 1) {
      toast(matches.length ? "Multiple products match this barcode." : "No product matches this barcode.", "error");
      return;
    }
    if (addProduct(matches[0])) { clearProductSearch(); productSearch.focus(); }
  }
  const matchingProducts = () => {
    const term = productSearch.value.trim().toLowerCase();
    return term ? DB.products.filter((product) =>
      [product.name, product.sku, product.category, product.barcode].some((value) => (value || "").toLowerCase().includes(term))) : [];
  };
  const clearProductSearch = () => {
    productSearch.value = "";
    productResults.innerHTML = "";
    document.getElementById("receiptProductSearchEmpty").hidden = true;
  };
  productSearch.addEventListener("input", () => {
    const matches = matchingProducts();
    productResults.innerHTML = matches.map((product) =>
      `<button type="button" data-receipt-product="${escapeHTML(product.id)}"><span aria-hidden="true">+</span> ${escapeHTML(product.name)}${product.sku ? ` (${escapeHTML(product.sku)})` : ""} — ${money(product.price)}</button>`).join("");
    document.getElementById("receiptProductSearchEmpty").hidden = !productSearch.value.trim() || matches.length > 0;
  });
  const addSearch = () => {
    const exactBarcodes = DB.products.filter((product) => product.barcode && product.barcode.trim() === productSearch.value.trim());
    if (exactBarcodes.length) { addBarcode(productSearch.value); return; }
    const matches = matchingProducts();
    if (matches.length === 1) {
      if (addProduct(matches[0])) clearProductSearch();
    } else {
      toast(matches.length ? "Choose a product from the search results." : "No products found", "error");
    }
  };
  productSearch.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.repeat ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    addSearch();
  });
  productResults.addEventListener("click", (event) => {
    const button = event.target.closest("[data-receipt-product]");
    if (!button) return;
    const product = DB.products.find((item) => item.id === button.dataset.receiptProduct);
    if (!product) { toast("Choose a valid product.", "error"); return; }
    if (addProduct(product)) { clearProductSearch(); productSearch.focus(); }
  });
  document.getElementById("addReceiptBarcode").addEventListener("click", addSearch);
  setupProductBarcodeScanner(form, true, addBarcode);
  const validQuantity = (index, qty) => {
    const product = DB.products.find((entry) => entry.id === items[index]?.productId);
    return Boolean(product) && (mode === "return" || qty <= totalStock(product));
  };
  rows.addEventListener("input", (event) => {
    if (event.target.matches(".receipt-price")) {
      const price = Number(event.target.value), index = Number(event.target.dataset.index);
      if (event.target.value === "" || !Number.isSafeInteger(Math.round(price * 100)) || price < 0 || Math.abs(price * 100 - Math.round(price * 100)) > 1e-7) {
        event.target.setCustomValidity(uiTranslate("Enter a valid price."));
        return;
      }
      event.target.setCustomValidity("");
      items[index].price = price;
      rows.querySelector(`[data-line-total="${index}"]`).textContent = money(-Math.round(price * 100) * items[index].qty / 100);
      updateTotal();
      return;
    }
    if (!event.target.matches(".receipt-qty")) return;
    const qty = Number(event.target.value);
    const index = Number(event.target.dataset.index);
    if (!Number.isSafeInteger(qty) || qty < 1) {
      event.target.setCustomValidity("");
      return;
    }
    if (!validQuantity(index, qty)) {
      event.target.setCustomValidity(uiTranslate("The combined quantity for a product cannot exceed available stock."));
      return;
    }
    event.target.setCustomValidity("");
    items[index].qty = qty;
    rows.querySelector(`[data-line-total="${index}"]`).textContent = money((mode === "return" ? -1 : 1) * items[index].price * qty);
    updateTotal();
  });
  rows.addEventListener("change", (event) => {
    if (event.target.matches(".receipt-price")) {
      if (!event.target.validity.valid) { toast("Enter a valid price.", "error"); renderItems(); }
      return;
    } else if (event.target.matches(".receipt-qty")) {
      const qty = Number(event.target.value);
      const index = Number(event.target.dataset.index);
      if (!Number.isSafeInteger(qty) || qty < 1) { toast("Quantity must be a valid whole number.", "error"); renderItems(); return; }
      if (!validQuantity(index, qty)) { toast("The combined quantity for a product cannot exceed available stock.", "error"); renderItems(); return; }
      items[index].qty = qty;
    } else return;
    renderItems();
  });
  rows.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-item]");
    if (button) { items.splice(Number(button.dataset.removeItem), 1); renderItems(); }
  });
  renderItems();
  productSearch.focus();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = Object.fromEntries(new FormData(form));
    const customer = DB.customers.find((c) => c.id === data.customer);
    if (!["Cash", "Visa", "Crypto"].includes(data.paymentMethod) || (data.customer && !customer)) { toast("Choose a valid customer and payment method.", "error"); return; }
    const referenceNumber = (data.referenceNumber || "").trim();
    const invoiceNumber = nextCashSaleNumber(referenceNumber);
    const last4 = data.paymentMethod === "Visa" ? (data.cardLast4 || "").trim() : "";
    const address = data.paymentMethod === "Crypto" ? (data.cryptoAddress || "").trim() : "";
    if (referenceNumber.length > 100 || (last4 && !/^[0-9]{4}$/.test(last4)) || address.length > 200) {
      toast("Check the invoice number and payment details.", "error"); return;
    }
    if (!items.length) { toast("Add at least one product.", "error"); return; }
    const { rate, tax, total: cents } = saleTotals();
    if (rate < 0 || rate > 100) { toast("Tax rate must be between 0 and 100.", "error"); return; }
    if (!Number.isSafeInteger(cents) || cents < 1) { toast("Receipt total must be a valid positive amount.", "error"); return; }
    const cartLines = items.map((item) => ({ ...item, product: DB.products.find((p) => p.id === item.productId) }));
    if (cartLines.some((line) => !line.product || !Number.isSafeInteger(line.qty) || line.qty < 1 ||
        !Number.isSafeInteger(Math.round(line.price * 100)) || line.price < 0 || Math.abs(line.price * 100 - Math.round(line.price * 100)) > 1e-7)) {
      toast("Choose valid products and quantities.", "error"); return;
    }
    let lines, quantities;
    try {
      lines = allocateStockLocations(cartLines, mode);
      if (mode === "sale") quantities = invoiceStockQuantities(lines);
    } catch (error) { toast(error.message, "error"); return; }
    const timestamp = new Date().toISOString(), date = timestamp.slice(0, 10);
    const receipt = { id: uid("R"), number: nextDocumentNumber("RCT", DB.receipts), date, timestamp, kind: mode, customerId: customer?.id || "", customer: customer?.name || "", paymentMethod: data.paymentMethod, invoiceNumber, referenceNumber, cardLast4: last4, cryptoAddress: address, amount: cents / 100, signature: "", taxInclusive: true, taxRate: rate, taxAmount: tax / 100, items: lines.map(({ product, ...item }) => item) };
    if (data.paymentMethod === "Crypto") receipt.cryptoNetwork = crypto.network();
    const previous = JSON.parse(JSON.stringify(DB));
    try {
      if (mode === "return") lines.forEach((line) => recordStockMovement(line.product, "Stock in", line.qty, date, line.location));
      else quantities.forEach((byLocation, id) =>
        byLocation.forEach((qty, location) => recordStockMovement(DB.products.find((p) => p.id === id), "Stock out", qty, date, location)));
      DB.receipts.push(receipt);
      saveDB();
    } catch (error) {
      DB = previous;
      toast(`Receipt could not be saved: ${error.message}`, "error");
      return;
    }
    document.getElementById("receiptDate").value = date;
    document.getElementById("receiptCreatedAt").value = timestamp;
    const skipPrint = document.getElementById("skipReceiptPrint").checked;
    navigate("receipt");
    toast("Receipt saved", "success");
    if (!skipPrint) {
      try { printSaleReceipt(receipt); }
      catch (error) {
        console.error("Could not print receipt.", error);
        toast("Receipt saved, but printing failed. Use Print in the sales log.", "error");
      }
    }
  });
  document.getElementById("accountPaymentForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canUsePaymentReceipts()) return;
    const payment = event.currentTarget;
    if (!payment.reportValidity()) return;
    const data = Object.fromEntries(new FormData(payment)), customer = DB.customers.find((c) => c.id === data.customer);
    const signature = data.signature.trim();
    if (!customer || !signature) { toast("Customer and signature are required.", "error"); return; }
    const receipt = { id: uid("R"), number: nextDocumentNumber("RCT", DB.receipts), date: data.date, customer: customer.name, amount: Number(data.amount), paymentMethod: data.paymentMethod, signature };
    const previous = DB;
    DB = { ...DB, receipts: [...DB.receipts, receipt] };
    try { saveDB(); } catch (error) { DB = previous; return; }
    navigate("receipt"); toast("Receipt saved", "success");
    if (event.submitter?.value === "print") {
      try { printPaymentReceipt({ ...receipt, kind: "manualPayment" }); }
      catch (error) {
        console.error("Could not print receipt.", error);
        toast("Receipt saved, but printing failed. Use Print in the sales log.", "error");
      }
    }
  });
  container.querySelectorAll("[data-print-receipt]").forEach((button) => button.addEventListener("click", () => {
    const receipt = visibleReceipts.find((r) => r.id === button.dataset.printReceipt);
    if (!receipt) { toast("Receipt not found.", "error"); return; }
    printSaleReceipt(receipt);
  }));
}
