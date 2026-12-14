export type Format = "CSV" | "Excel" | "PDF";
export type Table = { title: string; subtitle?: string; columns: string[]; rows: (string | number)[][]; filename: string };

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function exportTable(t: Table, format: Format) {
  if (format === "CSV") {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = [t.columns, ...t.rows].map((r) => r.map(esc).join(",")).join("\r\n");
    save(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), `${t.filename}.csv`);
  } else if (format === "Excel") {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([t.columns, ...t.rows]);
    ws["!cols"] = t.columns.map((c, i) => ({ wch: Math.min(40, Math.max(c.length, ...t.rows.map((r) => String(r[i] ?? "").length)) + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, t.title.slice(0, 31));
    XLSX.writeFile(wb, `${t.filename}.xlsx`);
  } else {
    const { jsPDF } = await import("jspdf");
    const autoTable = (await import("jspdf-autotable")).default;
    const doc = new jsPDF({ orientation: t.columns.length > 6 ? "landscape" : "portrait", unit: "pt", format: "a4" });
    doc.setFontSize(16); doc.text(t.title, 40, 44);
    doc.setFontSize(10); doc.setTextColor(90);
    doc.text(t.subtitle ?? `Generated ${new Date().toLocaleString("en-IN")} | HKBK SIM Desk`, 40, 62);
    autoTable(doc, { startY: 78, head: [t.columns], body: t.rows.map((r) => r.map(String)), styles: { fontSize: 9, cellPadding: 5 }, headStyles: { fillColor: [0, 0, 0] } });
    doc.save(`${t.filename}.pdf`);
  }
}
