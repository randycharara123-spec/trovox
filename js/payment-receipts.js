const PAYMENT_METHODS = [["Cash", "Cash"], ["Card", "Card"], ["Crypto", "Crypto"], ["Bank transfer", "Bank Transfer"]];
const CRYPTO_ASSETS = [["USDT", "₮"], ["USDC", "$"], ["BTC", "₿"], ["ETH", "Ξ"]];
const TRANSFER_RAILS = ["ACH", "Wire", "SEPA", "Local Transfer"];
let paymentReceiptDraft = null;

function paymentReceiptFields(receipt) {
  const invoice = receipt.invoiceId ? DB.invoices.find((entry) => entry.id === receipt.invoiceId) : null;
  const currency = receipt.currency || invoice?.currency || "USD";
  const cleared = isClearedPayment(receipt);
  return [
    ["Receipt number", receipt.number],
    ["Date", formatDate(receipt.date)],
    ["Customer", receipt.customer],
    ["Email", receipt.customerEmail],
    ["Phone", receipt.customerPhone],
    ...(receipt.kind === "manualPayment" ? [["Invoice number", receipt.invoiceNumber],
      ["Allocation", "Unlinked account payment"]] : []),
    ...(receipt.kind === "invoicePayment" ? [
      ["Invoice number", receipt.invoiceNumber],
      ["Invoice date", formatDate(receipt.invoiceDate)],
      ["Invoice total", money(receipt.invoiceTotal, currency)],
      ...(receipt.invoiceTaxAmount != null ? [["Invoice tax", money(receipt.invoiceTaxAmount, currency)]] : []),
      ["Amount payable", money(receipt.amountPayable, currency)]
    ] : []),
    ["Amount paid", money(receipt.amount, currency)],
    ...(receipt.kind === "invoicePayment" ? [["Balance due", money(cleared ? receipt.balanceDue : receipt.amountPayable, currency)],
      ["Settlement status", !cleared ? "Not settled" : receipt.balanceDue === 0 ? "Fully settled" : "Partial"]] : []),
    ["Payment method", receipt.paymentMethod],
    ["Cash tendered", receipt.cashTendered != null ? money(receipt.cashTendered, currency) : ""],
    ["Cash drawer / register", receipt.drawerReference],
    ["Cardholder name", receipt.cardholderName],
    ["Card type", receipt.cardType],
    ["Card last 4 digits", receipt.cardLast4],
    ["Authorization / terminal ref", receipt.authReference],
    ["Cryptocurrency", receipt.cryptoAsset],
    ["Crypto amount", receipt.cryptoAmount],
    ["Exchange rate", receipt.cryptoRate ? `1 ${receipt.cryptoAsset} = ${money(receipt.cryptoRate, currency)}` : ""],
    ["Network", receipt.cryptoNetwork],
    ["Wallet ID", receipt.cryptoAddress],
    ["Transaction hash", receipt.transactionHash],
    ["Transfer rail", receipt.transferRail],
    ["Bank name", receipt.bankName],
    ["Bank account", receipt.bankAccount],
    ["Payment reference", receipt.bankReference],
    ["Settlement date", formatDate(receipt.settlementDate)],
    ["Clearing date", formatDate(receipt.clearingDate)],
    ["Transfer status", receipt.transferStatus],
    ["Check reference", receipt.checkReference],
    ["Check number", receipt.checkNumber],
    ["Notes", receipt.notes],
    ["Authorized online signature", receipt.signature]
  ].filter(([, value]) => value != null && value !== "");
}

function formatPaymentReceipt(receipt) {
  return ["PAYMENT RECEIPT", "", ...paymentReceiptFields(receipt).map(([label, value]) => `${label}: ${value}`)].join("\n");
}

function createInvoicePayment(data) {
  const invoiceNumber = (data.invoiceNumber || "").trim();
  if (!invoiceNumber || (!data.invoiceId && invoiceNumber.length > 100)) throw new Error("Enter a valid invoice number.");
  const invoice = data.invoiceId ? DB.invoices.find((entry) => entry.id === data.invoiceId) : null;
  if (data.invoiceId && (!invoice || invoice.status !== "Sent" ||
      invoice.number.trim().toLowerCase() !== invoiceNumber.toLowerCase())) throw new Error("Select an unpaid issued invoice.");
  if (!data.invoiceId && DB.invoices.some((entry) => entry.number.trim().toLowerCase() === invoiceNumber.toLowerCase())) {
    throw new Error("Select the matching invoice; existing invoices cannot be recorded manually.");
  }
  const customer = DB.customers.find((entry) => entry.id === data.customerId);
  if (!customer || (invoice && customer.name.trim().toLowerCase() !== invoice.customer.trim().toLowerCase())) {
    throw new Error("Select the account matching the invoice customer.");
  }
  const isDate = (value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const date = data.date;
  if (!isDate(date) || (invoice && date < invoice.date)) throw new Error("Payment date must be valid and not before the invoice date.");
  const method = data.paymentMethod;
  if (!PAYMENT_METHODS.some(([value]) => value === method)) throw new Error("Choose a valid payment method.");
  const toCents = (value) => {
    const number = Number(value), cents = Math.round(number * 100);
    return Number.isSafeInteger(cents) && cents >= 1 && Math.abs(number * 100 - cents) <= 1e-7 ? cents : 0;
  };
  const cents = toCents(data.amount);
  if (!cents) throw new Error("Enter a valid payment amount.");
  const payable = invoice ? invoiceBalanceCents(invoice) : null;
  if (invoice && (!Number.isSafeInteger(payable) || !Number.isSafeInteger(Math.round(invoice.total * 100)) ||
      Math.abs(invoice.total * 100 - Math.round(invoice.total * 100)) > 1e-7)) {
    throw new Error("Invoice balance is outside the supported range.");
  }
  if (invoice && cents > payable) throw new Error("Payment cannot exceed the invoice balance due.");
  const signature = data.signature.trim();
  if (!signature) throw new Error("Authorized signature is required.");
  const optionalText = (value, limit) => {
    const text = (value || "").trim();
    if (text.length > limit) throw new Error("Payment details are too long.");
    return text;
  };
  const details = {};
  if (method === "Cash") {
    if (data.cashTendered) {
      const tendered = toCents(data.cashTendered);
      if (!tendered || tendered < cents) throw new Error("Cash tendered cannot be less than the amount paid.");
      details.cashTendered = tendered / 100;
    }
    details.drawerReference = optionalText(data.drawerReference, 100);
  } else if (method === "Card") {
    const cardLast4 = optionalText(data.cardLast4, 4);
    if (cardLast4 && !/^[0-9]{4}$/.test(cardLast4)) throw new Error("Enter exactly four card digits.");
    Object.assign(details, { cardLast4, cardholderName: optionalText(data.cardholderName, 100),
      cardType: ["Credit", "Debit"].includes(data.cardType) ? data.cardType : "",
      authReference: optionalText(data.authReference, 100) });
  } else if (method === "Crypto") {
    Object.assign(details, { cryptoAddress: optionalText(data.cryptoAddress, 200),
      cryptoNetwork: optionalText(data.cryptoNetwork, 100),
      cryptoAsset: CRYPTO_ASSETS.some(([asset]) => asset === data.cryptoAsset) ? data.cryptoAsset : "",
      transactionHash: optionalText(data.transactionHash, 200) });
    if (!details.cryptoAddress) throw new Error("Wallet ID is required.");
    if (!details.cryptoNetwork) throw new Error("Crypto network is required.");
    details.cryptoAmount = optionalText(data.cryptoAmount, 40);
    if (details.cryptoAmount && !(Number(details.cryptoAmount) > 0)) throw new Error("Enter a valid crypto amount.");
    const rate = Number(data.cryptoRate);
    if (details.cryptoAsset && Number.isFinite(rate) && rate > 0) details.cryptoRate = rate;
  } else {
    const transferStatus = data.transferStatus || "Cleared";
    if (!TRANSFER_STATUSES.includes(transferStatus)) throw new Error("Choose a valid transfer status.");
    if (data.settlementDate && !isDate(data.settlementDate)) throw new Error("Enter a valid settlement date.");
    if (transferStatus === "Cleared" && (!isDate(data.clearingDate) || data.clearingDate > now())) {
      throw new Error("Enter the actual clearing date, not a future date.");
    }
    const attachment = data.attachment || "";
    if (attachment && !validReceiptAttachment(attachment)) throw new Error("Invalid payment attachment.");
    Object.assign(details, { transferStatus, attachment, settlementDate: data.settlementDate || "",
      ...(transferStatus === "Cleared" ? { clearingDate: data.clearingDate } : {}),
      transferRail: TRANSFER_RAILS.includes(data.transferRail) ? data.transferRail : "",
      bankName: optionalText(data.bankName, 100), bankAccount: optionalText(data.bankAccount, 100),
      bankReference: optionalText(data.bankReference, 100) });
  }
  return {
    id: uid("R"), number: nextDocumentNumber("RCT", DB.receipts), kind: invoice ? "invoicePayment" : "manualPayment",
    date, customer: customer.name, customerId: customer.id, invoiceNumber: invoice?.number || invoiceNumber,
    ...(invoice ? { invoiceId: invoice.id, invoiceDate: invoice.date, invoiceTotal: invoice.total,
      amountPayable: payable / 100, balanceDue: (payable - cents) / 100, invoiceTaxAmount: invoice.taxAmount || 0 } : {}),
    amount: cents / 100, paymentMethod: method,
    currency: invoice?.currency || "USD",
    customerEmail: invoice?.customerEmail || customer.email || "", customerPhone: invoice?.customerPhone || customer.phone || "",
    bankName: "", bankAccount: "", bankReference: "", ...details,
    notes: optionalText(data.notes, 2000), signature
  };
}

function readPaymentAttachment(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 1024 * 1024) {
    return Promise.reject(new Error("Choose a JPEG, PNG or WebP image up to 1 MB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => validReceiptAttachment(reader.result) ? resolve(reader.result) : reject(new Error("Invalid payment attachment."));
    reader.onerror = () => reject(new Error("Could not read the payment attachment."));
    reader.onabort = () => reject(new Error("Payment attachment reading was interrupted."));
    reader.readAsDataURL(file);
  });
}

function printPaymentReceipt(receipt) {
  const cleared = isClearedPayment(receipt);
  const fields = paymentReceiptFields(receipt).filter(([label]) => label !== "Authorized online signature" &&
    (receipt.kind !== "invoicePayment" || !["Amount payable", "Amount paid", "Balance due"].includes(label)));
  const currency = receipt.currency || DB.invoices.find((invoice) => invoice.id === receipt.invoiceId)?.currency || "USD";
  const totals = receipt.kind === "invoicePayment" ? `<table><thead><tr><th>Amount payable</th><th>Amount paid</th><th>Balance due</th></tr></thead><tbody><tr><td>${escapeHTML(money(receipt.amountPayable, currency))}</td><td>${escapeHTML(money(receipt.amount, currency))}</td><td>${escapeHTML(money(cleared ? receipt.balanceDue : receipt.amountPayable, currency))}</td></tr></tbody></table>` : "";
  document.getElementById("paymentReceiptPrint").innerHTML = `<h1>Payment receipt</h1><dl>${fields.map(([label, value]) => `<dt>${escapeHTML(label)}</dt><dd>${escapeHTML(value)}</dd>`).join("")}</dl>${totals}<section><h2>Authorized Online Signature</h2><p>${escapeHTML(receipt.signature || "")}</p><small>Typed name; not independently verified.</small></section>`;
  document.body.classList.add("printing-payment-receipt");
  try { window.print(); } finally { document.body.classList.remove("printing-payment-receipt"); }
}

// Pending transfers only count once they are marked cleared.
function updateTransferStatus(id, status, clearingDate = "") {
  const previous = JSON.parse(JSON.stringify(DB));
  try {
    const receipt = DB.receipts.find((entry) => entry.id === id);
    if (!receipt || receipt.transferStatus !== "Pending Verification" || !["Cleared", "Failed / Returned"].includes(status)) {
      throw new Error("Receipt not found.");
    }
    if (status === "Cleared") {
      const parsed = new Date(`${clearingDate}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(clearingDate) || !Number.isFinite(parsed.getTime()) ||
          parsed.toISOString().slice(0, 10) !== clearingDate || clearingDate > now()) {
        throw new Error("Enter the actual clearing date, not a future date.");
      }
      receipt.clearingDate = clearingDate;
    }
    if (status === "Cleared" && receipt.kind === "invoicePayment") {
      const invoice = DB.invoices.find((entry) => entry.id === receipt.invoiceId);
      const payable = invoice?.status === "Sent" ? invoiceBalanceCents(invoice) : 0;
      const cents = Math.round(receipt.amount * 100);
      if (cents > payable) throw new Error("Payment cannot exceed the invoice balance due.");
      receipt.amountPayable = payable / 100;
      receipt.balanceDue = (payable - cents) / 100;
      if (cents === payable) invoice.status = "Paid";
    }
    receipt.transferStatus = status;
    saveDB();
  } catch (error) {
    DB = previous;
    toast(error.message, "error");
    return false;
  }
  return true;
}

function reviewTransferClearingDate(id, clearingDate) {
  const previous = JSON.parse(JSON.stringify(DB));
  try {
    const receipt = DB.receipts.find((entry) => entry.id === id);
    const parsed = new Date(`${clearingDate}T00:00:00.000Z`);
    if (!receipt || receipt.paymentMethod !== "Bank transfer" || !isClearedPayment(receipt) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(clearingDate) || !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== clearingDate || clearingDate > now()) {
      throw new Error("Enter a valid clearing date for a cleared transfer.");
    }
    receipt.transferStatus = "Cleared";
    receipt.clearingDate = clearingDate;
    saveDB();
  } catch (error) {
    DB = previous;
    toast(error.message, "error");
    return false;
  }
  return true;
}

function askTransferClearingDate(id, review = false) {
  const currentDate = DB.receipts.find((receipt) => receipt.id === id)?.clearingDate || "";
  openModal("Clearing date", `<div class="field"><label for="transferClearingDate" data-i18n="Actual bank clearing date">Actual bank clearing date</label>
    <input id="transferClearingDate" type="date" max="${now()}" value="${escapeHTML(currentDate)}" required></div>`,
    `<button type="button" class="btn" id="confirmTransferClearing" data-i18n="Save">Save</button>
     <button type="button" class="btn btn-secondary" data-close-modal data-i18n="Cancel">Cancel</button>`);
  document.getElementById("confirmTransferClearing").addEventListener("click", () => {
    const input = document.getElementById("transferClearingDate");
    if (!input.reportValidity()) return;
    const saved = review ? reviewTransferClearingDate(id, input.value) : updateTransferStatus(id, "Cleared", input.value);
    if (saved) { closeModal(); navigate("paymentreceipts"); }
  });
}

function paymentSignatureDefault() {
  if (typeof AUTH_USERNAME === "undefined" || !AUTH_USERNAME) return "";
  return `${AUTH_USERNAME} — ${{ admin: "Admin", cashier: "Cashier" }[AUTH_ROLE] || "Warehouse Keeper"}`;
}

function paymentMethodPanels() {
  const field = (id, label, control, extra = "") =>
    `<div class="field ${extra}"><label for="${id}" data-i18n="${label}">${label}</label>${control}</div>`;
  const iconButton = (id, label, symbol) =>
    `<button type="button" id="${id}" class="pr-icon-btn" aria-label="${label}" data-i18n-aria-label="${label}" title="${label}" data-i18n-title="${label}">${symbol}</button>`;
  return `
    <fieldset id="paymentCashFields" class="pr-panel"><legend data-i18n="Cash Payment">Cash Payment</legend>
      <div class="pr-grid">
        ${field("paymentCashTendered", "Cash tendered / received", `<input id="paymentCashTendered" name="cashTendered" type="number" min=".01" step=".01" inputmode="decimal" placeholder="0.00">`)}
        ${field("paymentDrawerReference", "Cash drawer / register reference (optional)", `<input id="paymentDrawerReference" name="drawerReference" maxlength="100">`)}
      </div>
      <p class="pr-hint"><span data-i18n="Change due">Change due</span>: <output id="paymentChangeDue">—</output></p>
    </fieldset>
    <fieldset id="paymentCardFields" class="pr-panel" hidden disabled><legend data-i18n="Card Payment">Card Payment</legend>
      ${field("paymentCardholder", "Cardholder name", `<input id="paymentCardholder" name="cardholderName" maxlength="100" autocomplete="off">`)}
      <div class="field"><label for="paymentCardNumber" data-i18n="Card number">Card number</label>
        <div class="pr-input-group"><input id="paymentCardNumber" inputmode="numeric" autocomplete="off" maxlength="23" placeholder="0000 0000 0000 0000">
          <span id="paymentBrandVisa" class="pr-brand">VISA</span><span id="paymentBrandMastercard" class="pr-brand">Mastercard</span></div></div>
      <input id="paymentCardLast4" name="cardLast4" type="hidden">
      <div class="pr-pair">
        ${field("paymentCardExpiry", "Expiry (MM/YY)", `<input id="paymentCardExpiry" inputmode="numeric" autocomplete="off" maxlength="5" pattern="(0[1-9]|1[0-2])/[0-9]{2}" placeholder="MM/YY">`)}
        ${field("paymentCardCvc", "CVC / CVV", `<input id="paymentCardCvc" type="password" inputmode="numeric" autocomplete="off" maxlength="4" pattern="[0-9]{3,4}" placeholder="•••">`)}
      </div>
      <div class="pr-toggle" role="radiogroup" aria-label="Card type" data-i18n-aria-label="Card type">
        ${["Credit", "Debit"].map((type) => `<label><input type="radio" name="cardType" value="${type}" ${type === "Credit" ? "checked" : ""}><span data-i18n="${type}">${type}</span></label>`).join("")}
      </div>
      ${field("paymentAuthReference", "Authorization / terminal ref", `<input id="paymentAuthReference" name="authReference" maxlength="100" autocomplete="off" value="${escapeHTML(paymentSettings().terminal)}" placeholder="Authorization / Terminal Ref # (optional)" data-i18n-placeholder="Authorization / Terminal Ref # (optional)">`)}
      <p class="pr-hint" data-i18n="Only the last 4 digits are saved. Expiry and CVC are never stored, and no card is charged.">Only the last 4 digits are saved. Expiry and CVC are never stored, and no card is charged.</p>
    </fieldset>
    <fieldset id="paymentCryptoFields" class="pr-panel" hidden disabled><legend data-i18n="Crypto Payment">Crypto Payment</legend>
      <div class="pr-toggle pr-coins" role="radiogroup" aria-label="Cryptocurrency" data-i18n-aria-label="Cryptocurrency">
        ${CRYPTO_ASSETS.map(([asset, icon]) => `<label><input type="radio" name="cryptoAsset" value="${asset}" ${asset === "USDT" ? "checked" : ""}><span><b class="pr-coin pr-coin-${asset.toLowerCase()}" aria-hidden="true">${icon}</b>${asset}</span></label>`).join("")}
      </div>
      <div class="pr-grid">
        <div class="field"><label for="paymentCryptoNetwork"><span aria-hidden="true">⛓</span> <span data-i18n="Network">Network</span></label><select id="paymentCryptoNetwork" name="cryptoNetwork"></select></div>
        <div class="field"><label for="paymentCryptoRate" data-i18n="Live exchange rate">Live exchange rate</label>
          <div class="pr-input-group"><input id="paymentCryptoRate" readonly>${iconButton("paymentRateRefresh", "Refresh rate", "↻")}</div></div>
      </div>
      ${field("paymentCryptoAmount", "Crypto amount", `<input id="paymentCryptoAmount" name="cryptoAmount" type="number" min="0" step="any" inputmode="decimal" placeholder="0.00">`)}
      <div class="field"><label for="paymentTransactionHash" data-i18n="Transaction hash">Transaction hash</label>
        <div class="pr-input-group pr-mono"><input id="paymentTransactionHash" name="transactionHash" maxlength="200" autocomplete="off" spellcheck="false">${iconButton("paymentHashCopy", "Copy transaction hash", "⧉")}</div></div>
      <div class="field"><label for="paymentCryptoAddress" data-i18n="Recipient wallet address">Recipient wallet address</label>
        <div class="pr-input-group pr-mono">${iconButton("paymentAddressQR", "Show QR code", "▦")}<input id="paymentCryptoAddress" name="cryptoAddress" maxlength="200" autocomplete="off" spellcheck="false" required>${iconButton("paymentAddressCopy", "Copy wallet address", "⧉")}</div></div>
      <div id="paymentQRCode" class="pr-qr" hidden></div>
      <p class="pr-hint" data-i18n="Verify the currency, network and address. Crypto payments must be completed separately.">Verify the currency, network and address. Crypto payments must be completed separately.</p>
    </fieldset>
    <fieldset id="paymentBankFields" class="pr-panel" hidden disabled><legend data-i18n="Bank Transfer">Bank Transfer</legend>
      <div class="pr-grid">
        ${field("paymentTransferRail", "Transfer rail", `<select id="paymentTransferRail" name="transferRail">${TRANSFER_RAILS.map((rail) => `<option value="${rail}" data-i18n="${rail}">${rail}</option>`).join("")}</select>`)}
        ${field("paymentBankName", "Bank name", `<input id="paymentBankName" name="bankName" maxlength="100" value="${escapeHTML(paymentSettings().bankName)}">`)}
        ${field("paymentBankAccount", "Account / IBAN / Routing", `<input id="paymentBankAccount" name="bankAccount" maxlength="100" autocomplete="off" value="${escapeHTML(paymentSettings().bankAccount)}">`)}
        ${field("paymentBankReference", "Wire / transfer reference number", `<input id="paymentBankReference" name="bankReference" maxlength="100">`)}
        ${field("paymentSettlementDate", "Value / settlement date", `<input id="paymentSettlementDate" name="settlementDate" type="date" value="${now()}">`)}
        ${field("paymentClearingDate", "Actual bank clearing date (if cleared)", `<input id="paymentClearingDate" name="clearingDate" type="date" max="${now()}">`)}
        ${field("paymentTransferStatus", "Transfer status", `<select id="paymentTransferStatus" name="transferStatus">${TRANSFER_STATUSES.map((status) => `<option value="${status}" data-i18n="${status}">${status}</option>`).join("")}</select>`)}
        ${field("paymentBankAttachment", "Transfer slip (optional)", `<input id="paymentBankAttachment" type="file" accept="image/jpeg,image/png,image/webp" capture="environment">`, "pr-full")}
      </div>
      <p class="pr-hint" data-i18n="Only cleared transfers reduce balances. Images are stored locally (JPEG, PNG or WebP, up to 1 MB).">Only cleared transfers reduce balances. Images are stored locally (JPEG, PNG or WebP, up to 1 MB).</p>
    </fieldset>`;
}

function setupPaymentMethodInputs(form, getAmount, getCurrency, onMethodChange) {
  const element = (id) => form.querySelector(`#${id}`);
  const cardNumber = element("paymentCardNumber"), expiry = element("paymentCardExpiry");
  const network = element("paymentCryptoNetwork"), address = element("paymentCryptoAddress");
  const rateField = element("paymentCryptoRate"), cryptoAmount = element("paymentCryptoAmount"), qr = element("paymentQRCode");
  let method = "Cash", asset = "USDT", rate = 0, rateCurrency = "", request = 0, editedAmount = false;

  const updateDerived = () => {
    const amount = getAmount(), tendered = Number(element("paymentCashTendered").value);
    element("paymentChangeDue").textContent = tendered > 0 && amount > 0 && tendered >= amount
      ? money(tendered - amount, getCurrency()) : "—";
    if (method !== "Crypto" || editedAmount) return;
    cryptoAmount.value = rate && amount > 0 ? (amount / rate).toFixed(["BTC", "ETH"].includes(asset) ? 8 : 2) : "";
  };
  const showRate = (value, note = "") => {
    rate = value;
    rateField.value = value ? `1 ${asset} = ${money(value, rateCurrency)} ${rateCurrency}${note}` : uiTranslate("Rate unavailable");
    updateDerived();
  };
  async function loadRate() {
    const current = ++request;
    rateCurrency = getCurrency();
    rate = 0;
    editedAmount = false;
    cryptoAmount.value = "";
    rateField.value = uiTranslate("Loading rate…");
    try {
      if (typeof fetch !== "function") throw new Error("Network requests are unavailable.");
      const response = await fetch(`https://api.coinbase.com/v2/prices/${asset}-${rateCurrency}/spot`, { signal: AbortSignal.timeout(10000) });
      const value = Number((await response.json()).data?.amount);
      if (!response.ok || !(value > 0)) throw new Error("Rate request failed.");
      if (current === request) showRate(value);
    } catch (error) {
      if (current !== request) return;
      console.error("Could not load the crypto rate.", error);
      const par = ["USDT", "USDC"].includes(asset) && rateCurrency === "USD";
      showRate(par ? 1 : 0, par ? ` (${uiTranslate("assumed par")})` : "");
    }
  }
  const showQR = (visible) => {
    const text = address.value.trim();
    qr.hidden = !visible || !text || typeof ZXing === "undefined";
    qr.innerHTML = qr.hidden ? "" : cryptoQRCodeSVG(text);
  };
  const setNetworks = () => {
    network.innerHTML = CRYPTO_NETWORKS[asset].map((name) => `<option value="${name}">${name}</option>`).join("");
    network.value = CRYPTO_NETWORKS[asset][0];
    address.value = walletAddress(asset, network.value);
  };
  network.addEventListener("change", () => { address.value = walletAddress(asset, network.value); showQR(!qr.hidden); });
  const copy = async (input) => {
    if (!input.value.trim()) return;
    try {
      await navigator.clipboard.writeText(input.value.trim());
      toast("Copied to clipboard", "success");
    } catch (error) {
      console.error("Could not copy.", error);
      toast("Could not copy. Select and copy it manually.", "error");
    }
  };
  cardNumber.addEventListener("input", () => {
    const digits = cardNumber.value.replace(/\D/g, "").slice(0, 19);
    cardNumber.value = digits.replace(/(.{4})(?=.)/g, "$1 ");
    element("paymentCardLast4").value = digits.length >= 12 ? digits.slice(-4) : "";
    cardNumber.setCustomValidity(digits && digits.length < 12 ? uiTranslate("Enter a complete card number.") : "");
    element("paymentBrandVisa").setAttribute("data-active", String(digits.startsWith("4")));
    element("paymentBrandMastercard").setAttribute("data-active", String(/^(5[1-5]|2[2-7])/.test(digits)));
  });
  expiry.addEventListener("input", () => {
    const digits = expiry.value.replace(/\D/g, "").slice(0, 4);
    expiry.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
  });
  element("paymentCashTendered").addEventListener("input", updateDerived);
  cryptoAmount.addEventListener("input", () => { editedAmount = cryptoAmount.value !== ""; updateDerived(); });
  element("paymentRateRefresh").addEventListener("click", loadRate);
  element("paymentHashCopy").addEventListener("click", () => copy(element("paymentTransactionHash")));
  element("paymentAddressCopy").addEventListener("click", () => copy(address));
  element("paymentAddressQR").addEventListener("click", () => showQR(qr.hidden));
  address.addEventListener("input", () => showQR(!qr.hidden));
  setNetworks();

  form.addEventListener("change", (event) => {
    const { name, value } = event.target;
    if (name === "cryptoAsset") {
      asset = value;
      setNetworks();
      loadRate();
    }
    if (name === "transferStatus") onMethodChange(method);
    if (name !== "paymentMethod") return;
    method = value;
    for (const [id, entry] of [["paymentCashFields", "Cash"], ["paymentCardFields", "Card"],
      ["paymentCryptoFields", "Crypto"], ["paymentBankFields", "Bank transfer"]]) {
      const fieldset = element(id);
      fieldset.hidden = method !== entry;
      fieldset.disabled = method !== entry;
    }
    if (method === "Crypto") loadRate();
    onMethodChange(method);
  });
  return {
    update() {
      if (method === "Crypto" && rateCurrency !== getCurrency()) loadRate();
      else updateDerived();
    },
    rate: () => rate
  };
}

function renderPaymentReceipts(container) {
  const draftKey = `${activeDBKey}:${typeof AUTH_ACCOUNT_ID === "undefined" ? "" : AUTH_ACCOUNT_ID}`;
  if (paymentReceiptDraft && paymentReceiptDraft.key !== draftKey) paymentReceiptDraft = null;
  const draft = paymentReceiptDraft;
  const availableInvoices = () => DB.invoices.filter((invoice) => invoice.status === "Sent" && invoiceBalanceCents(invoice) > 0);
  const receipts = DB.receipts.filter((receipt) => receipt.kind !== "sale" && receipt.kind !== "return").slice().reverse();
  container.innerHTML = `
    <div class="pr-screen">
    <h2 class="pr-title" data-i18n="Payment Receipt">Payment Receipt</h2>
    <form id="invoicePaymentForm" class="pr-form" data-explicit-save>
      <section class="pr-card" aria-label="Receipt details" data-i18n-aria-label="Receipt details">
        <div class="pr-meta">
          <div class="field"><label for="paymentReceiptNumber" data-i18n="Receipt number">Receipt number</label>
            <input id="paymentReceiptNumber" name="receiptNumber" value="${escapeHTML(nextDocumentNumber("RCT", DB.receipts))}" readonly></div>
          <div class="field"><label for="paymentInvoiceSearch" data-i18n="Invoice number">Invoice number</label>
            <input id="paymentInvoice" name="invoiceId" type="hidden">
            <div class="search-field"><svg class="search-icon" aria-hidden="true" focusable="false"><use href="resource-icons.svg#search"></use></svg><input id="paymentInvoiceSearch" name="invoiceNumber" type="search" required autocomplete="off" placeholder="Search invoice number or customer" data-i18n-placeholder="Search invoice number or customer" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="paymentInvoiceResults" aria-describedby="paymentInvoiceSearchStatus paymentAllocationStatus"></div>
            <div id="paymentInvoiceResults" class="receipt-product-results" role="listbox" aria-label="Matching invoices" data-i18n-aria-label="Matching invoices" hidden></div></div>
          <div class="field"><label for="paymentCustomerSearch" data-i18n="Customer">Customer</label>
            <input id="paymentCustomerAccount" name="customerId" type="hidden">
            <div class="search-field"><svg class="search-icon" aria-hidden="true" focusable="false"><use href="resource-icons.svg#search"></use></svg><input id="paymentCustomerSearch" type="search" autocomplete="off" placeholder="Search customer name or ID" data-i18n-placeholder="Search customer name or ID" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="paymentCustomerResults" aria-describedby="paymentCustomerSearchStatus" required></div>
            <div id="paymentCustomerResults" class="receipt-product-results" role="listbox" aria-label="Search customers" data-i18n-aria-label="Search customers" hidden></div>
            <span id="paymentCustomerSearchStatus" class="muted" role="status"></span></div>
          <div class="field"><label for="invoicePaymentDate" data-i18n="Date">Date</label><input id="invoicePaymentDate" name="date" type="date" value="${now()}" required></div>
        </div>
        <label id="paymentManualChoice" class="payment-manual-choice" hidden><input id="paymentUseManual" type="checkbox"> <span data-i18n="Use this number for an unlinked account payment">Use this number for an unlinked account payment</span></label>
        <span id="paymentInvoiceSearchStatus" class="muted" role="status"></span>
        <span id="paymentAllocationStatus" class="muted" data-i18n="Without a selected invoice, this payment credits the customer account only.">Without a selected invoice, this payment credits the customer account only.</span>
        <div id="paymentFoundInvoice" class="pr-found" hidden><span data-i18n="Invoice found">Invoice found</span><strong id="paymentFoundInvoiceDetails"></strong></div>
      </section>
      <div class="pr-tabs" role="radiogroup" aria-label="Payment method" data-i18n-aria-label="Payment method">
        ${PAYMENT_METHODS.filter(([value]) => paymentEnabled(value)).map(([value, label]) => `<label><input type="radio" name="paymentMethod" value="${value}" ${value === "Cash" ? "checked" : ""} required><span data-i18n="${label}">${label}</span></label>`).join("")}
      </div>
      <section class="pr-card">${paymentMethodPanels()}</section>
      <section class="pr-card pr-footer">
        <div class="pr-totals">
          <div class="field"><label for="paymentInvoicePayable" data-i18n="Amount payable">Amount payable</label><output id="paymentInvoicePayable" class="pr-value">—</output></div>
          <div class="field"><label for="invoicePaymentAmount"><span data-i18n="Paid">Paid</span> <span id="paymentAmountCurrency">(USD)</span></label><input id="invoicePaymentAmount" name="amount" type="number" min=".01" step=".01" inputmode="decimal" required></div>
          <div class="field"><label for="paymentInvoiceBalance" data-i18n="Balance">Balance</label><output id="paymentInvoiceBalance" class="pr-value" aria-live="polite">—</output></div>
          <strong id="paymentSettlementStatus" class="pr-badge" aria-live="polite">—</strong>
        </div>
        <div class="field"><label for="invoicePaymentSignature" data-i18n="Authorized Signature">Authorized Signature</label><input id="invoicePaymentSignature" name="signature" type="text" autocomplete="name" value="${escapeHTML(paymentSignatureDefault())}" placeholder="Type your full name" data-i18n-placeholder="Type your full name" aria-describedby="paymentSignatureHelp" required><span id="paymentSignatureHelp" class="muted" data-i18n="Typed name; not independently verified.">Typed name; not independently verified.</span></div>
        <div class="field"><label for="paymentNotes" data-i18n="Notes">Notes</label><textarea id="paymentNotes" name="notes" rows="2" maxlength="2000"></textarea></div>
        <label class="pr-skip"><input id="paymentSkipPrint" type="checkbox"> <span data-i18n="Skip printing">Skip printing</span></label>
        <div class="pr-actions">
          <button class="btn" type="submit" value="print"><span aria-hidden="true">⎙</span> <span data-i18n="Save and Print">Save and Print</span></button>
          <button class="btn btn-secondary" id="paymentCancel" type="button" data-i18n="Cancel">Cancel</button>
        </div>
      </section>
    </form>
    <section class="pr-card pr-history"><div class="pr-history-header"><h3 data-i18n="Payment Receipt History">Payment Receipt History</h3>${sectionSearchMarkup("paymentHistorySearch", "Search receipts")}</div>
      <div class="table-wrap"><table id="paymentHistoryTable"><thead><tr><th data-i18n="Number">Number</th><th data-i18n="Date">Date</th><th data-i18n="Invoice">Invoice</th><th data-i18n="Customer">Customer</th><th data-i18n="Amount paid">Amount paid</th><th data-i18n="Balance due">Balance due</th><th data-i18n="Actions">Actions</th></tr></thead><tbody>
      ${receipts.map((receipt) => {
        const text = formatPaymentReceipt(receipt);
        const customer = DB.customers.find((entry) => entry.name.trim().toLowerCase() === receipt.customer.trim().toLowerCase());
        const invoice = receipt.invoiceId ? DB.invoices.find((entry) => entry.id === receipt.invoiceId) : null;
        const email = invoice?.customerEmail || customer?.email || "";
        const currency = receipt.currency || invoice?.currency || "USD";
        const balance = receipt.kind !== "invoicePayment" ? "—" : money(isClearedPayment(receipt) ? receipt.balanceDue : receipt.amountPayable, currency);
        return `<tr><td>${escapeHTML(receipt.number)}${isClearedPayment(receipt) ? "" : ` <span class="pr-badge pr-badge-warn" data-i18n="${escapeHTML(receipt.transferStatus)}">${escapeHTML(receipt.transferStatus)}</span>`}</td><td>${escapeHTML(formatDate(receipt.date))}</td><td>${escapeHTML(receipt.invoiceNumber || "—")}</td><td>${escapeHTML(receipt.customer)}</td><td>${money(receipt.amount, currency)}</td><td>${balance}</td><td><div class="receipt-actions">
          ${receipt.transferStatus === "Pending Verification" ? [["Cleared", "Mark cleared"], ["Failed / Returned", "Mark failed"]].map(([status, label]) => `<button type="button" class="btn btn-secondary btn-sm" data-transfer-status="${status}" data-transfer-id="${escapeHTML(receipt.id)}" data-i18n="${label}">${label}</button>`).join("") : ""}
          ${receipt.paymentMethod === "Bank transfer" && isClearedPayment(receipt) ? `<button type="button" class="btn btn-secondary btn-sm" data-review-clearing="${escapeHTML(receipt.id)}" data-i18n="Review clearing date">Review clearing date</button>` : ""}
          <button type="button" class="btn btn-secondary btn-sm" data-print-payment="${escapeHTML(receipt.id)}" data-i18n="Print / Save as PDF">Print / Save as PDF</button>
          ${receipt.attachment && validReceiptAttachment(receipt.attachment) ? `<a class="btn btn-secondary btn-sm" href="${escapeHTML(receipt.attachment)}" download="receipt-attachment" data-i18n="Download attachment">Download attachment</a>` : ""}
          <a class="btn btn-secondary btn-sm" target="_blank" rel="noopener noreferrer" href="https://wa.me/?text=${encodeURIComponent(text)}" data-i18n="WhatsApp">WhatsApp</a>
          <a class="btn btn-secondary btn-sm" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Receipt ${receipt.number}`)}&amp;body=${encodeURIComponent(text)}" data-i18n="Email">Email</a></div></td></tr>`;
      }).join("") || `<tr><td colspan="7" class="empty" data-i18n="No payment receipts yet">No payment receipts yet</td></tr>`}</tbody></table></div><p id="paymentHistoryNoMatches" class="empty" data-i18n="No matching records" hidden>No matching records</p>
    </section></div><div id="paymentReceiptPrint" class="payment-receipt-print"></div>`;

  bindSectionSearch(document.getElementById("paymentHistorySearch"), container.querySelectorAll?.("#paymentHistoryTable tbody tr") || [], document.getElementById("paymentHistoryNoMatches"));
  bindPaymentReceiptHistory(container);
  if (draft) {
    document.getElementById("invoicePaymentForm").replaceWith(draft.form);
    draft.refresh();
    return;
  }
  const form = document.getElementById("invoicePaymentForm");
  const select = document.getElementById("paymentInvoice");
  const search = document.getElementById("paymentInvoiceSearch");
  const results = document.getElementById("paymentInvoiceResults");
  const manualChoice = document.getElementById("paymentManualChoice");
  const useManual = document.getElementById("paymentUseManual");
  const customerSelect = document.getElementById("paymentCustomerAccount");
  const customerSearch = document.getElementById("paymentCustomerSearch");
  const customerResults = document.getElementById("paymentCustomerResults");
  const amount = document.getElementById("invoicePaymentAmount");
  const transferStatus = document.getElementById("paymentTransferStatus");
  let prefilled = "";
  let method = "Cash";
  let activeCustomerIndex = -1;
  let displayedCustomers = [];
  let restoringCustomerFocus = false;
  let activeInvoiceIndex = -1;
  let displayedInvoices = [];
  const methodInputs = setupPaymentMethodInputs(form, () => Number(amount.value),
    () => DB.invoices.find((entry) => entry.id === select.value)?.currency || "USD",
    (value) => { method = value; update(); });
  const sameCustomer = (customer, invoice) => customer && invoice &&
    customer.name.trim().toLowerCase() === invoice.customer.trim().toLowerCase();
  const matchingCustomers = () => {
    const term = customerSearch.value.trim().toLowerCase();
    return DB.customers.filter((customer) => [customer.name, customer.id].some((value) => value.toLowerCase().includes(term)));
  };
  const closeCustomerResults = () => {
    customerResults.hidden = true;
    customerSearch.setAttribute("aria-expanded", "false");
    customerSearch.removeAttribute("aria-activedescendant");
    activeCustomerIndex = -1;
  };
  const refreshCustomers = (showAll = false) => {
    const matching = showAll ? DB.customers : matchingCustomers();
    displayedCustomers = matching;
    customerResults.innerHTML = matching.map((customer, index) =>
      `<button type="button" role="option" id="paymentCustomerOption${index}" aria-selected="false" tabindex="-1" data-customer-result="${escapeHTML(customer.id)}">${escapeHTML(customer.name)} — ${escapeHTML(customer.id)}</button>`).join("");
    customerResults.hidden = !matching.length;
    customerSearch.setAttribute("aria-expanded", String(!customerResults.hidden));
    customerSearch.removeAttribute("aria-activedescendant");
    activeCustomerIndex = -1;
    document.getElementById("paymentCustomerSearchStatus").textContent = !matching.length ? uiTranslate("No customers found") : "";
  };
  const setCustomer = (customer) => {
    customerSelect.value = customer?.id || "";
    customerSearch.value = customer ? `${customer.name} — ${customer.id}` : "";
    customerSearch.setCustomValidity(customer ? "" : uiTranslate("Select customer"));
    document.getElementById("paymentCustomerSearchStatus").textContent = "";
    closeCustomerResults();
  };
  const closeInvoiceResults = () => {
    results.hidden = true;
    search.setAttribute("aria-expanded", "false");
    search.removeAttribute("aria-activedescendant");
    activeInvoiceIndex = -1;
  };
  const refreshInvoices = () => {
    const term = search.value.trim().toLowerCase();
    const matching = term ? availableInvoices().filter((invoice) =>
      [invoice.number, invoice.customer].some((value) => value.toLowerCase().includes(term))) : [];
    const exact = matching.find((invoice) => invoice.number.trim().toLowerCase() === term);
    if (exact && matching.length === 1) { chooseInvoice(exact); return; }
    select.value = "";
    useManual.checked = false;
    manualChoice.hidden = !matching.length;
    displayedInvoices = matching;
    results.innerHTML = matching.map((invoice, index) =>
      `<button type="button" role="option" id="paymentInvoiceOption${index}" aria-selected="false" tabindex="-1" data-invoice-result="${escapeHTML(invoice.id)}">${escapeHTML(invoice.number)} — ${escapeHTML(invoice.customer)}</button>`).join("");
    results.hidden = !matching.length;
    search.setAttribute("aria-expanded", String(!results.hidden));
    search.removeAttribute("aria-activedescendant");
    activeInvoiceIndex = -1;
    const unavailable = term && DB.invoices.some((invoice) => invoice.number.trim().toLowerCase() === term);
    document.getElementById("paymentInvoiceSearchStatus").textContent = unavailable
      ? uiTranslate("Invoice is not available for payment.") : term && !matching.length ? uiTranslate("Not found") : "";
    update();
  };
  const update = () => {
    const invoice = DB.invoices.find((entry) => entry.id === select.value && entry.status === "Sent");
    const payable = invoice ? invoiceBalanceCents(invoice) : 0;
    const found = document.getElementById("paymentFoundInvoice");
    found.hidden = !invoice;
    document.getElementById("paymentFoundInvoiceDetails").textContent = invoice
      ? `${invoice.number} — ${invoice.customer} — ${formatDate(invoice.date)} — ${money(invoice.total, invoice.currency)}` : "";
    const knownInvoice = DB.invoices.some((entry) => entry.number.trim().toLowerCase() === search.value.trim().toLowerCase());
    document.getElementById("paymentAllocationStatus").textContent = uiTranslate(invoice
      ? "Payment will be allocated to this invoice."
      : knownInvoice ? "Select a matching unpaid invoice and its customer before saving."
        : "Without a selected invoice, this payment credits the customer account only.");
    document.getElementById("paymentInvoicePayable").textContent = invoice ? money(payable / 100, invoice.currency) : "—";
    document.getElementById("paymentAmountCurrency").textContent = `(${invoice?.currency || "USD"})`;
    const paid = Number(amount.value), paidCents = Math.round(paid * 100);
    const validPaid = Number.isFinite(paid) && paid >= 0 && Number.isSafeInteger(paidCents) &&
      Math.abs(paid * 100 - paidCents) <= 1e-7 && paidCents <= payable;
    const uncleared = method === "Bank transfer" && transferStatus.value && transferStatus.value !== "Cleared"
      ? transferStatus.value : "";
    const applied = uncleared ? 0 : paidCents;
    document.getElementById("paymentInvoiceBalance").textContent = invoice && validPaid
      ? money((payable - applied) / 100, invoice.currency) : "—";
    const badge = document.getElementById("paymentSettlementStatus");
    badge.textContent = uncleared ? uiTranslate(uncleared) : invoice && validPaid
      ? uiTranslate(applied === payable ? "Paid in Full" : applied > 0 ? "Partial Payment" : "Unpaid") : "—";
    badge.className = uncleared || (invoice && validPaid && applied < payable) ? "pr-badge pr-badge-warn" : "pr-badge";
    amount.max = invoice ? (payable / 100).toFixed(2) : "";
    methodInputs.update();
  };
  const chooseInvoice = (invoice) => {
    search.value = invoice.number;
    select.value = invoice.id;
    closeInvoiceResults();
    results.innerHTML = "";
    manualChoice.hidden = true;
    useManual.checked = false;
    document.getElementById("paymentInvoiceSearchStatus").textContent = uiTranslate("Invoice found");
    setCustomer(DB.customers.find((entry) => sameCustomer(entry, invoice)));
    if (!amount.value || amount.value === prefilled) {
      prefilled = (invoiceBalanceCents(invoice) / 100).toFixed(2);
      amount.value = prefilled;
    }
    update();
  };
  search.addEventListener("input", () => {
    refreshInvoices();
  });
  search.addEventListener("focus", () => {
    if (!select.value && search.value.trim()) refreshInvoices();
  });
  search.addEventListener("click", () => {
    if (results.hidden && !select.value && search.value.trim()) refreshInvoices();
  });
  results.addEventListener("mousedown", (event) => event.preventDefault());
  results.addEventListener("click", (event) => {
    const button = event.target.closest("[data-invoice-result]");
    const invoice = button && availableInvoices().find((entry) => entry.id === button.dataset.invoiceResult);
    if (invoice) { chooseInvoice(invoice); search.focus(); }
    else if (button) refreshInvoices();
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !results.hidden) {
      closeInvoiceResults(); event.preventDefault(); event.stopPropagation();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !results.hidden) {
      event.preventDefault();
      const options = results.querySelectorAll('[role="option"]');
      if (!options.length) return;
      activeInvoiceIndex = event.key === "ArrowDown"
        ? (activeInvoiceIndex + 1) % options.length
        : (activeInvoiceIndex <= 0 ? options.length - 1 : activeInvoiceIndex - 1);
      options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeInvoiceIndex)));
      const active = options[activeInvoiceIndex];
      search.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !results.hidden && !event.isComposing && event.keyCode !== 229 &&
      !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      const candidate = displayedInvoices[activeInvoiceIndex >= 0 ? activeInvoiceIndex : displayedInvoices.length === 1 ? 0 : -1];
      const invoice = candidate && availableInvoices().find((entry) => entry.id === candidate.id);
      if (invoice) chooseInvoice(invoice);
      else if (candidate) refreshInvoices();
    }
  });
  search.addEventListener("blur", closeInvoiceResults);
  customerSearch.addEventListener("input", () => {
    customerSelect.value = "";
    customerSearch.setCustomValidity(uiTranslate("Select customer"));
    refreshCustomers();
    const invoice = availableInvoices().find((entry) => entry.id === select.value);
    if (invoice && !sameCustomer(DB.customers.find((entry) => entry.id === customerSelect.value), invoice)) select.value = "";
    update();
  });
  const chooseCustomer = (customer) => {
    setCustomer(customer);
    const invoice = availableInvoices().find((entry) => entry.id === select.value);
    if (invoice && !sameCustomer(customer, invoice)) select.value = "";
    const exact = availableInvoices().find((entry) => entry.number.trim().toLowerCase() === search.value.trim().toLowerCase());
    if (exact && sameCustomer(customer, exact)) chooseInvoice(exact);
    else update();
  };
  customerSearch.addEventListener("focus", () => {
    if (restoringCustomerFocus) return;
    if (customerSelect.value) customerSearch.select();
    refreshCustomers(Boolean(customerSelect.value));
  });
  customerSearch.addEventListener("click", () => {
    if (customerResults.hidden) refreshCustomers(Boolean(customerSelect.value));
  });
  customerSearch.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !customerResults.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeCustomerResults();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (customerResults.hidden) refreshCustomers(Boolean(customerSelect.value));
      const options = customerResults.querySelectorAll('[role="option"]');
      if (!options.length) return;
      activeCustomerIndex = event.key === "ArrowDown"
        ? (activeCustomerIndex + 1) % options.length
        : (activeCustomerIndex <= 0 ? options.length - 1 : activeCustomerIndex - 1);
      options.forEach((option, index) => option.setAttribute("aria-selected", String(index === activeCustomerIndex)));
      const active = options[activeCustomerIndex];
      customerSearch.setAttribute("aria-activedescendant", active.id);
      active.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && !event.repeat &&
      !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      event.preventDefault();
      const customer = customerResults.hidden ? null :
        displayedCustomers[activeCustomerIndex >= 0 ? activeCustomerIndex : displayedCustomers.length === 1 ? 0 : -1];
      if (customer) chooseCustomer(customer);
    }
  });
  customerResults.addEventListener("mousedown", (event) => event.preventDefault());
  customerResults.addEventListener("click", (event) => {
    const button = event.target.closest("[data-customer-result]");
    const customer = button && DB.customers.find((entry) => entry.id === button.dataset.customerResult);
    if (customer) {
      chooseCustomer(customer);
      restoringCustomerFocus = true;
      customerSearch.focus();
      restoringCustomerFocus = false;
    }
  });
  customerSearch.addEventListener("blur", () => {
    closeCustomerResults();
  });
  amount.addEventListener("input", update);
  document.getElementById("paymentCancel").addEventListener("click", () => {
    paymentReceiptDraft = null;
    navigate("paymentreceipts");
  });
  let saving = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (saving || !form.reportValidity()) return;
    if (!select.value && !manualChoice.hidden && !useManual.checked) {
      toast("Choose a matching invoice or confirm an unlinked account payment.", "error");
      return;
    }
    const data = Object.fromEntries(new FormData(form));
    if (data.paymentMethod === "Crypto") data.cryptoRate = methodInputs.rate();
    const file = data.paymentMethod === "Bank transfer" ? document.getElementById("paymentBankAttachment").files?.[0] : null;
    const shouldPrint = event.submitter?.value === "print" && !document.getElementById("paymentSkipPrint").checked;
    saving = true;
    if (file) {
      form.inert = true;
      readPaymentAttachment(file).then((attachment) => {
        if (document.getElementById("invoicePaymentForm") !== form || paymentReceiptDraft?.key !== draftKey) {
          toast("Receipt was not saved. Return to the form and save again.", "error");
          return;
        }
        savePayment({ ...data, attachment }, shouldPrint);
      })
        .catch((error) => toast(`Receipt could not be saved: ${error.message}`, "error"))
        .finally(() => { saving = false; form.inert = false; });
    } else {
      try { savePayment(data, shouldPrint); } finally { saving = false; }
    }
  });
  function savePayment(data, shouldPrint) {
    const nextNumber = nextDocumentNumber("RCT", DB.receipts);
    if (data.receiptNumber !== nextNumber) {
      document.getElementById("paymentReceiptNumber").value = nextNumber;
      toast("Receipt number changed. Review it and save again.", "error");
      return;
    }
    const previous = JSON.parse(JSON.stringify(DB));
    let receipt;
    try {
      receipt = createInvoicePayment(data);
      DB.receipts.push(receipt);
      if (receipt.balanceDue === 0 && isClearedPayment(receipt)) DB.invoices.find((invoice) => invoice.id === receipt.invoiceId).status = "Paid";
      saveDB();
    } catch (error) {
      DB = previous;
      toast(`Receipt could not be saved: ${error.message}`, "error");
      return;
    }
    paymentReceiptDraft = null;
    if (shouldPrint) {
      try { printPaymentReceipt(receipt); }
      catch (error) {
        console.error("Could not print payment receipt.", error);
        toast("Receipt saved, but printing failed.", "error");
        navigate("paymentreceipts");
        return;
      }
    }
    navigate("paymentreceipts");
    toast("Receipt saved", "success");
  }
  paymentReceiptDraft = {
    key: draftKey,
    form,
    refresh() {
      const customer = DB.customers.find((entry) => entry.id === customerSelect.value);
      const invoice = availableInvoices().find((entry) => entry.id === select.value);
      if (select.value && (!invoice || !sameCustomer(customer, invoice) ||
          invoice.number.trim().toLowerCase() !== search.value.trim().toLowerCase())) select.value = "";
      customerSearch.setCustomValidity(customer ? "" : uiTranslate("Select customer"));
      closeInvoiceResults();
      closeCustomerResults();
      update();
    }
  };
}

function bindPaymentReceiptHistory(container) {
  container.querySelectorAll("[data-transfer-status]").forEach((button) => button.addEventListener("click", () => {
    if (button.dataset.transferStatus === "Cleared") askTransferClearingDate(button.dataset.transferId);
    else if (updateTransferStatus(button.dataset.transferId, button.dataset.transferStatus)) navigate("paymentreceipts");
  }));
  container.querySelectorAll("[data-review-clearing]").forEach((button) => button.addEventListener("click", () => askTransferClearingDate(button.dataset.reviewClearing, true)));
  container.querySelectorAll("[data-print-payment]").forEach((button) => button.addEventListener("click", () => {
    const receipt = DB.receipts.find((entry) => entry.kind !== "sale" && entry.kind !== "return" && entry.id === button.dataset.printPayment);
    if (!receipt) { toast("Receipt not found.", "error"); return; }
    try { printPaymentReceipt(receipt); }
    catch (error) { console.error("Could not print payment receipt.", error); toast("Could not print receipt.", "error"); }
  }));
}
