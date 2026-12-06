// Referto "Medical report" per il cliente BMCh24: stessi campi e stessa impaginazione del modello originale (Word BMC).
import { sanitizeName } from "./indexer.js";
import { imageRun, itDate, todayISO, ensureDocx } from "./docgen.js";

export const DEFAULT_BMC = { logoData: "", titolo: "MEDICAL REPORT", direzione: "Dr Antonio Magliocca", medico: "", luogo: "" };

export const EMPTY_BMC_DOC = () => ({
  numero: "", paziente: "", nascita: "", dataVisita: todayISO(), luogoVisita: "", medico: "",
  motivo: "", apr: "", app: "", allergie: "", pa1: "", pa2: "", fc: "", fr: "", temp: "", spo2: "",
  neuro: "", torace: "", addome: "", arti: "", altro: "", diagnosi: "", prognosi: "", terapia: "", extra: "",
  consensoNome: "", firmaNote: "", conFirma: true, sesso: "", firmaPazienteData: "",
});

// Voci a trattino, nell'ordine del referto: [etichetta, campo]
export const ANAMNESI = [["APR", "apr"], ["APP", "app"], ["Allergie", "allergie"]]; // remota, prossima (patologica), allergie
export const ESAME = [["Neurologia", "neuro"], ["Torace", "torace"], ["Addome", "addome"], ["Arti inferiori", "arti"], ["Altro", "altro"]];

// Testi fissi del modello originale
// Il consenso e la firma seguono il sesso del paziente ("il paziente" / "la paziente"). Senza sesso: il testo originale del modello.
export const consenso1 = (sesso) => `Presa visione dell’informativa di cui all’Art. 13 del Reg. UE 679/2016, ${sesso === "F" ? "la paziente" : "il paziente"}:`;
export const firmaPaziente = (sesso) => (sesso === "F" ? "Firma della paziente" : "Firma del paziente");
export const CONSENSO_1 = consenso1("");
// Riquadro massimo della firma del paziente: in punti (PDF) e in pixel (Word, 96 dpi).
export const FIRMA_PAZ = { wPt: 170, hPt: 55, wPx: 227, hPx: 73 };
export const CONSENSO_2 = "Rilascia il consenso al trattamento dei dati personali, anche sensibili, per finalità amministrative e di cura";
export const CONSENSO_3 = "(i dati saranno trattati per l’adeguata erogazione delle prestazioni sanitarie, nonché per il corretto assolvimento degli adempimenti amministrativi, burocratici, fiscali, e per lo svolgimento di tutte le attività inerenti al rapporto in essere).";

export function bmcFileName(d) {
  return `${(d.dataVisita || todayISO()).replace(/-/g, "_")}_BMC Medical report_${sanitizeName(d.paziente || "Paziente")}.docx`;
}

export const lines = (s) => String(s || "").split("\n");
export const oneLine = (v) => lines(v).join("  ");
export const filled = (v) => !!String(v || "").trim();
// Parametri vitali: nell'originale stanno su una riga sola, distribuiti sulla larghezza
export const vitals = (d) => [
  `P.A. ${d.pa1 || "____"}/${d.pa2 || "____"} mmHg`,
  `F.C. ${d.fc || "____"} /min`,
  `F.R. ${d.fr || "____"} /min`,
  `T°: ${d.temp ? d.temp + " °C" : "____ °C"}`,
  `SpO2: ${d.spo2 ? d.spo2 + " %" : "____ %"}`,
];
export const VITALS_W = [28, 18, 18, 18, 18]; // larghezza delle 5 colonne (%)
export const visitLine = (d) => [itDate(d.dataVisita), d.luogoVisita].filter(Boolean).join(", ");

// ---------------------------------------------------------------- Word
// Pagina e margini come nel modello (A4, 1,8 cm ai lati). Calibri 11.
export async function buildBmcDocx(d, bmc, profile) {
  await ensureDocx();
  const D = docx;
  const NONE = { style: D.BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const noB = { top: NONE, bottom: NONE, left: NONE, right: NONE };
  const rule = (color = "000000", size = 6) => ({ bottom: { style: D.BorderStyle.SINGLE, size, space: 3, color } });
  const P = (children, o = {}) => new D.Paragraph({ children, spacing: { before: o.before || 0, after: o.after ?? 80 }, alignment: o.align, keepNext: o.keepNext, keepLines: o.keepLines, border: o.border });
  const B = (t, size) => new D.TextRun({ text: t, bold: true, size });
  const T = (t, o = {}) => new D.TextRun({ text: t, ...o });
  // Titolo grande (DIAGNOSI, PROGNOSI, TERAPIA): se vuoto resta lo spazio per scrivere a mano, come nel modello.
  const block = (label, val) => {
    const out = [P([B(label)], { before: 240, after: 60, keepNext: true })];
    if (!filled(val)) out.push(P([T(" ")], { after: 900 }));
    else lines(val).forEach((t) => out.push(P([T(t)], { after: 60 })));
    return out;
  };
  // Voce a trattino con la riga sotto, come "- Torace ____" del modello.
  const item = (l, v) => P([B(`- ${l}: `, 20), T(oneLine(v))], { before: 100, after: 60, border: rule("808080", 4) });
  const cellOf = (paras, w) => new D.TableCell({ borders: noB, width: { size: w, type: D.WidthType.PERCENTAGE }, children: paras });
  const children = [];

  if (bmc.logoData) children.push(P([await imageRun(bmc.logoData, 640, 94)], { align: D.AlignmentType.CENTER, after: 120 }));
  children.push(P([B(bmc.titolo || "MEDICAL REPORT", 28)], { align: D.AlignmentType.CENTER, before: 200, after: 160, border: rule("000000", 6) }));

  children.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, borders: D.TableBorders.NONE, rows: [
    new D.TableRow({ children: [
      cellOf([P([B("Numero incarico: "), T(d.numero)], { after: 0 })], 55),
      cellOf([P([B("Paz.: "), T(d.paziente)], { after: 0 })], 45)] })] }));
  children.push(P([B("Data di nascita: "), T(d.nascita ? itDate(d.nascita) : "")], { before: 120, after: 0 }));
  children.push(P([B("Data e luogo visita: "), T(visitLine(d))], { before: 120, after: 0 }));
  children.push(P([B("Medico incaricato: "), T(d.medico)], { before: 120, after: 160 }));

  children.push(P([B("Motivo della chiamata: "), T(oneLine(d.motivo))], { before: 200, after: 120, border: rule("000000", 4) }));

  children.push(P([B("Anamnesi/Allergie:")], { before: 160, after: 0, keepNext: true }));
  ANAMNESI.forEach(([l, k]) => children.push(item(l, d[k])));

  children.push(P([B("Parametri vitali all'ingresso:")], { before: 200, after: 120, keepNext: true, border: rule("000000", 4) }));
  children.push(new D.Table({ width: { size: 100, type: D.WidthType.PERCENTAGE }, borders: D.TableBorders.NONE,
    rows: [new D.TableRow({ children: vitals(d).map((v, i) => cellOf([P([T(v, { bold: true, size: 20 })], { after: 0 })], VITALS_W[i])) })] }));

  children.push(P([B("Esame obiettivo:", 28)], { align: D.AlignmentType.CENTER, before: 420, after: 120, keepNext: true }));
  ESAME.forEach(([l, k]) => children.push(item(l, d[k])));

  children.push(...block("DIAGNOSI:", d.diagnosi));
  children.push(...block("PROGNOSI:", d.prognosi));
  children.push(...block("Conclusione/ TERAPIA:", d.terapia));
  if (filled(d.extra)) children.push(...block("Note aggiuntive:", d.extra));

  if (d.conFirma && (profile.firmaData || profile.timbroData)) {
    const imgs = [];
    if (profile.timbroData) imgs.push(await imageRun(profile.timbroData, 140, 90));
    if (profile.firmaData) imgs.push(await imageRun(profile.firmaData, 180, 80));
    children.push(P(imgs.flatMap((r, i) => (i ? [T("   "), r] : [r])), { align: D.AlignmentType.RIGHT, before: 160, after: 0, keepNext: true }));
    if (d.medico) children.push(P([T(d.medico)], { align: D.AlignmentType.RIGHT, after: 120 }));
  }
  children.push(P([B("DIREZIONE SANITARIA " + (bmc.direzione || ""))], { before: 300, after: 300, keepNext: true }));

  children.push(P([T(consenso1(d.sesso))], { keepNext: true, keepLines: true }));
  children.push(P([T(d.consensoNome || "________________", { bold: !!d.consensoNome }), T(" (cognome e nome)", { italics: true })], { before: 60, keepNext: true }));
  children.push(P([T(CONSENSO_2)], { before: 120, keepNext: true, keepLines: true }));
  children.push(P([T(CONSENSO_3, { size: 18 })], { keepNext: true, keepLines: true }));
  children.push(P([T(firmaPaziente(d.sesso) + (d.firmaNote ? ` (${d.firmaNote})` : ""), { size: 24 })], { before: 160, after: d.firmaPazienteData ? 60 : 360, keepNext: true }));
  // La firma del paziente sta sopra la riga, in un riquadro fisso (circa 6 x 1,9 cm) con le proporzioni originali.
  if (d.firmaPazienteData) children.push(P([await imageRun(d.firmaPazienteData, FIRMA_PAZ.wPx, FIRMA_PAZ.hPx)], { after: 0, keepNext: true }));
  children.push(P([T("_________________________")]));

  const doc = new D.Document({
    creator: d.medico || "Gestionale",
    styles: { default: { document: { run: { font: "Calibri", size: 22 } } } },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1100, bottom: 1100, left: 1020, right: 1020 } } },
      footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.CENTER, children: [new D.TextRun({ children: [D.PageNumber.CURRENT], size: 18 })] })] }) },
      children,
    }],
  });
  return D.Packer.toBlob(doc);
}

// ---------------------------------------------------------------- HTML (anteprima + stampa/PDF)
const CSS = `
@page{size:A4;margin:16mm 18mm}
.bmc{font-family:Calibri,'Segoe UI',Arial,sans-serif;font-size:11pt;line-height:1.35;color:#111}
.bmc .logo{text-align:center;margin:0 0 4px}.bmc .logo img{width:100%;max-height:2.5cm;object-fit:contain}
.bmc h1{font-size:14pt;text-align:center;margin:10px 0 8px;padding-bottom:5px;border-bottom:1.2px solid #000}
.bmc .row2{display:flex;gap:12px}.bmc .row2 div:first-child{flex:55}.bmc .row2 div:last-child{flex:45}
.bmc p{margin:0 0 6px}.bmc .h{font-weight:700;margin:12px 0 2px;break-after:avoid}
.bmc .motivo{margin:14px 0 6px;padding-bottom:5px;border-bottom:1px solid #000}
.bmc .v{white-space:pre-wrap;margin:0 0 4px}.bmc .gap{height:2.2cm}
.bmc .par{font-weight:700;margin:12px 0 6px;padding-bottom:5px;border-bottom:1px solid #000}
.bmc .vit{display:flex;font-weight:700;font-size:10pt;margin:2px 0}
.bmc h2{font-size:14pt;text-align:center;margin:26px 0 6px;break-after:avoid}
.bmc .it{margin:6px 0 0;padding-bottom:2px;border-bottom:1px solid #808080;font-size:10pt}
.bmc .sig{text-align:right;margin-top:10px;break-after:avoid}.bmc .sig img{max-height:80px;max-width:45%;vertical-align:middle}
.bmc .dir{font-weight:700;margin:20px 0}
.bmc .psig{display:block;width:auto;height:auto;max-width:6cm;max-height:1.95cm;margin:2px 0 -12px}
.bmc .cons{break-inside:avoid}.bmc .cons .small{font-size:9pt}.bmc .line{margin-top:26px}
`;

export function bmcHtml(d, bmc, profile, esc) {
  const val = (v) => (filled(v) ? `<div class="v">${esc(v)}</div>` : `<div class="gap"></div>`);
  const block = (l, v) => `<div class="h">${esc(l)}</div>${val(v)}`;
  const item = (l, v) => `<div class="it"><b>- ${esc(l)}:</b> ${esc(oneLine(v))}</div>`;
  const sig = d.conFirma && (profile.firmaData || profile.timbroData)
    ? `<div class="sig">${profile.timbroData ? `<img src="${profile.timbroData}" alt="timbro"> ` : ""}${profile.firmaData ? `<img src="${profile.firmaData}" alt="firma">` : ""}${d.medico ? `<div>${esc(d.medico)}</div>` : ""}</div>` : "";
  return `<style>${CSS}</style><div class="sheet"><div class="bmc">
    ${bmc.logoData ? `<div class="logo"><img src="${bmc.logoData}" alt="BMCh24"></div>` : ""}
    <h1>${esc(bmc.titolo || "MEDICAL REPORT")}</h1>
    <div class="row2"><div><b>Numero incarico:</b> ${esc(d.numero)}</div><div><b>Paz.:</b> ${esc(d.paziente)}</div></div>
    <p style="margin-top:6px"><b>Data di nascita:</b> ${esc(d.nascita ? itDate(d.nascita) : "")}</p>
    <p><b>Data e luogo visita:</b> ${esc(visitLine(d))}</p>
    <p><b>Medico incaricato:</b> ${esc(d.medico)}</p>
    <div class="motivo"><b>Motivo della chiamata:</b> ${esc(oneLine(d.motivo))}</div>
    <div class="h">Anamnesi/Allergie:</div>
    ${ANAMNESI.map(([l, k]) => item(l, d[k])).join("")}
    <div class="par">Parametri vitali all'ingresso:</div>
    <div class="vit">${vitals(d).map((v, i) => `<span style="width:${VITALS_W[i]}%">${esc(v)}</span>`).join("")}</div>
    <h2>Esame obiettivo:</h2>
    ${ESAME.map(([l, k]) => item(l, d[k])).join("")}
    ${block("DIAGNOSI:", d.diagnosi)}
    ${block("PROGNOSI:", d.prognosi)}
    ${block("Conclusione/ TERAPIA:", d.terapia)}
    ${filled(d.extra) ? block("Note aggiuntive:", d.extra) : ""}
    ${sig}
    <div class="dir">DIREZIONE SANITARIA ${esc(bmc.direzione || "")}</div>
    <div class="cons">
      <p>${esc(consenso1(d.sesso))}</p>
      <p>${d.consensoNome ? `<b>${esc(d.consensoNome)}</b>` : "________________"} <i>(cognome e nome)</i></p>
      <p style="margin-top:8px">${esc(CONSENSO_2)}</p>
      <p class="small">${esc(CONSENSO_3)}</p>
      <p style="margin-top:10px;font-size:12pt">${esc(firmaPaziente(d.sesso))}${d.firmaNote ? ` (${esc(d.firmaNote)})` : ""}</p>
      ${d.firmaPazienteData ? `<img class="psig" src="${d.firmaPazienteData}" alt="firma del paziente">` : ""}
      <p class="line">_________________________</p>
    </div></div></div>`;
}

export function printHtml(html, title) {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title || "Documento"}</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0">${html}</body></html>`);
  w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 500);
  return true;
}
