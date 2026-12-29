const ROLE_PERMISSIONS = [
  ["Administrator", "Everything, including settings, staff accounts and end of day"],
  ["Cashier", "Cash sales and customer accounts"],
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

const RATING_KEY = "trovox-rating";
const SOCIAL_LINKS = [
  ["Follow Trovox on X", "https://x.com/Trovox0", '<path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-5-7.5L5.4 22H2.2l7.2-8.3L1.8 2h6.5l4.5 6.8L18.9 2zm-1.1 18h1.7L7.3 3.9H5.4L17.8 20z"/>'],
  ["Follow Trovox on Instagram", "https://www.instagram.com/Trovox0/", '<path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm5.4-3a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4z"/>']
];

function loadRating() {
  try {
    const rating = Number(localStorage.getItem(RATING_KEY));
    return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 0;
  } catch (error) {
    console.error("Could not load rating.", error);
    return 0;
  }
}

function renderSettings(container) {
  if (AUTH_ROLE !== "admin") return;
  const settings = validateSettings(DB.settings || {});
  const { taxRules } = settings;
  const rating = loadRating();
  const text = (value) => `<span data-i18n="${value}">${value}</span>`;
  const panel = (title, body) => `<section class="panel"><div class="panel-header"><h2>${text(title)}</h2></div><div class="panel-body">${body}</div></section>`;
  const table = (headings, rows, empty) => `<div class="table-wrap"><table class="settings-table"><thead><tr>${headings.map((heading) => `<th>${heading ? text(heading) : ""}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headings.length}" class="empty">${text(empty)}</td></tr>`}</tbody></table></div>`;
  const input = (id, label, value, attributes = 'maxlength="200"') => `<div class="field"><label for="${id}">${text(label)}</label><input id="${id}" name="${id}" value="${escapeHTML(value)}" ${attributes}></div>`;
  const select = (id, label, selected) => `<div class="field"><label for="${id}">${text(label)}</label><select id="${id}" name="${id}"><option value="" data-i18n="No tax">No tax</option>${taxRules.map((rule) => `<option value="${escapeHTML(rule.id)}" ${rule.id === selected ? "selected" : ""}>${escapeHTML(rule.name)} (${rule.rate}%)</option>`).join("")}</select></div>`;

  container.innerHTML = `<div class="settings-page">
    ${panel("Daily Reports", `<div class="field"><label for="dailyReportSearch" data-i18n="Search reports">Search reports</label>
      <input id="dailyReportSearch" type="search" placeholder="Search reports" data-i18n-placeholder="Search reports" autocomplete="off"></div>
      <div id="dailyReportList"></div>
      <p class="muted" data-i18n="Save an End of Day report to find it here. Reports are stored in this browser.">Save an End of Day report to find it here. Reports are stored in this browser.</p>`)}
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
      <p class="muted">${text("New sales prices include tax. Purchase tax is added to the price. Saved documents keep their original tax calculation.")}</p>`)}
    ${panel("Connect & Rate", `<div class="settings-social">${SOCIAL_LINKS.map(([label, url, icon], index) => `<a class="btn btn-secondary btn-sm" data-brand="${index === 0 ? "x" : "instagram"}" href="${url}" target="_blank" rel="noopener noreferrer" aria-label="${label}" data-i18n-aria-label="${label}" title="${label}" data-i18n-title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg></a>`).join("")}</div>
      <p id="ratingLabel">${text("Rate Trovox")}</p>
      <div class="settings-stars" role="group" aria-labelledby="ratingLabel">${[1, 2, 3, 4, 5].map((value) => `<button type="button" data-rating="${value}" class="${value <= rating ? "selected" : ""}" aria-pressed="${value === rating}" aria-label="${value} / 5">★</button>`).join("")}</div>
      <p class="muted" id="ratingThanks" role="status">${rating ? text("Thank you for your rating!") : ""}</p>
      <p class="muted">${text("Your rating is saved in this browser only.")}</p>`)}
  </div>`;

  const rerender = () => renderSettings(container);
  const element = (id) => container.querySelector(`#${id}`);
  const searchReports = element("dailyReportSearch");
  const listReports = () => {
    const query = searchReports.value.trim().toLowerCase();
    const reports = (DB.dailyReports || []).slice().sort((a, b) =>
      b.date.localeCompare(a.date) || (a.currency || "USD").localeCompare(b.currency || "USD"))
      .filter((report) => `${report.date} ${report.currency || "USD"}`.toLowerCase().includes(query));
    element("dailyReportList").innerHTML = table(["Date", "Currency", ""], reports.map((report) =>
      `<tr><td>${escapeHTML(report.date)}</td><td>${escapeHTML(report.currency || "USD")}</td><td class="text-right"><button type="button" class="btn btn-secondary btn-sm" data-report-date="${escapeHTML(report.date)}" data-report-currency="${escapeHTML(report.currency || "USD")}" data-i18n="View">View</button></td></tr>`
    ).join(""), query ? "No matching reports" : "No saved reports");
    container.querySelectorAll("[data-report-date]").forEach((button) => button.addEventListener("click", () =>
      openEndOfDay(button.dataset.reportDate, { currency: button.dataset.reportCurrency })));
  };
  searchReports.addEventListener("input", listReports);
  listReports();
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
  container.querySelectorAll("[data-rating]").forEach((button) => button.addEventListener("click", () => {
    const value = Number(button.dataset.rating);
    try {
      localStorage.setItem(RATING_KEY, String(value));
    } catch (error) {
      console.error("Could not save rating.", error);
      toast("Could not save your rating.", "error");
      return;
    }
    rerender();
    container.querySelector(`[data-rating="${value}"]`).focus();
  }));
}
