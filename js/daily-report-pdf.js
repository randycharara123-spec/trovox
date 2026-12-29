function dailyReportPdfLines(report, countedCash, saved) {
  const currency = report.currency || "USD";
  const label = (key) => uiTranslate(key);
  const amount = (value) => money(value, currency);
  const line = (key, value) => `${label(key)}: ${value}`;
  const lines = [
    label("End of Day"),
    line("Date", report.date),
    line("Currency", currency),
    label(saved ? "Saved snapshot" : "Current summary")
  ];
  if (!report.currency && saved) lines.push(label("Legacy snapshot: amounts may combine currencies."));
  lines.push("", `${label("Category")} | ${label("Count")} | ${label("Cash")} | ${label("Total")}`);
  for (const category of report.categories) {
    lines.push(`${label(category.key)} | ${category.count} | ${category.cash > 0 ? "+" : category.cash < 0 ? "-" : "—"} | ${amount(category.total)}`);
  }
  lines.push("", line("Expected cash in drawer", amount(report.expectedCash)));
  lines.push(line("Physical cash counted", countedCash === null ? "—" : amount(countedCash)));
  const difference = countedCash === null ? null : eodDiscrepancy(countedCash, report.expectedCash);
  const discrepancy = difference === null ? "—" : difference === 0 ? label("Balanced") :
    uiTranslate(difference > 0 ? "Over by {{amount}}" : "Short by {{amount}}", { amount: amount(Math.abs(difference)) });
  lines.push(line("Discrepancy", discrepancy));
  lines.push(line("Settlement status", label(saved && countedCash !== null ? "Settled" : "Not settled")));
  if (report.profit) {
    lines.push("", label("Daily financial result"));
    lines.push(line("Net sales", amount(report.profit.netSales)));
    lines.push(line("Cost of goods sold", amount(-report.profit.costOfGoods)));
    lines.push(line("Expenses", amount(-report.profit.expenses)));
    lines.push(line("Net profit (estimated)", report.profitUnavailable ?
      label("Unavailable: cost currency missing or mismatched") : amount(report.profit.netProfit)));
  }
  lines.push("", label("Totals are shown per currency without conversion. Profit excludes costs with no matching currency and may be incomplete. Purchases, expenses and POS sales are recorded in USD."));
  return lines;
}

function downloadDailyReportPdf(report, countedCash, saved) {
  if (!window.jspdf?.jsPDF) throw new Error("PDF library is unavailable.");
  const pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("PDF rendering is unavailable.");
  const margin = 72, lineHeight = 38, maxWidth = canvas.width - 2 * margin;
  let y = margin, page = 0;
  const startPage = () => {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = "26px sans-serif";
    context.textBaseline = "top";
    context.direction = document.documentElement.dir === "rtl" ? "rtl" : "ltr";
    y = margin;
  };
  const finishPage = () => {
    if (page++) pdf.addPage();
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.94), "JPEG", 0, 0, 210, 297);
  };
  const writeLine = (text) => {
    if (y + lineHeight > canvas.height - margin) {
      finishPage();
      startPage();
    }
    context.textAlign = context.direction === "rtl" ? "right" : "left";
    context.fillText(text, context.direction === "rtl" ? canvas.width - margin : margin, y);
    y += lineHeight;
  };
  startPage();
  for (const line of dailyReportPdfLines(report, countedCash, saved)) {
    let remaining = line;
    while (context.measureText(remaining).width > maxWidth) {
      const characters = Array.from(remaining);
      let end = characters.length;
      while (end > 1 && context.measureText(characters.slice(0, end).join("")).width > maxWidth) end--;
      const part = characters.slice(0, end).join("");
      const space = part.lastIndexOf(" ");
      const length = space > 0 ? space : part.length;
      writeLine(remaining.slice(0, length));
      remaining = remaining.slice(length).trimStart();
    }
    writeLine(remaining);
  }
  finishPage();
  const safeDate = report.date.replace(/[^0-9-]/g, "");
  const safeCurrency = (report.currency || "USD").replace(/[^A-Z]/g, "");
  pdf.save(`daily-report-${safeDate}-${safeCurrency}.pdf`);
}
