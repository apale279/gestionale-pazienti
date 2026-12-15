// Generazione PDF (testo vero, non immagine) per documento generico e referto BMC, con la libreria pdfmake.
import { mergeLayout, headerLines, itDate, imgSize, grassetto, corpoDoc, firmaPazRiga } from "./docgen.js";
import { oneLine, filled, ANAMNESI, ESAME, VITALS_W, vitals, visitLine, consenso1, firmaPaziente, CONSENSO_2, CONSENSO_3, FIRMA_PAZ } from "./bmcdoc.js";

const A4W = 595.28;
const PT = 0.75; // px → pt

let loading;
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = src; s.onload = res; s.onerror = () => rej(new Error("Impossibile caricare " + src));
    document.head.append(s);
  });
}
// Le librerie PDF (circa 2 MB) si scaricano solo la prima volta che serve un PDF.
export function ensurePdf() {
  if (window.pdfMake && window.pdfMake.vfs) return Promise.resolve();
  return (loading ||= (async () => {
    await loadScript("vendor/pdfmake.min.js");
    await loadScript("vendor/vfs_fonts.js");
  })().catch((e) => { loading = null; throw e; }));
}

function toBlob(def, fonts) {
  return new Promise((res, rej) => { try { pdfMake.createPdf(def, undefined, fonts).getBlob(res); } catch (e) { rej(e); } });
}

// Carlito (licenza OFL, compatibile con Calibri): è il carattere del modello BMC. Si scarica solo alla prima creazione di un referto BMC.
let carlito = null;
function loadCarlito() {
  return (carlito ||= (async () => {
    const stili = { normal: "Regular", bold: "Bold", italics: "Italic", bolditalics: "BoldItalic" }, fonts = { Carlito: {}, Roboto: { normal: "Roboto-Regular.ttf", bold: "Roboto-Medium.ttf", italics: "Roboto-Italic.ttf", bolditalics: "Roboto-MediumItalic.ttf" } };
    await Promise.all(Object.entries(stili).map(async ([k, nome]) => {
      const r = await fetch(`vendor/fonts/Carlito-${nome}.ttf`);
      if (!r.ok) throw new Error("font non disponibile");
      const bytes = new Uint8Array(await r.arrayBuffer());
      let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      pdfMake.vfs[`Carlito-${nome}.ttf`] = btoa(bin);
      fonts.Carlito[k] = `Carlito-${nome}.ttf`;
    }));
    return fonts;
  })().catch((e) => { carlito = null; return null; })); // senza connessione al primo uso: si resta sul carattere di base
}
const blankLine = (w, y = 14) => ({ canvas: [{ type: "line", x1: 0, y1: y, x2: w, y2: y, lineWidth: 0.6, lineColor: "#bbbbbb" }], margin: [0, 0, 0, 2] });

// ---------------------------------------------------------------- documento generico
export async function buildPdf(profile, d, layout) {
  await ensurePdf();
  const L = mergeLayout(layout), p = profile;
  const [mt, mb, ml, mr] = { narrow: [36, 36, 45, 45], normal: [50, 50, 65, 65], wide: [70, 70, 85, 85] }[L.margin] || [50, 50, 65, 65];
  const cw = A4W - ml - mr;
  const textLines = headerLines(p, L).map((l) => ({ text: l.t, fontSize: l.size, bold: !!l.bold, color: l.gray ? "#555555" : "#000000", alignment: L.hAlign }));
  const textH = headerLines(p, L).reduce((a, l) => a + l.size * 1.3, 0);

  let logo = null, logoH = 0, logoW = 0;
  if (p.logoData && L.logoPos !== "none") {
    const { w, h } = await imgSize(p.logoData);
    const k = Math.min(L.logoW / w, L.logoW / h);
    logoW = w * k * PT; logoH = h * k * PT;
    logo = { image: p.logoData, width: logoW, height: logoH };
  }
  let head, headH;
  if (logo && L.logoPos === "sopra") { head = { stack: [{ ...logo, alignment: L.hAlign, margin: [0, 0, 0, 3] }, ...textLines] }; headH = logoH + 3 + textH; }
  else if (logo) {
    const cols = [{ width: logoW + 8, stack: [logo] }, { width: "*", stack: textLines }];
    head = { columns: L.logoPos === "destra" ? cols.reverse() : cols, columnGap: 8 }; headH = Math.max(logoH, textH);
  } else { head = { stack: textLines }; headH = textH; }
  const rule = L.line ? { canvas: [{ type: "line", x1: 0, y1: 3, x2: cw, y2: 3, lineWidth: 1.2, lineColor: L.lineColor }] } : { text: "" };
  const headerBlock = { margin: [ml, 22, mr, 0], stack: [head, rule] };
  const topMargin = Math.max(mt, headH + 22 + 18);

  const body = [];
  const title = (d.titolo || d.tipo || "").toUpperCase();
  if (title) body.push({ text: title, bold: true, fontSize: L.bodySize + 3, alignment: L.titleAlign === "left" ? "left" : "center", margin: [0, 8, 0, 12] });
  body.push({ text: [{ text: "Paziente: ", bold: true }, d.paziente || ""], margin: [0, 0, 0, 3] });
  for (const [l, v] of d.extraLines || []) body.push({ text: [{ text: l + ": ", bold: true }, String(v)], margin: [0, 0, 0, 3] });
  body.push({ text: [{ text: "Data: ", bold: true }, itDate(d.data)], margin: [0, 0, 0, 12] });
  const righeCorpo = corpoDoc(d).split("\n");
  let ultima = null; // consenso: l'ultima frase ("Con la mia firma confermo…") resta unita alla firma, anche se va a pagina nuova
  if (d.consenso && d.firmaPaz) { while (righeCorpo.length && !righeCorpo[righeCorpo.length - 1].trim()) righeCorpo.pop(); ultima = righeCorpo.pop(); }
  for (const t of righeCorpo) body.push({ text: t ? grassetto(t).map((s) => ({ text: s.text, bold: s.bold, italics: s.italics, ...(s.underline ? { decoration: "underline" } : {}) })) : " ", alignment: L.justify ? "justify" : "left", margin: [0, 0, 0, 3] }); // stessa interlinea delle righe in alto: Invio = riga dopo, doppio Invio = riga vuota

  const sig = [];
  if (d.consenso) {
    if (ultima) sig.push({ text: grassetto(ultima).map((x) => ({ text: x.text, bold: x.bold, italics: x.italics })), margin: [0, 10, 0, 0] });
    sig.push({ text: firmaPazRiga(d), margin: [0, 14, 0, 4], unbreakable: true });
    if (d.firmaPaz) sig.push({ image: d.firmaPaz, fit: [200 * PT, 80 * PT], margin: [0, 0, 0, 6] });
  }
  // ordine: nome del medico, luogo e data, poi firma e timbro
  if (p.nome) sig.push({ text: p.nome, alignment: L.sigAlign, margin: [0, 22, 0, 3] });
  sig.push({ text: [p.luogo, itDate(d.data)].filter(Boolean).join(", "), alignment: L.sigAlign, margin: [0, p.nome ? 0 : 22, 0, 6] });
  const hasF = !!p.firmaData, hasT = !!p.timbroData;
  if (hasF && hasT) {
    const stamp = { width: "*", stack: [{ image: p.timbroData, fit: [L.stampW * PT, 90 * PT], alignment: L.stampSide === "right" ? "right" : "left" }] };
    const sign = { width: "*", stack: [{ image: p.firmaData, fit: [L.sigW * PT, 80 * PT], alignment: L.stampSide === "right" ? "left" : "right" }] };
    sig.push({ columns: L.stampSide === "right" ? [sign, stamp] : [stamp, sign] });
  } else if (hasF || hasT) {
    sig.push({ image: hasF ? p.firmaData : p.timbroData, fit: [(hasF ? L.sigW : L.stampW) * PT, 90 * PT], alignment: L.sigAlign });
  }
  body.push({ unbreakable: true, stack: sig });

  return toBlob({
    pageSize: "A4",
    pageMargins: [ml, topMargin, mr, Math.max(mb, 40)],
    info: { title: title || "Documento", author: p.nome || "" },
    defaultStyle: { fontSize: L.bodySize, lineHeight: 1.15 },
    header: () => headerBlock,
    footer: () => (p.piede ? { text: p.piede, alignment: "center", fontSize: 8, color: "#666666", margin: [ml, 0, mr, 18] } : { text: "" }),
    content: body,
  });
}

// ---------------------------------------------------------------- referto BMC
export async function buildBmcPdf(d, bmc, profile) {
  await ensurePdf();
  const fonts = await loadCarlito();
  const ml = 51, mr = 51, cw = A4W - ml - mr; // 1,8 cm ai lati, come nel modello
  const content = [];
  const B = (t, size) => ({ text: t, bold: true, ...(size ? { fontSize: size } : {}) });
  const rule = (w = cw, color = "#000000", lw = 0.7, y = 2) => ({ canvas: [{ type: "line", x1: 0, y1: y, x2: w, y2: y, lineWidth: lw, lineColor: color }] });
  // Titolo grande (DIAGNOSI, PROGNOSI, TERAPIA): se vuoto resta lo spazio per scrivere a mano, come nel modello.
  const section = (label, val) => [{ unbreakable: true, stack: [{ text: label, bold: true, margin: [0, 12, 0, 3] },
    filled(val) ? { text: String(val), margin: [0, 0, 0, 3] } : { text: " ", margin: [0, 0, 0, 62] }] }];
  // Voce a trattino con la riga sotto, come "- Torace ____" del modello.
  const item = ([l, k]) => ({ unbreakable: true, margin: [0, 5, 0, 0], stack: [{ text: [B(`- ${l}: `, 10), { text: oneLine(d[k]), fontSize: 10 }] }, rule(cw, "#808080", 0.5, 3)] });

  if (bmc.logoData) content.push({ image: bmc.logoData, fit: [cw, 72], alignment: "center", margin: [0, 0, 0, 4] });
  content.push({ text: bmc.titolo || "MEDICAL REPORT", bold: true, fontSize: 14, alignment: "center", margin: [0, 8, 0, 3] });
  content.push({ ...rule(cw, "#000000", 0.9), margin: [0, 0, 0, 9] });
  content.push({ columns: [{ width: "55%", text: [B("Numero incarico: "), d.numero || ""] }, { width: "45%", text: [B("Paz.: "), d.paziente || ""] }], margin: [0, 0, 0, 6] });
  content.push({ text: [B("Data di nascita: "), d.nascita ? itDate(d.nascita) : ""], margin: [0, 0, 0, 6] });
  content.push({ text: [B("Data e luogo visita: "), visitLine(d)], margin: [0, 0, 0, 6] });
  content.push({ text: [B("Medico incaricato: "), d.medico || ""], margin: [0, 0, 0, 12] });

  content.push({ unbreakable: true, stack: [{ text: [B("Motivo della chiamata: "), oneLine(d.motivo)] }, { ...rule(cw, "#000000", 0.6, 6) }], margin: [0, 6, 0, 0] });

  content.push({ text: "Anamnesi/Allergie:", bold: true, margin: [0, 12, 0, 0], keepWithNext: true });
  ANAMNESI.forEach((x) => content.push(item(x)));

  content.push({ unbreakable: true, margin: [0, 14, 0, 0], stack: [{ text: "Parametri vitali all'ingresso:", bold: true }, rule(cw, "#000000", 0.6, 5),
    { margin: [0, 8, 0, 0], columns: vitals(d).map((v, i) => ({ width: VITALS_W[i] + "%", text: v, bold: true, fontSize: 10 })) }] });

  content.push({ text: "Esame obiettivo:", bold: true, fontSize: 14, alignment: "center", margin: [0, 24, 0, 4] });
  ESAME.forEach((x) => content.push(item(x)));
  content.push(...section("DIAGNOSI:", d.diagnosi));
  content.push(...section("PROGNOSI:", d.prognosi));
  content.push(...section("Conclusione/ TERAPIA:", d.terapia));
  if (filled(d.extra)) content.push(...section("Note aggiuntive:", d.extra));

  if (d.conFirma && (profile.firmaData || profile.timbroData)) {
    const imgs = [];
    if (profile.timbroData) imgs.push({ image: profile.timbroData, fit: [140 * PT, 90 * PT] });
    if (profile.firmaData) imgs.push({ image: profile.firmaData, fit: [180 * PT, 80 * PT] });
    content.push({ unbreakable: true, margin: [0, 12, 0, 0], stack: [
      { columns: [{ width: "*", text: "" }, ...imgs.map((im) => ({ width: "auto", stack: [im], margin: [8, 0, 0, 0] }))] },
      ...(d.medico ? [{ text: d.medico, alignment: "right", margin: [0, 3, 0, 0] }] : [])] });
  }
  content.push({ text: "DIREZIONE SANITARIA " + (bmc.direzione || ""), bold: true, margin: [0, 18, 0, 18] });

  content.push({ unbreakable: true, stack: [
    { text: consenso1(d.sesso) },
    { text: [{ text: d.consensoNome || "________________", bold: !!d.consensoNome }, { text: " (cognome e nome)", italics: true }], margin: [0, 4, 0, 8] },
    { text: CONSENSO_2 },
    { text: CONSENSO_3, fontSize: 9, margin: [0, 2, 0, 0] },
    { text: firmaPaziente(d.sesso) + (d.firmaNote ? ` (${d.firmaNote})` : ""), fontSize: 12, margin: [0, 12, 0, d.firmaPazienteData ? 4 : 22] },
    // firma del paziente: stesso riquadro del Word, proporzioni mantenute (fit non deforma)
    ...(d.firmaPazienteData ? [{ image: d.firmaPazienteData, fit: [FIRMA_PAZ.wPt, FIRMA_PAZ.hPt], margin: [0, 0, 0, -6] }] : []),
    { text: "_________________________" }] });

  return toBlob({
    pageSize: "A4",
    pageMargins: [ml, 50, mr, 56],
    info: { title: "Medical report", author: d.medico || "" },
    defaultStyle: { fontSize: 11, lineHeight: 1.1, ...(fonts ? { font: "Carlito" } : {}) },
    footer: (page) => ({ text: String(page), alignment: "center", fontSize: 9, margin: [0, 18, 0, 0] }),
    content,
  }, fonts || undefined);
}

// ---------------------------------------------------------------- foto di pagine → un solo PDF (una pagina per foto)
export async function buildPhotosPdf(images) {
  await ensurePdf();
  const content = images.map((im, i) => {
    const land = im.w > im.h;
    return { image: im.dataUrl, fit: land ? [802, 555] : [555, 802], alignment: "center", ...(i ? { pageBreak: "before", pageOrientation: land ? "landscape" : "portrait" } : {}) };
  });
  return toBlob({ pageSize: "A4", pageOrientation: images[0] && images[0].w > images[0].h ? "landscape" : "portrait", pageMargins: [20, 20, 20, 20], info: { title: "Scansione" }, content });
}
