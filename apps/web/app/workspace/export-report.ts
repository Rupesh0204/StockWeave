import { strToU8, zipSync } from "fflate";
type Cell = string | number;
export type Report = {
  title: string;
  note: string;
  summary: string[];
  columns: string[];
  rows: Cell[][];
  generated: string;
};
function csvCell(value: Cell) {
  if (typeof value === "number") return String(value);
  const text = /^(?:[\t\r\n]|\s*[=+@\-＝＋＠－])/.test(value)
    ? "'" + value
    : value;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function csv(r: Report) {
  return (
    "\uFEFF" +
    [
      [...r.columns, "Report scope", "Generated UTC"],
      ...r.rows.map((row) => [...row, r.note, r.generated]),
    ]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
const xml = (s: string) =>
  s
    .replace(/[^\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}\t\r\n]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const ns = "http://schemas.openxmlformats.org";
const sheetNS = ns + "/spreadsheetml/2006/main";
const rel = ns + "/officeDocument/2006/relationships";
const file = (body: string) =>
  strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body);
function links(paths: string[][]) {
  return file(
    `<Relationships xmlns="${ns}/package/2006/relationships">${paths.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`).join("")}</Relationships>`,
  );
}
function sheet(columns: string[], rows: Cell[][]) {
  const last = String.fromCharCode(64 + columns.length);
  return file(`<worksheet xmlns="${sheetNS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
 <cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c === "Details" ? 100 : /Location|Outlet|Product|Explanation|status/i.test(c) ? 34 : 18}" customWidth="1"/>`).join("")}</cols>
 <sheetData>${[columns, ...rows].map((row, i) => `<row r="${i + 1}">${row.map((v) => (typeof v === "number" ? `<c><v>${v}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`)).join("")}</row>`).join("")}</sheetData>
 <autoFilter ref="A1:${last}${rows.length + 1}"/></worksheet>`);
}
export function excel(r: Report) {
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  return zipSync(
    {
      "[Content_Types].xml": file(
        `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${type}worksheet+xml"/></Types>`,
      ),
      "_rels/.rels": links([["officeDocument", "xl/workbook.xml"]]),
      "xl/workbook.xml": file(
        `<workbook xmlns="${sheetNS}" xmlns:r="${rel}"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": links([
        ["worksheet", "worksheets/sheet1.xml"],
        ["worksheet", "worksheets/sheet2.xml"],
      ]),
      "xl/worksheets/sheet1.xml": sheet(r.columns, r.rows),
      "xl/worksheets/sheet2.xml": sheet(
        ["StockWeave", "Details"],
        [
          ["Report", r.title],
          ["Generated UTC", r.generated],
          ["Scope", r.note],
          ...r.summary.map((s) => ["Summary", s]),
        ],
      ),
    },
    { level: 3 },
  );
}
export function download(r: Report, format: "csv" | "xlsx") {
  const content = format === "csv" ? csv(r) : new Uint8Array(excel(r));
  const url = URL.createObjectURL(
    new Blob([content], {
      type:
        format === "csv"
          ? "text/csv;charset=utf-8"
          : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName(r) + "." + format;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function fileName(r: Report) {
  return (
    "StockWeave-" +
    r.title.replaceAll(" ", "-") +
    "-" +
    r.generated.slice(0, 10)
  );
}
export function printReport(r: Report) {
  document.querySelector("iframe[data-report]")?.remove();
  const frame = document.createElement("iframe");
  frame.dataset.report = "true";
  frame.title = "StockWeave printable report";
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:1120px;height:780px;border:0";
  document.body.append(frame);
  const win = frame.contentWindow!;
  const doc = win.document;
  doc.title = fileName(r);
  const style = doc.createElement("style");
  style.textContent =
    "@page{size:landscape;margin:12mm}body{font:11px Arial;color:#103740}table{width:100%;border-collapse:collapse;table-layout:fixed}tr{break-inside:avoid}th,td{text-align:left;overflow-wrap:anywhere;border:1px solid #bbc9c7;padding:4px}th{background:#def2ec}thead{display:table-header-group}";
  doc.head.append(style);
  for (const [tag, value] of [
    ["h1", "StockWeave · " + r.title],
    ["p", r.note],
    ["p", "Generated " + r.generated],
    ["h3", r.summary.join(" · ")],
  ]) {
    const node = doc.createElement(tag);
    node.textContent = value;
    doc.body.append(node);
  }
  const table = doc.createElement("table");
  const header = table.createTHead().insertRow();
  for (const c of r.columns) {
    const th = doc.createElement("th");
    th.textContent = c;
    header.append(th);
  }
  const body = table.createTBody();
  for (const row of r.rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().textContent = String(value);
  }
  doc.body.append(table);
  win.addEventListener(
    "afterprint",
    () => setTimeout(() => frame.remove(), 100),
    { once: true },
  );
  win.focus();
  win.print();
}
