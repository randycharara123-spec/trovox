const ROLE_PERMISSIONS = [
  ["Administrator", "Everything, including settings, staff accounts and end of day"],
  ["Cashier", "Cash sales, invoices, payment receipts and customer accounts"],
  ["Warehouse Keeper", "Warehouse stock and the product catalogue"]
];

// Applies one change to the settings and rolls back if it cannot be saved.
function changeSettings(change, message = "Settings saved") {
  const previous = JSON.parse(JSON.stringify(DB));
  try {
    DB.settings = validateSettings(DB.settings || {});
    change(DB.settings);
    saveDB();
  } catch (error) {
    DB = previous;
    console.error("Could not save settings.", error);
    toast(error.message, "error");
    return false;
  }
  toast(message, "success");
  return true;
}

function saveOpeningBalances(date, stock, balances) {
  if (DB.settings?.liveDate) throw new Error("Opening balances are locked because live operations have started.");
  if (!date) throw new Error("Choose an opening date.");
  const previous = JSON.parse(JSON.stringify(DB));
  try {
    for (const { productId, location, quantity } of stock) {
      const product = DB.products.find((item) => item.id === productId);
      if (product && productStockAt(product, location) !== quantity) {
        recordStockMovement(product, "Adjustment", quantity, date, location);
      }
    }
    for (const { customerId, amount } of balances) {
      const customer = DB.customers.find((item) => item.id === customerId);
      if (!customer) throw new Error("Customer not found.");
      if (!Number.isFinite(amount) || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-7) {
        throw new Error("Enter balances with at most two decimal places.");
      }
      if (amount) Object.assign(customer, { openingBalance: amount, openingDate: date });
      else { delete customer.openingBalance; delete customer.openingDate; }
    }
    saveDB();
  } catch (error) {
    DB = previous;
    throw error;
  }
}

function renderSettings(container) {
  if (AUTH_ROLE !== "admin") return;
  const settings = validateSettings(DB.settings || {});
  const { payments, taxRules, liveDate } = settings;
  const text = (value) => `<span data-i18n="${value}">${value}</span>`;
  const panel = (title, body) => `<section class="panel"><div class="panel-header"><h2>${text(title)}</h2></div><div class="panel-body">${body}</div></section>`;
  const table = (headings, rows, empty) => `<div class="table-wrap"><table class="settings-table"><thead><tr>${headings.map((heading) => `<th>${heading ? text(heading) : ""}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headings.length}" class="empty">${text(empty)}</td></tr>`}</tbody></table></div>`;
  const input = (id, label, value, attributes = 'maxlength="200"') => `<div class="field"><label for="${id}">${text(label)}</label><input id="${id}" name="${id}" value="${escapeHTML(value)}" ${attributes}></div>`;
  const select = (id, label, selected) => `<div class="field"><label for="${id}">${text(label)}</label><select id="${id}" name="${id}"><option value="" data-i18n="No tax">No tax</option>${taxRules.map((rule) => `<option value="${escapeHTML(rule.id)}" ${rule.id === selected ? "selected" : ""}>${escapeHTML(rule.name)} (${rule.rate}%)</option>`).join("")}</select></div>`;
  const wallets = Object.entries(CRYPTO_NETWORKS).flatMap(([asset, networks]) => networks.map((network) => ({ key: `${asset}|${network}`, label: `${asset} · ${network}` })));
  const locked = liveDate ? "disabled" : "";

  container.innerHTML = `<div class="settings-page">
    ${panel("Roles and permissions", `${table(["Role", "Permissions"], ROLE_PERMISSIONS.map(([role, access]) => `<tr><td>${text(role)}</td><td>${text(access)}</td></tr>`).join(""))}
      <p class="muted">${text("Accounts are local to this browser and roles restrict the interface, not access to browser data.")}</p>
      <button type="button" class="btn btn-sm" id="manageStaff" data-i18n="Manage staff accounts">Manage staff accounts</button>`)}
    ${panel("Tax rules", `${table(["Name", "Rate (%)", ""], taxRules.map((rule) => `<tr><td>${escapeHTML(rule.name)}</td><td>${rule.rate}</td><td class="text-right"><button type="button" class="btn btn-secondary btn-sm" data-remove-tax="${escapeHTML(rule.id)}" data-i18n="Remove">Remove</button></td></tr>`).join(""), "No tax rules yet")}
      <form id="taxRuleForm" class="form-grid" data-explicit-save>
        ${input("taxName", "Tax name", "", 'maxlength="60" required')}
        ${input("taxValue", "Rate (%)", "", 'type="number" min="0" max="100" step=".01" required')}
        <div class="field full"><div><button class="btn btn-sm" type="submit" data-i18n="Add tax rule">Add tax rule</button></div></div>
      </form>
      <div class="form-grid">${select("salesTaxId", "Default sales tax", settings.salesTaxId)}${select("purchaseTaxId", "Default purchase tax", settings.purchaseTaxId)}</div>
      <p class="muted">${text("Default rates are calculated automatically on new sales and purchases. Saved documents keep their own rate.")}</p>`)}
    ${panel("Payment methods", `<form id="paymentSettingsForm" class="form-grid" data-explicit-save>
      <div class="field full settings-methods"><label><input type="checkbox" checked disabled> ${text("Cash")}</label>
        ${OPTIONAL_PAYMENT_METHODS.map((method) => `<label><input type="checkbox" name="method" value="${method}" ${payments.disabled.includes(method) ? "" : "checked"}> ${text(method)}</label>`).join("")}</div>
      ${input("terminal", "POS card terminal", payments.terminal)}
      ${input("bankName", "Bank name", payments.bankName)}
      ${input("bankAccount", "Account / IBAN / Routing", payments.bankAccount)}
      ${wallets.map((wallet, index) => `<div class="field"><label for="wallet${index}">${escapeHTML(wallet.label)} <span data-i18n="wallet">wallet</span></label><input id="wallet${index}" data-wallet="${escapeHTML(wallet.key)}" value="${escapeHTML(payments.wallets[wallet.key] || "")}" maxlength="200" autocomplete="off" spellcheck="false"></div>`).join("")}
      <p class="muted field full">${text("Linked details are filled in on payment screens. Trovox does not connect to terminals, banks or wallets to move money.")}</p>
      <div class="field full"><div><button class="btn btn-sm" type="submit" data-i18n="Save payment settings">Save payment settings</button></div></div>
    </form>`)}
    ${panel("Opening balances", `${liveDate ? `<p><strong>${text("Live operations started")}</strong> ${formatDate(liveDate)}. ${text("Opening balances are locked.")}</p>` : `<p class="muted">${text("Enter counted stock and what each customer owes before starting. Use a negative amount for customer credit.")}</p>`}
      <form id="openingForm" data-explicit-save>
        <div class="form-grid">${input("openingDate", "Opening date", liveDate || now(), `type="date" required ${locked}`)}</div>
        ${table(["Product", "Store", "Warehouse"], DB.products.map((product) => `<tr><td>${escapeHTML(product.name)}</td>${PRODUCT_LOCATIONS.map((location) => `<td><input type="number" min="0" step="1" required ${locked} data-stock="${escapeHTML(product.id)}" data-location="${location}" value="${productStockAt(product, location)}" aria-label="${escapeHTML(`${product.name} — ${location}`)}"></td>`).join("")}</tr>`).join(""), "No products yet")}
        ${table(["Customer", "Opening balance (USD)"], DB.customers.map((customer) => `<tr><td>${escapeHTML(customer.name)}</td><td><input type="number" step=".01" ${locked} data-balance="${escapeHTML(customer.id)}" value="${customer.openingBalance || 0}" aria-label="${escapeHTML(customer.name)}"></td></tr>`).join(""), "No customers yet")}
        ${liveDate ? "" : `<div class="settings-actions"><button class="btn btn-secondary" type="submit" data-i18n="Save opening balances">Save opening balances</button><button class="btn" type="button" id="startLive" data-i18n="Start live operations">Start live operations</button></div>`}
      </form>`)}
  </div>`;

  const rerender = () => renderSettings(container);
  const element = (id) => container.querySelector(`#${id}`);
  element("manageStaff").addEventListener("click", () => navigate("profile"));
  element("taxRuleForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = element("taxName").value.trim(), rate = Number(element("taxValue").value);
    if (changeSettings((next) => next.taxRules.push({ id: uid("TAX"), name, rate }), "Tax rule added")) rerender();
  });
  container.querySelectorAll("[data-remove-tax]").forEach((button) => button.addEventListener("click", () => {
    const id = button.dataset.removeTax;
    if (changeSettings((next) => {
      next.taxRules = next.taxRules.filter((rule) => rule.id !== id);
      if (next.salesTaxId === id) next.salesTaxId = "";
      if (next.purchaseTaxId === id) next.purchaseTaxId = "";
    }, "Tax rule removed")) rerender();
  }));
  ["salesTaxId", "purchaseTaxId"].forEach((key) => element(key).addEventListener("change", (event) => {
    if (!changeSettings((next) => { next[key] = event.target.value; })) rerender();
  }));
  element("paymentSettingsForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target;
    changeSettings((next) => {
      next.payments = {
        disabled: [...form.querySelectorAll('[name="method"]:not(:checked)')].map((box) => box.value),
        terminal: element("terminal").value, bankName: element("bankName").value, bankAccount: element("bankAccount").value,
        wallets: Object.fromEntries([...form.querySelectorAll("[data-wallet]")].filter((field) => field.value.trim())
          .map((field) => [field.dataset.wallet, field.value]))
      };
    });
  });
  const form = element("openingForm");
  const save = () => {
    if (!form.reportValidity()) return false;
    try {
      saveOpeningBalances(element("openingDate").value,
        [...form.querySelectorAll("[data-stock]")].map((field) => ({ productId: field.dataset.stock, location: field.dataset.location, quantity: Number(field.value) })),
        [...form.querySelectorAll("[data-balance]")].map((field) => ({ customerId: field.dataset.balance, amount: Number(field.value) || 0 })));
    } catch (error) {
      console.error("Could not save opening balances.", error);
      toast(error.message, "error");
      return false;
    }
    return true;
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (save()) { toast("Opening balances saved", "success"); rerender(); }
  });
  element("startLive")?.addEventListener("click", () => {
    if (!confirm(uiTranslate("Start live operations? Opening balances will be locked."))) return;
    const date = element("openingDate").value;
    if (save() && changeSettings((next) => { next.liveDate = date; }, "Live operations started")) rerender();
  });
}
