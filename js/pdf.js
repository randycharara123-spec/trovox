function printDocument(type, id) {
  const invoice = type === "invoice" && DB.invoices.find((item) => item.id === id);
  if (!invoice) return;
  printSalesDocument("Invoice", invoice, savedInvoiceTotals(invoice), invoice.total);
}

function printCreditDocument(note, totals) {
  printSalesDocument("Credit note", note, totals, note.amount);
}

function printSalesDocument(type, documentData, totals, total) {
  const win = window.open("", "_blank");
  if (!win) {
    toast("The print window was blocked by the browser.", "error");
    return;
  }
  win.document.write(`<!doctype html><html lang="${escapeHTML(document.documentElement.lang)}" dir="${escapeHTML(document.documentElement.dir)}" data-theme="${escapeHTML(document.documentElement.dataset?.theme || "")}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <base href="${escapeHTML(document.baseURI)}"><title>${escapeHTML(documentData.number)}</title>
    <link id="salesDocumentStyles" rel="stylesheet" href="css/document-view.css?v=1"></head>
    <body class="sales-document-print">${salesDocumentMarkup(type, documentData, totals, total)}</body></html>`);
  win.onload = () => {
    if (!win.document.querySelector("#salesDocumentStyles")?.sheet) {
      toast("Could not load document print styling.", "error");
      return;
    }
    win.focus();
    win.print();
  };
  win.document.close();
}
