import { CONFIG } from "./config.js";
import { mark, timed, report } from "./perf.js";
import { calcolaCF, controllaCF, cercaLuoghi, trovaLuogo, etichettaLuogo } from "./cf.js";
import { adattaSesso, etichettaNascita, etichettaLuogo as etichettaLuogoNato } from "./genere.js";
import { initAuth, login, logout, getClientId, saveClientId } from "./auth.js";
import { GraphDrive, DemoDrive } from "./drive.js";
import { scan, buildPlan, applyPlan, sanitizeName, extOf, stripExt, fileDate } from "./indexer.js";
import { buildPdf, buildBmcPdf, buildPhotosPdf } from "./pdfgen.js";
import { creaRichieste } from "./richieste-ui.js";
import { CONSENSI, consensoDef, contesto, partiRiga, testoConsenso } from "./consensi.js";
import { apriFirma, normalizzaFirma, nuovaChiave, nuovoToken, decifraFirma } from "./firma.js";
import { DEFAULT_BMC, EMPTY_BMC_DOC, buildBmcDocx, bmcFileName, bmcHtml, printHtml, firmaPaziente } from "./bmcdoc.js";
import { buildDocx, grassetto, docFileName, previewHtml, itDate, todayISO, EMPTY_PROFILE, DEFAULT_LAYOUT, FONTS, mergeLayout } from "./docgen.js";

// Cartella scelta su questo dispositivo (se l'app non trovava quella predefinita)
try {
  const r = localStorage.getItem("gp_root"), b = localStorage.getItem("gp_bmc");
  if (r) CONFIG.rootPath = r;
  if (b) CONFIG.bmcPath = b;
} catch {}

// ---------- utilità ----------
const join = (...p) => p.filter(Boolean).join("/");
const norm = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value" || k === "checked" || k === "selected" || k === "disabled") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(c)); }
  return e;
}
const $ = (s) => document.querySelector(s);

function toast(msg, err = false) {
  const t = $("#toast");
  t.textContent = msg; t.className = "show" + (err ? " err" : "");
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.className = ""), err ? 6000 : 2800);
}
function busy(msg) {
  const o = h("div", { class: "overlay" }, h("div", { class: "busybox" }, h("div", { class: "spinner" }), h("div", { class: "busymsg" }, msg)));
  document.body.append(o);
  const done = () => o.remove();
  done.set = (m) => (o.querySelector(".busymsg").textContent = m);
  return done;
}
function modal(title, content, buttons) {
  const m = h("div", { class: "overlay" }, h("div", { class: "modal" }, h("h3", {}, title), content, h("div", { class: "btnrow" }, buttons)));
  document.body.append(m);
  return () => m.remove();
}
const icon = (n) => ({ pdf: "📕", docx: "📝", doc: "📝", dotx: "📋", xlsx: "📊", jpeg: "🖼️", jpg: "🖼️", png: "🖼️", heic: "🖼️", zip: "🗜️" }[extOf(n)] || "📎");
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");

// ---------- stato ----------
const S = { drive: null, st: { profile: { ...EMPTY_PROFILE }, layout: mergeLayout(), hiddenFolders: [] }, bmc: { ...DEFAULT_BMC }, meta: {}, sc: null, raw: null, good: null, stErr: "", bmcErr: "", q: "", account: "",
  tab: (() => { try { return localStorage.getItem("gp_tab") === "bmc" ? "bmc" : "studio"; } catch { return "studio"; } })() };
const settingsPath = () => join(CONFIG.rootPath, CONFIG.appFolder, "impostazioni.json");
// La scansione non dipende dalle impostazioni: le cartelle nascoste si tolgono dopo (così si parte subito, in parallelo).
const scanCfg = () => ({ ...CONFIG, hiddenFolders: [] });
// Le cartelle nascoste si ricordano per PERCORSO intero: un paziente Studio e uno BMC con lo stesso nome non si confondono.
// Le voci vecchie (solo il nome) valgono soltanto per lo Studio.
function isHiddenPatient(p) {
  const hid = new Set(S.st.hiddenFolders.map((x) => x.toLowerCase()));
  if (!hid.size) return false;
  return p.folders.some((f) => hid.has(f.toLowerCase()) || (p.group !== "BMC" && hid.has(f.split("/").pop().toLowerCase())));
}
// File sciolti che ho scelto di lasciare dove sono: non compaiono più nell'avviso.
const looseKey = (f) => ((f.container || "") + "/" + f.name).toLowerCase();
function applyHidden(sc) {
  const ign = new Set((S.st.ignoredFiles || []).map((x) => x.toLowerCase()));
  if (ign.size) sc = { ...sc, loose: sc.loose.filter((f) => !ign.has(looseKey(f))) };
  if (!S.st.hiddenFolders.length) return sc;
  return { ...sc, patients: sc.patients.filter((p) => !isHiddenPatient(p)), bmc: sc.bmc.filter((p) => !isHiddenPatient(p)) };
}
const allPatients = () => (S.sc ? [...S.sc.patients, ...S.sc.bmc] : []);
const patientByKey = (k) => allPatients().find((p) => p.path === k);
const byNameIt = (a, b) => a.name.localeCompare(b.name, "it");

// Aggiornamenti locali immediati (l'utente non aspetta la rilettura di OneDrive, che avviene poi in background)
function patchScan(fn) { if (S.raw) fn(S.raw); if (S.sc && S.sc !== S.raw) fn(S.sc); }
function addLocalFiles(p, items) {
  const nuovi = items.filter(Boolean);
  const percorsi = new Set(nuovi.map((it) => it.path));
  p.files = p.files.filter((f) => !percorsi.has(f.path)); // un file sovrascritto (stesso nome) sostituisce quello vecchio, non si duplica
  for (const f of percorsi) shareCache.delete(f); // e la copia ricordata per "Condividi" non vale più
  for (const it of nuovi) p.files.push({ ...it, sub: "", date: fileDate(it.name, it.modified) });
  p.files.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  p.lastDate = p.files.length ? p.files[0].date : "";
}
function addLocalPatient(isBmc, name, path) {
  const np = { name, path, folders: [path], files: [], group: isBmc ? "BMC" : "", lastDate: "", loadError: false };
  patchScan((sc) => { const list = isBmc ? sc.bmc : sc.patients; if (!list.some((x) => x.path === path)) { list.push(np); list.sort(byNameIt); } });
  return np;
}
function afterSave(p, items) { addLocalFiles(p, items); saveCache(); refresh(true, true); }

async function loadSettings() {
  try {
    const j = await S.drive.readJson(settingsPath());
    if (j) S.st = { profile: { ...EMPTY_PROFILE, ...(j.profile || {}) }, layout: mergeLayout(j.layout), hiddenFolders: j.hiddenFolders || [], ignoredFiles: j.ignoredFiles || [], sexDone: !!j.sexDone };
    S.stErr = "";
  } catch (e) { S.stErr = e.message || "errore"; console.warn("impostazioni", e); }
}
// Non si salva MAI se la lettura è fallita o non è finita: si cancellerebbero firma, timbro e logo.
async function saveSettings(mutate) {
  if (S.stP) await S.stP;
  if (S.stErr) { loadSettings(); throw new Error("le impostazioni non sono state lette (" + S.stErr + "). Per non perdere firma e timbro non salvo: ricarica la pagina e riprova."); }
  if (mutate) mutate(S.st);
  await S.drive.writeJson(settingsPath(), S.st);
}

// Copia dell'elenco salvata su questo dispositivo: l'app parte subito da qui e poi si aggiorna da OneDrive.
// Si salva solo una lettura COMPLETA: una lettura parziale non deve mai sostituire la copia buona.
const cacheKey = () => "gp_index_v1_" + (S.account || "x");
function saveCache() {
  if (S.drive.isDemo || !S.raw || S.raw.incomplete || S.raw.partial) return;
  try { localStorage.setItem(cacheKey(), JSON.stringify({ t: Date.now(), sc: S.raw })); }
  catch (e) { mark("copia salvata NON scritta: " + (e && e.name)); }
}
function loadCache() {
  try {
    const j = JSON.parse(localStorage.getItem(cacheKey()));
    return j && j.sc && Array.isArray(j.sc.patients) && Array.isArray(j.sc.bmc) && !j.sc.partial ? j.sc : null;
  } catch { return null; }
}
function clearCaches() {
  try { Object.keys(localStorage).filter((k) => k.startsWith("gp_index_v1_")).forEach((k) => localStorage.removeItem(k)); } catch {}
}
function setSync(t) {
  const el = $("#sync"); if (el) el.textContent = t;
  const b = document.querySelector('button[title="Aggiorna"]'); if (b) b.classList.toggle("spin", t.startsWith("↻")); // l'icona gira mentre si aggiorna
}
const fmtS = (ms) => (ms / 1000).toFixed(1).replace(".", ",") + " s";

// Se qualche cartella non si è letta, per quei pazienti si tengono i dati dell'ultima lettura buona (mai "0 documenti" falsi).
function mergeKeep(good, sc) {
  if (!good || !sc.incomplete) return sc;
  const old = new Map([...good.patients, ...good.bmc].map((p) => [p.path, p]));
  const fix = (list) => list.map((p) => (p.loadError && old.has(p.path) ? { ...old.get(p.path), loadError: true } : p));
  return { ...sc, patients: fix(sc.patients), bmc: sc.bmcFailed ? good.bmc : fix(sc.bmc) };
}

// silent: senza schermata di attesa. soft: aggiorna solo l'elenco a sinistra (non tocca ciò che stai scrivendo).
async function refresh(silent = false, soft = false) {
  const done = silent ? null : busy("Leggo la cartella pazienti…");
  setSync("↻ aggiornamento…");
  const t0 = performance.now();
  try {
    let sc = await timed("elenco: lettura cartelle", () => scan(S.drive, scanCfg(), (i, n) => done && done.set(`Leggo la cartella pazienti… ${i}/${n}`), (part) => {
      if (S.sc && !S.sc.partial) return; // c'è già un elenco completo da mostrare: non lo si sostituisce con uno parziale
      const first = !S.sc, wasNames = S.sc && S.sc.namesOnly;
      S.raw = part; S.sc = applyHidden(part);
      if (S.tFirst == null) { S.tFirst = performance.now(); mark("elenco visibile (solo nomi)"); }
      first || wasNames ? render() : renderList();
    }));
    sc = mergeKeep(S.good, sc);
    S.raw = sc; S.sc = applyHidden(sc);
    if (!sc.incomplete) { S.good = sc; saveCache(); }
    const hhmm = new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
    const boot = S.bootInfo ? "" : (S.bootInfo = ` · visibile in ${fmtS(S.tFirst || performance.now())}, completo in ${fmtS(performance.now())}`);
    setSync(sc.incomplete ? "⚠︎ Alcune cartelle non sono state lette: riprova con ⟳" : `Aggiornato alle ${hhmm} (${fmtS(performance.now() - t0)})${boot}`);
  } catch (e) {
    console.error(e);
    if (S.sc) { setSync("⚠︎ Non aggiornato: " + e.message); if (!soft) toast(e.message, true); return; } // si tengono i dati già mostrati
    showFatal(e);
    return;
  } finally { done && done(); }
  soft ? renderList() : render();
}
// ---------- shell ----------// ---------- shell ----------
function buildShell() {
  const root = $("#app");
  root.replaceChildren(...[
    h("header", { class: "top" },
      h("button", { class: "iconbtn back", title: "Indietro", onclick: () => (location.hash = "#/") }, "‹"),
      h("a", { class: "brand", href: "#/" }, "Pazienti"),
      h("span", { class: "spacer" }),
      h("button", { class: "iconbtn", title: "Aggiorna", onclick: () => refresh(true) }, "⟳"),
      h("a", { class: "iconbtn", title: "Layout referti", href: "#/layout" }, "✎"),
      h("a", { class: "iconbtn", title: "Impostazioni", href: "#/impostazioni" }, "⚙︎")),
    S.drive.isDemo ? h("div", { class: "demo" }, "Modalità demo: dati inventati, nulla viene salvato su OneDrive. ", h("a", { href: location.pathname }, "Esci dalla demo")) : null,
    h("div", { class: "cols" }, h("aside", { id: "list" }, h("div", { class: "spinner pad" }), h("p", { class: "muted small pad" }, "Leggo i pazienti…")), h("main", { id: "detail" })),
  ].filter(Boolean));
}

function route() {
  const p = location.hash.slice(1).split("/").filter(Boolean).map(decodeURIComponent);
  return { name: p[0] || "home", arg: p[1], extra: p[2] };
}

function render() {
  if (!S.sc) return;
  const r = route();
  // L'elenco (Studio/BMC) si adegua al paziente aperto SOLO quando si cambia pagina: così "‹ Pazienti" resta libero di tornare indietro.
  if (location.hash !== S.syncedRoute) {
    S.syncedRoute = location.hash;
    if (r.name === "p") { const ap = patientByKey(r.arg); if (ap) setTab(ap.group === "BMC" ? "bmc" : "studio"); }
  }
  document.body.dataset.view = r.name === "home" ? "home" : "detail";
  { const wp = r.name === "p" ? patientByKey(r.arg) : null; document.body.dataset.wide = wp && wp.group !== "BMC" ? "1" : ""; } // scheda a tutto schermo, senza elenco accanto
  // Le altre schermate (nuovo documento, impostazioni…) hanno lo stesso stile della scheda: a tutto schermo, con barra in alto. BMC resta com'era.
  const pagPaz = ["nuovo", "modifica", "consenso"].includes(r.name) ? patientByKey(r.arg) : null;
  const pagina = pagPaz ? pagPaz.group !== "BMC" : ["riordina", "impostazioni", "layout"].includes(r.name) || (r.name === "paziente" && r.arg !== "bmc");
  document.body.dataset.page = pagina ? "1" : ""; document.body.dataset.route = r.name;
  renderList();
  const d = $("#detail");
  d.replaceChildren();
  const needs = { nuovo: ["st"], consenso: ["st"], layout: ["st"], bmc: ["st", "bmc"], modifica: ["st", "bmc"], impostazioni: ["st", "bmc"] }[r.name];
  if (needs && !(S.stDone && (!needs.includes("bmc") || S.bmcDone))) {
    d.append(h("div", { class: "card" }, h("div", { class: "spinner" })));
    Promise.all([S.stP, S.bmcP]).then(() => render());
    return;
  }
  if (r.name === "p") {
    d.append(viewPatient(r.arg));
    // Aperto dal QR del computer: si va dritti alla fotocamera di questo paziente (una volta sola).
    const ap = r.extra === "scan" && patientByKey(r.arg);
    if (ap) { history.replaceState(null, "", "#/p/" + encodeURIComponent(r.arg)); setTimeout(() => scanFlow(ap), 50); }
  }
  else if (r.name === "nuovo") d.append(viewNewDoc(r.arg));
  else if (r.name === "consenso") d.append(viewConsenso(r.arg, r.extra));
  else if (r.name === "riordina") d.append(viewReorder());
  else if (r.name === "impostazioni") d.append(viewSettings());
  else if (r.name === "layout") d.append(viewLayout());
  else if (r.name === "paziente") d.append(viewNewPatient(r.arg === "bmc"));
  else if (r.name === "bmc") d.append(viewBmcDoc(r.arg));
  else if (r.name === "modifica") d.append(viewEditDoc(r.arg, r.extra));
  else if (r.name === "bmcfiles") d.append(viewBmcFiles());
  else d.append(viewHome());
  if (pagina) {
    const bar = barraPagina(r, pagPaz); d.prepend(bar);
    const t = bar.querySelector("h1").textContent.trim();
    d.querySelectorAll("h2").forEach((x) => { if (x.textContent.trim() === t) x.style.display = "none"; }); // titolo già nella barra
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", render);
const TITOLI_PAGINA = { nuovo: "Nuovo documento", modifica: "Modifica documento", consenso: "Firma del consenso", riordina: "File sciolti", impostazioni: "Impostazioni", layout: "Layout dei documenti", paziente: "Nuovo paziente" };
function barraPagina(r, paz) {
  return h("div", { class: "pbar" }, h("a", { class: "btn small pback", href: paz ? "#/p/" + encodeURIComponent(paz.path) : "#/" }, paz ? "‹ Scheda" : "‹ Elenco"),
    h("h1", {}, TITOLI_PAGINA[r.name] || ""), paz ? h("span", { class: "muted" }, paz.name) : null);
}

// ---------- elenco ----------
const setTab = (t) => { S.tab = t; try { localStorage.setItem("gp_tab", t); } catch {} };
const hasMatch = (p, q) => !q || norm(p.name).includes(q) || p.files.some((f) => norm(f.name).includes(q));

function renderList() {
  const list = $("#list");
  const r = route();
  if (!$("#q")) { // prima volta: si costruisce la struttura dell'elenco
    list.replaceChildren(
      h("div", { class: "lband" },
        h("div", { class: "ltitle" }, h("h1", {}, "Pazienti"), h("div", { id: "lcount", class: "muted small" })),
        h("div", { class: "searchrow" },
          h("input", { id: "q", type: "search", placeholder: "Cerca paziente o documento…", autocomplete: "off", value: S.q, oninput: (e) => { S.q = e.target.value; renderItems(); } }),
          h("a", { id: "newbtn", class: "btn primary", href: "#/paziente" }, "+ Nuovo")),
        h("div", { id: "chips", class: "tabs" })),
      h("div", { id: "sync", class: "sync" }), h("div", { id: "banner" }), h("div", { id: "items" }));
  }
  const nl = S.sc.loose.length;
  $("#banner").replaceChildren(...[
    nl ? h("a", { class: "banner", href: "#/riordina" }, `⚠︎ ${nl} file sciolti da sistemare ›`) : null,
  ].filter(Boolean));
  renderItems(r.name === "p" ? r.arg : null);
}
// Due elenchi separati: pazienti dello Studio e pazienti BMC (cartelle diverse, schede diverse).
function renderItems(active) {
  if (active === undefined) { const r = route(); active = r.name === "p" ? r.arg : null; }

  document.body.dataset.tab = S.tab; // la schermata iniziale dello Studio si vede a tutta larghezza
  const q = norm(S.q.trim());
  const lists = { studio: S.sc.patients, bmc: S.sc.bmc };
  const label = { studio: "Studio", bmc: "BMC" };
  // L'elenco principale è lo Studio (la routine). BMC è un elenco a parte, raggiungibile da un piccolo collegamento: nessun filtro.
  $("#chips").replaceChildren(S.tab === "bmc"
    ? h("div", { class: "bmchead" }, h("button", { class: "btn small", onclick: () => { setTab("studio"); renderItems(); } }, "‹ Pazienti"), h("span", { class: "bmctitle" }, "BMC · visite assicurative"))
    : lists.bmc.length ? h("button", { class: "bmclink", onclick: () => { setTab("bmc"); renderItems(); } }, `BMC (${lists.bmc.length}) ›`) : "");
  const nd = lists.studio.reduce((s, p) => s + p.files.length, 0);
  $("#lcount").textContent = S.tab === "bmc" ? "BMC" : S.sc.namesOnly ? `${lists.studio.length} pazienti` : `${lists.studio.length} pazienti · ${nd} documenti`;
    const nb = $("#newbtn");
  nb.setAttribute("href", S.tab === "bmc" ? "#/paziente/bmc" : "#/paziente");
  nb.textContent = S.tab === "bmc" ? "+ Nuovo BMC" : "+ Nuovo paziente";
  const ps = lists[S.tab].filter((p) => hasMatch(p, q));
  const otherTab = S.tab === "bmc" ? "studio" : "bmc";
  const other = q ? lists[otherTab].filter((p) => hasMatch(p, q)).length : 0;
  const nLoose = S.tab === "bmc" && S.sc.bmcLoose ? S.sc.bmcLoose.length : 0;
  const meta = (p) => (p.loadError ? "⚠︎ cartella non letta" : S.sc.namesOnly ? "…" : `${p.files.length} ${p.files.length === 1 ? "documento" : "documenti"}${p.lastDate ? " · ultimo " + itDate(p.lastDate) : ""}`);
  $("#items").replaceChildren(...[
    nLoose ? h("a", { class: "banner quiet", href: "#/bmcfiles" }, `📄 ${nLoose} file nella cartella BMC ›`) : null,
    ...ps.map((p) => h("a", { class: "pitem" + (p.path === active ? " active" : ""), href: "#/p/" + encodeURIComponent(p.path) },
      h("span", { class: "pav" }, p.name.split(" ").filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("")),
      h("span", { class: "pbody" }, h("span", { class: "pname" }, p.name), h("span", { class: "pmeta" }, meta(p))),
      h("span", { class: "pgo" }, "›"))),
    ps.length ? null : h("p", { class: "muted pad" }, q ? "Nessun risultato in questo elenco." : S.tab === "bmc" ? "Nessun paziente BMC. Usa “+ Nuovo BMC”." : "Nessun paziente."),
    other ? h("button", { class: "btn small otherhit", onclick: () => { setTab(otherTab); renderItems(); } }, `${other} ${other === 1 ? "risultato" : "risultati"} in ${label[otherTab]} ›`) : null,
  ].filter(Boolean));
}

function viewBmcFiles() {
  const fl = S.sc.bmcLoose || [];
  return h("section", {}, h("div", { class: "card" }, h("h2", {}, "File nella cartella BMC"),
    h("p", { class: "muted" }, "Documenti che stanno direttamente nella cartella BMC (contratti, modelli…): non appartengono a un paziente."),
    fl.length ? h("ul", { class: "files" }, fl.map((f) => fileRow(f))) : h("p", { class: "muted" }, "Nessuno.")));
}// ---------- home (desktop, nessun paziente selezionato) ----------
function viewHome() {
  const n = allPatients().reduce((a, p) => a + p.files.length, 0);
  return h("section", { class: "card homecard" },
    h("h2", {}, "Gestionale pazienti"),
    h("p", {}, `${S.sc.patients.length} pazienti dello Studio · ${S.sc.bmc.length} pazienti BMC · ${n} documenti.`),
    h("p", { class: "muted" }, "Seleziona un paziente dall'elenco, oppure creane uno nuovo."),
    h("div", { class: "btnrow wrap", style: "justify-content:center" }, h("a", { class: "btn primary", href: "#/paziente" }, "+ Nuovo paziente"), h("a", { class: "btn small", href: "#/paziente/bmc" }, "+ Nuovo paziente BMC")));
}

// ---------- scheda paziente ----------
const VIEW_MIME = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", txt: "text/plain" };
// PDF e immagini: si aprono nel visualizzatore del browser. Word/Excel: nel visualizzatore online di OneDrive.
async function openFile(f) {
  const w = window.open("", "_blank");
  const go = (url) => { if (w) w.location = url; else location.href = url; };
  try {
    const type = VIEW_MIME[extOf(f.name)];
    if (type) go(URL.createObjectURL(new Blob([await S.drive.blob(f.path)], { type })));
    else if (f.webUrl) go(f.webUrl);
    else go(await S.drive.downloadUrl(f.path));
  } catch (e) { if (w) w.close(); toast("Impossibile aprire il file: " + e.message, true); }
}
// Apre il file nell'app desktop (Word/Excel) partendo dalla copia su OneDrive. Sperimentale.
function appLink(f) {
  const scheme = { docx: "ms-word", doc: "ms-word", dotx: "ms-word", xlsx: "ms-excel", xls: "ms-excel" }[extOf(f.name)];
  if (!scheme || !f.driveId || S.drive.isDemo) return null;
  return { label: scheme === "ms-word" ? "Word" : "Excel", href: `${scheme}:ofe|u|https://d.docs.live.net/${f.driveId.toLowerCase()}/${f.path.split("/").map(encodeURIComponent).join("/")}` };
}
// Documenti creati dal gestionale: accanto al file Word, in "<paziente>/.modifica/<nome file>.json", restano i dati con cui riaprirli.
// La cartella inizia con "." quindi l'elenco dei documenti non la mostra.
const editPath = (p, fileName) => join(p.path, ".modifica", fileName + ".json");
S.editNames = {};
function editableNames(p) { // nomi dei documenti che si possono riaprire (letti una volta sola per paziente)
  return (S.editNames[p.path] ||= S.drive.list(join(p.path, ".modifica"))
    .then((items) => new Set(items.filter((x) => !x.isFolder && /\.json$/i.test(x.name)).map((x) => x.name.slice(0, -5))))
    .catch(() => new Set()));
}
async function saveEditData(p, fileName, kind, d) {
  try { await S.drive.writeJson(editPath(p, fileName), { v: 1, kind, salvato: new Date().toISOString(), d }); }
  catch (e) { console.warn("dati di modifica non salvati", e); toast("Documento salvato, ma non potrai riaprirlo per modificarlo: " + e.message, true); }
  delete S.editNames[p.path];
}
// ---- Lettura di un Word fatto dal gestionale (per i documenti salvati prima dei "dati di modifica") ----
// Un .docx è uno zip: si legge solo "word/document.xml" e se ne ricava titolo, paziente, data e testo.
async function leggiPartiZip(buf, nomeParte) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("non è un file Word");
  const n = dv.getUint16(e + 10, true); let off = dv.getUint32(e + 16, true);
  for (let i = 0; i < n && dv.getUint32(off, true) === 0x02014b50; i++) {
    const metodo = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true);
    const nl = dv.getUint16(off + 28, true), el = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
    if (new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nl)) === nomeParte) {
      const ini = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const dati = u8.subarray(ini, ini + csize);
      if (metodo === 0) return new TextDecoder().decode(dati);
      if (typeof DecompressionStream === "undefined") throw new Error("questo browser non sa leggere il file");
      return new TextDecoder().decode(await new Response(new Blob([dati]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
    }
    off += 46 + nl + el + cl;
  }
  throw new Error("contenuto del Word non trovato");
}
const deXml = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
function paragrafiDocx(xml, marca = false) { // testo di ogni paragrafo del corpo (le tabelle di logo e timbro sono escluse); con marca=true grassetto, corsivo e sottolineato tornano tra segni
  const corpo = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, "");
  return [...corpo.matchAll(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g)].map((m) => {
    const parti = [];
    for (const r of m[0].matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
      const t = [...r[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>/g)].map((x) => (x[1] === undefined ? "\t" : x[1])).join("");
      if (!t) continue;
      const pr = marca ? (r[0].match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [""])[0] : "";
      const f = { b: /<w:b\/>|<w:b w:val="(?:1|true|on)"\/>/.test(pr), i: /<w:i\/>|<w:i w:val="(?:1|true|on)"\/>/.test(pr), u: /<w:u [^>]*w:val="(?!none)/.test(pr) };
      const ult = parti[parti.length - 1];
      if (ult && ult.b === f.b && ult.i === f.i && ult.u === f.u) ult.t += t; else parti.push({ t, ...f }); // pezzi vicini con lo stesso stile si uniscono
    }
    const segna = (x) => { // i segni vanno attorno al testo, non agli spazi ai bordi
      const [, a, c, z] = /^(\s*)([\s\S]*?)(\s*)$/.exec(x.t);
      if (!c) return x.t;
      let r = c; if (x.u) r = "__" + r + "__"; if (x.i) r = "_" + r + "_"; if (x.b) r = "*" + r + "*";
      return a + r + z;
    };
    return deXml(parti.map(segna).join(""));
  });
}
function datiDaParagrafi(par, fileName, parB = par) {
  const iP = par.findIndex((t) => /^Paziente: /.test(t));
  const iD = par.findIndex((t, i) => i > iP && /^Data: \d{2}\/\d{2}\/\d{4}$/.test(t));
  if (iP < 0 || iD < 0) throw new Error("non ha la forma dei documenti del gestionale");
  const dataIt = par[iD].slice(6), [g, m, a] = dataIt.split("/");
  let iF = par.length; // riga finale "luogo, data": l'ultima che finisce con la data
  for (let i = par.length - 1; i > iD; i--) if (par[i] === dataIt || par[i].endsWith(", " + dataIt)) { iF = i; break; }
  const titoloDoc = par.slice(0, iP).filter(Boolean).pop() || "";
  const dalNome = (fileName.match(/^\d{4}_\d{2}_\d{2}_([^_]+)_/) || [])[1] || "";
  const tipo = CONFIG.docTypes.find((t) => sanitizeName(t) === dalNome) || CONFIG.docTypes.find((t) => t.toUpperCase() === titoloDoc) || CONFIG.docTypes[0];
  return {
    tipo, data: `${a}-${m}-${g}`, titolo: titoloDoc && titoloDoc !== tipo.toUpperCase() ? titoloDoc : "",
    testo: parB.slice(iD + 1, iF).join("\n"), paziente: par[iP].slice(10),
    extraLines: par.slice(iP + 1, iD).map((t) => { const k = t.indexOf(": "); return k > 0 ? [t.slice(0, k), t.slice(k + 2)] : null; }).filter(Boolean),
  };
}
async function importaDocx(p, fileName) {
  const blob = await S.drive.blob(join(p.path, fileName));
  const xml = await leggiPartiZip(await blob.arrayBuffer(), "word/document.xml");
  return datiDaParagrafi(paragrafiDocx(xml), fileName, paragrafiDocx(xml, true));
}
// OneDrive può rifiutare di sostituire un file "bloccato" (errore 423: aperto in Word o in anteprima, o chiuso da pochi minuti).
// Prima si riprova da soli un paio di volte (il blocco spesso passa in pochi secondi).
async function caricaRiprovando(p, nome, blob, conflict) {
  for (let i = 0; ; i++) {
    try { return await S.drive.upload(p.path, nome, blob, conflict); }
    catch (e) { if (e.status !== 423 || i >= 2) throw e; await new Promise((r) => setTimeout(r, 2500 * (i + 1))); }
  }
}
function dialogoBloccato(nomi) {
  return new Promise((res) => {
    const fine = (v) => () => { close(); res(v); };
    const close = modal("OneDrive non permette di sostituire il file",
      h("div", {}, h("p", {}, nomi.join(" · ")),
        h("p", { class: "muted small" }, "OneDrive lo segnala come bloccato. Succede se il file è aperto in Word o in un'anteprima, ma anche per qualche minuto dopo averlo chiuso (anche da un altro dispositivo). Riprova tra poco, oppure salva una copia nuova: l'originale non viene toccato.")),
      [h("button", { class: "btn", onclick: fine("annulla") }, "Annulla"),
       h("button", { class: "btn", onclick: fine("copia") }, "Salva come copia"),
       h("button", { class: "btn primary", onclick: fine("riprova") }, "Riprova")]);
  });
}
const nomeDelGestionale = (n) => { const m = n.match(/^\d{4}_\d{2}_\d{2}_([^_]+)_/); return !!m && CONFIG.docTypes.some((t) => sanitizeName(t) === m[1]); };
// ANTEPRIMA: mostra il contenuto in sola lettura da una copia scaricata. Il file su OneDrive non viene aperto
// (niente Word online, niente blocchi): PDF e immagini si vedono nel browser; un Word si vede dal suo PDF gemello
// (se aggiornato) oppure come testo.
async function anteprima(p, f) {
  const ext = extOf(f.name);
  let gemello = null;
  if (ext === "docx") {
    const pdf = p.files.find((x) => x.sub === f.sub && x.name === f.name.replace(/\.docx$/i, ".pdf"));
    // il PDF vale solo se non è più vecchio del Word (altrimenti mostrerebbe una versione superata)
    if (pdf && (!f.modified || !pdf.modified || new Date(pdf.modified) >= new Date(f.modified) - 120000)) gemello = pdf;
  }
  const target = gemello || f, type = VIEW_MIME[extOf(target.name)];
  if (type) {
    const w = window.open("", "_blank");
    try {
      const url = URL.createObjectURL(new Blob([await S.drive.blob(target.path)], { type }));
      if (w) w.location = url; else location.href = url;
    } catch (e) { if (w) w.close(); toast("Impossibile aprire l'anteprima: " + e.message, true); }
    return;
  }
  if (ext !== "docx") return toast("Anteprima non disponibile per questo tipo di file.");
  const done = busy("Preparo l'anteprima…");
  let testo;
  try { testo = paragrafiDocx(await leggiPartiZip(await (await S.drive.blob(f.path)).arrayBuffer(), "word/document.xml")).join("\n"); }
  catch (e) { done(); return toast("Anteprima non riuscita: " + e.message, true); }
  done();
  const close = modal(f.name, h("div", { class: "evmodal" },
    h("p", { class: "muted small" }, "Sola lettura: solo il testo del Word, senza logo e impaginazione. Il file non è stato aperto."),
    h("div", { style: "white-space:pre-wrap" }, testo.trim() || "(documento vuoto)")), [h("button", { class: "btn primary", onclick: () => close() }, "Chiudi")]);
  document.querySelector(".modal:last-of-type")?.classList.add("wide");
}
// Apre il documento nel modulo di creazione, con i dati salvati.
function viewEditDoc(key, fileName) {
  const p = patientByKey(key);
  const box = h("section", {}, h("div", { class: "card" }, h("div", { class: "spinner" })));
  if (!p) return h("section", { class: "card" }, h("p", {}, "Paziente non trovato."), h("a", { class: "btn", href: "#/" }, "Torna all'elenco"));
  const back = h("a", { class: "btn", href: "#/p/" + encodeURIComponent(p.path) }, "Torna al paziente");
  S.drive.readJson(editPath(p, fileName)).then(async (rec) => {
    let d = rec && rec.d, letto = false;
    if (!d) { // documento fatto prima dei "dati di modifica": si rilegge il testo dal file Word
      try { d = await importaDocx(p, fileName); letto = true; }
      catch (e) { return box.replaceChildren(h("div", { class: "card" }, h("p", {}, "Non riesco a leggere questo documento per modificarlo: " + e.message + ". Se è stato creato fuori dal gestionale o è stato cambiato in Word, va rifatto o modificato in Word."), back)); }
    }
    box.replaceChildren(...viewNewDoc(key, { fileName, d }).childNodes);
    if (letto) toast("Testo letto dal file Word: controllalo prima di salvare.");
  }).catch((e) => box.replaceChildren(h("div", { class: "card" }, h("p", {}, "Errore: " + e.message), back)));
  return box;
}
// Icone dei pulsanti: tutte della stessa misura (tratto 1.8, 20 px)
const ICONE = {
  occhio: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  etichetta: '<path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  matita: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
  condividi: '<path d="M12 15V3"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  word: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M7 8.5l2 7 3-7 3 7 2-7"/>',
};
function icona(k) { const s = h("span", { class: "ico" }); s.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONE[k]}</svg>`; return s; }
const iconBtn = (k, titolo, extra = {}, tag = "button") => h(tag, { class: "ibtn", title: titolo, "aria-label": titolo, ...extra }, icona(k));
function fileRow(f, withMeta = true, p = null) {
  const ap = appLink(f);
  const studio = p && p.group !== "BMC";
  const ed = studio && !f.sub && /\.docx$/i.test(f.name) // solo pazienti dello Studio, file nella cartella principale
    ? iconBtn("matita", "Modifica: riapri il documento nell'app", { style: "visibility:hidden", href: "#/modifica/" + encodeURIComponent(p.path) + "/" + encodeURIComponent(f.name) }, "a") : null;
  if (ed) editableNames(p).then((s) => { if (s.has(f.name) || nomeDelGestionale(f.name)) ed.style.visibility = ""; }); // dati salvati, oppure nome fatto dal gestionale (si rilegge il Word)
  // Eventi: etichetta con il nome dell'evento e tasto per collegare il file (solo pazienti dello Studio)
  const tag = h("span", { class: "fmeta" });
  const evBtn = studio ? iconBtn("etichetta", "Collega a un evento", { onclick: () => eventDialog(p, f) }) : null;
  if (evBtn) loadMeta(p).then((meta) => { const ev = meta.eventi.find((e) => e.files.includes(relPath(p, f.path))); if (ev) tag.textContent = "Evento: " + ev.titolo; });
  const vuoto = () => h("span", { class: "ibtn vuoto" }); // segnaposto: i pulsanti restano allineati tra una riga e l'altra
  // Un Word dello Studio si guarda in anteprima (sola lettura): toccarlo non lo apre su OneDrive e non lo blocca
  const tocco = studio && /\.docx$/i.test(f.name) ? () => anteprima(p, f) : () => openFile(f);
  return h("li", { class: "frow" },
    h("button", { class: "file", onclick: tocco },
      h("span", { class: "ficon" }, icon(f.name)),
      h("span", { class: "fbody" }, h("span", { class: "fname" }, f.name), withMeta ? h("span", { class: "fmeta" }, [f.date ? itDate(f.date) : "", fmtSize(f.size)].filter(Boolean).join(" · ")) : null, tag)),
    h("span", { class: "acts" },
      studio ? iconBtn("occhio", "Anteprima (sola lettura, non apre il file)", { onclick: () => anteprima(p, f) }) : vuoto(),
      evBtn || vuoto(),
      ed || vuoto(),
      ap ? (ap.label === "Word" ? iconBtn("word", "Apri in Word (sperimentale)", { href: ap.href }, "a") : h("a", { class: "btn small appbtn", href: ap.href, title: "Apri nell'app " + ap.label + " (sperimentale)" }, ap.label)) : vuoto(),
      iconBtn("condividi", "Condividi", { onclick: () => shareExisting(f) })));
}
async function openFolderOnline(path, known) {
  if (known) { window.open(known, "_blank"); return; } // indirizzo già noto: apertura immediata
  const w = window.open("", "_blank");
  try {
    const it = await S.drive.stat(path);
    if (it && it.webUrl && w) w.location = it.webUrl; else { if (w) w.close(); toast("Link OneDrive non disponibile" + (S.drive.isDemo ? " in demo" : "")); }
  } catch (e) { if (w) w.close(); toast(e.message, true); }
}

// Scheda a riquadri per i pazienti dello Studio. I pazienti BMC restano con la scheda di sempre (non si toccano).
// Fascia in testata: allergie, terapia e consensi sempre in vista; la terapia lunga si riassume (primi 2 + "+N") e si apre con un tocco.
const nomeFarmaco = (x) => [x.nome, x.forma && x.forma.toLowerCase(), x.dose].filter(Boolean).join(" ");
function testataClinica(p, azioni) {
  const sub = h("div", { class: "sub muted small" });
  const strip = h("div", { class: "strip" });
  const wrap = h("div", { class: "head2" },
    h("div", { class: "hname" }, h("a", { class: "btn small pback", href: "#/" }, "‹ Elenco"), h("div", {}, h("h1", {}, p.name), sub)),
    strip, h("div", { class: "hacts" }, azioni));
  const pill = (cls, label, text, ...extra) => h("div", { class: "pill " + cls }, h("div", { class: "pmain" }, h("small", {}, label), h("b", { class: "pt", title: text }, text)), ...extra);
  const disegna = (meta) => {
    const sn = meta.sanitari || {}, an = meta.anagrafica || {};
    sub.textContent = [({ M: "Maschio", F: "Femmina" }[an.sesso] || ""), age(an.nascita), S.sc.namesOnly ? "" : `${p.files.filter((f) => f.sub || !(meta.consensi || []).some((r) => r.file === f.name)).length} documenti`].filter(Boolean).join(" · ");
    const al = (sn.allergie || "").trim();
    const farm = [...(sn.terapiaFarmaci || []).map(nomeFarmaco), ...(sn.terapia || "").split(/\n+/).map((x) => x.trim()).filter(Boolean)];
    let terapia;
    if (!farm.length) terapia = pill("vuoto", "Terapia", "nessuna indicata");
    else {
      const pop = h("div", { class: "pop", onclick: (e) => e.stopPropagation() }, h("h3", {}, `Terapia in corso (${farm.length} ${farm.length === 1 ? "farmaco" : "farmaci"})`), h("ol", {}, farm.map((f) => h("li", {}, f))));
      terapia = pill("te", farm.length > 2 ? `Terapia · ${farm.length} farmaci` : "Terapia", farm.slice(0, 2).join(", "),
        farm.length > 2 ? h("span", { class: "more" }, "+" + (farm.length - 2)) : null, farm.length > 2 ? h("span", { class: "chev" }, "▾") : null, farm.length > 2 ? pop : null);
      if (farm.length > 2) { terapia.classList.add("click"); terapia.onclick = () => pop.classList.toggle("open"); }
    }
    const fatti = CONSENSI.filter((c) => consensoFirmato(meta, c.id)).length;
    strip.replaceChildren(
      al ? pill("al", "Allergie", al) : pill("vuoto", "Allergie", "nessuna indicata"),
      terapia,
      pill(fatti === CONSENSI.length ? "ok" : fatti ? "am" : "vuoto", "Consensi", `${fatti} su ${CONSENSI.length} firmati`));
  };
  const onMeta = (ev) => { if (!wrap.isConnected) { document.removeEventListener("metasalvata", onMeta); document.removeEventListener("click", chiudi); return; } if (ev.detail === p.path) loadMeta(p).then(disegna); };
  const chiudi = () => wrap.querySelectorAll(".pop.open").forEach((x) => x.classList.remove("open"));
  document.addEventListener("metasalvata", onMeta); document.addEventListener("click", (e) => { if (!e.target.closest(".pill.click")) chiudi(); });
  loadMeta(p).then(disegna);
  return wrap;
}

function viewPatient(key) {
  const p = patientByKey(key);
  if (!p || p.group === "BMC") return viewPatientClassico(key);
  const pk = encodeURIComponent(p.path);
  const pick = (cap) => {
    const inp = h("input", { type: "file", multiple: true, accept: cap ? "image/*" : "", capture: cap ? "environment" : null, hidden: true,
      onchange: () => inp.files.length && attachFlow(p, [...inp.files]) });
    document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
  };
  const folderBtn = h("button", { class: "btn", title: "Apri la cartella del paziente su OneDrive", onclick: () => openFolderOnline(p.path, folderBtn.dataset.url) }, "📁 Cartella");
  S.drive.stat(p.path).then((it) => { if (it && it.webUrl) folderBtn.dataset.url = it.webUrl; }).catch(() => {});
  // I consensi firmati stanno nel riquadro Consensi, non tra i Documenti.
  const docBox = h("div", { class: "docwrap" });
  const disegnaDoc = (meta) => {
    const esclusi = new Set(((meta && meta.consensi) || []).map((r) => r.file).filter(Boolean));
    const files = p.files.filter((f) => f.sub || !esclusi.has(f.name));
    const groups = new Map();
    for (const f of files) { if (!groups.has(f.sub)) groups.set(f.sub, []); groups.get(f.sub).push(f); }
    const keys = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "it")));
    docBox.replaceChildren(...(files.length ? keys.map((k) => h("div", { class: "card" },
      h("h4", {}, k ? "📁 " + k : "Documenti" + (keys.length === 1 ? ` (${files.length})` : "")),
      h("ul", { class: "files" }, groups.get(k).map((f) => fileRow(f, true, p))))) :
      [h("div", { class: "card" }, h("h4", {}, "Documenti"), h("p", { class: "muted" }, "Cartella vuota. Crea un documento o allega un file."))]));
  };
  if (S.sc.namesOnly) docBox.append(h("div", { class: "card" }, h("h4", {}, "Documenti"), h("div", { class: "spinner" })));
  else if (p.loadError) docBox.append(h("div", { class: "card" }, h("p", {}, "⚠︎ Non sono riuscito a leggere i documenti di questo paziente. Premi ⟳ in alto per riprovare.")));
  else {
    docBox.append(h("div", { class: "card" }, h("h4", {}, "Documenti"), h("div", { class: "spinner" })));
    loadMeta(p).then(disegnaDoc);
    const riDisegna = (ev) => { if (!docBox.isConnected) return document.removeEventListener("metasalvata", riDisegna); if (ev.detail === p.path) loadMeta(p).then(disegnaDoc); };
    document.addEventListener("metasalvata", riDisegna);
  }
  const documenti = docBox;
  return h("section", { class: "pwide" },
    testataClinica(p, [
      h("a", { class: "btn primary", href: "#/nuovo/" + pk }, "📝 Nuovo documento"),
      richiesteUI().btnRichiedi(p),
      h("button", { class: "btn", onclick: () => pick(false) }, "📎 Allega"),
      h("button", { class: "btn", onclick: () => scanFlow(p) }, "📷 Foto"),
      matchMedia("(pointer: coarse)").matches ? null : h("button", { class: "btn", onclick: () => qrFlow(p) }, "📲 Da telefono"),
      folderBtn]),
    h("div", { class: "pgrid" },
      h("div", { class: "pc c3 ab", "data-ic": "user" }, cardAnagrafica(p)),
      h("div", { class: "pc c6 main ab", "data-ic": "heart" }, cardSanitari(p)),
      h("div", { class: "pc c3 quiet ab", "data-ic": "cal" }, cardEventi(p)),
      h("div", { class: "pc c8 main stack", "data-ic": "file" }, documenti),
      h("div", { class: "pc c4 stack", "data-ic": "pill" }, cardFarmaci(p)),
      h("div", { class: "pc c6 quiet", "data-ic": "sign" }, cardConsensi(p)),
      h("div", { class: "pc c6", "data-ic": "lock" }, cardNote(p))),
    h("div", { class: "card subtle" },
      h("button", { class: "btn small", onclick: () => movePatient(p, true) }, "➡︎ Sposta tra i pazienti BMC"),
      h("button", { class: "btn small", onclick: () => hideFolder(p) }, "Nascondi dall'elenco"),
      h("span", { class: "muted small" }, " Non cancella nulla: la cartella resta su OneDrive.")));
}

function viewPatientClassico(key) {
  const p = patientByKey(key);
  const pk = p && encodeURIComponent(p.path);
  if (!p) return h("section", { class: "card" }, h("p", {}, "Paziente non trovato."), h("a", { class: "btn", href: "#/" }, "Torna all'elenco"));
  const pick = (cap) => {
    const inp = h("input", { type: "file", multiple: true, accept: cap ? "image/*" : "", capture: cap ? "environment" : null, hidden: true,
      onchange: () => inp.files.length && attachFlow(p, [...inp.files]) });
    document.body.append(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
  };
  const groups = new Map();
  for (const f of p.files) { if (!groups.has(f.sub)) groups.set(f.sub, []); groups.get(f.sub).push(f); }
  const keys = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "it")));
  // l'indirizzo della cartella su OneDrive si prepara subito, così il pulsante apre senza attese
  const folderBtn = h("button", { class: "btn small", title: "Apri la cartella del paziente su OneDrive", onclick: () => openFolderOnline(p.path, folderBtn.dataset.url) }, "📁 Apri cartella");
  S.drive.stat(p.path).then((it) => { if (it && it.webUrl) folderBtn.dataset.url = it.webUrl; }).catch(() => {});
  return h("section", {},
    h("div", { class: "phead" }, h("div", { class: "pheadname" }, p.name, p.group === "BMC" ? h("span", { class: "badge" }, "BMC") : null), folderBtn),
    h("div", { class: "card" },
      h("p", { class: "muted" }, S.sc.namesOnly ? "Carico i documenti…" : `${p.files.length} documenti`),
      h("div", { class: "btnrow wrap" },
        p.group === "BMC" ? h("a", { class: "btn primary", href: "#/bmc/" + pk }, "📋 Nuovo referto BMC") : null,
        h("a", { class: p.group === "BMC" ? "btn" : "btn primary", href: "#/nuovo/" + pk }, "📝 Nuovo documento"),
        p.group === "BMC" ? null : richiesteUI().btnRichiedi(p),
        h("button", { class: "btn", onclick: () => pick(false) }, "📎 Allega file"),
        h("button", { class: "btn", onclick: () => scanFlow(p) }, "📷 Scatta foto"),
        matchMedia("(pointer: coarse)").matches ? null : h("button", { class: "btn", onclick: () => qrFlow(p) }, "📲 Foto dal telefono"),
      )),
    cardAnagrafica(p), p.group === "BMC" ? null : cardSanitari(p), p.group === "BMC" ? null : cardFarmaci(p), p.group === "BMC" ? null : richiesteUI().cardRichieste(p), p.group === "BMC" ? null : cardEventi(p), cardNote(p), // i pazienti BMC non si toccano: niente dati sanitari
    S.sc.namesOnly ? h("div", { class: "card" }, h("h4", {}, "Documenti"), h("div", { class: "spinner" })) :
    p.loadError ? h("div", { class: "card" }, h("p", {}, "⚠︎ Non sono riuscito a leggere i documenti di questo paziente. Premi ⟳ in alto per riprovare.")) :
    p.files.length ? keys.map((k) => h("div", { class: "card" },
      k ? h("h4", {}, "📁 " + k) : h("h4", {}, "Documenti"),
      h("ul", { class: "files" }, groups.get(k).map((f) => fileRow(f, true, p))))) :
      h("div", { class: "card" }, h("p", { class: "muted" }, "Cartella vuota. Crea un documento o allega un file.")),
    p.group === "BMC" ? null : cardConsensi(p),
    h("div", { class: "card subtle" },
      h("button", { class: "btn small", onclick: () => movePatient(p, p.group !== "BMC") }, p.group === "BMC" ? "↩︎ Sposta tra i pazienti dello Studio" : "➡︎ Sposta tra i pazienti BMC"),
      h("button", { class: "btn small", onclick: () => hideFolder(p) }, "Nascondi dall'elenco"),
      h("span", { class: "muted small" }, " Non cancella nulla: la cartella resta su OneDrive.")));
}

async function hideFolder(p) {
  try { await saveSettings((st) => { st.hiddenFolders = [...new Set([...st.hiddenFolders, ...p.folders])]; }); }
  catch (e) { return toast("Impostazioni non salvate: " + e.message, true); }
  S.sc = applyHidden(S.raw || S.sc);
  if (location.hash === "#/" || location.hash === "") render(); else location.hash = "#/";
}

// Sposta la cartella di un paziente tra Studio e BMC (con tutto il contenuto; nulla viene cancellato).
function movePatient(p, toBmc) {
  if (p.folders.length !== 1) return toast("Questo paziente ha più cartelle (anche in .Pazienti): spostalo a mano da OneDrive.", true);
  const destRoot = toBmc ? CONFIG.bmcPath : CONFIG.rootPath;
  const close = modal("Sposta " + p.name,
    h("p", {}, `La cartella “${p.name}” con tutti i suoi documenti passerà ${toBmc ? "tra i pazienti BMC (cartella BMC)" : "tra i pazienti dello Studio"}. Nessun file viene cancellato o modificato.`),
    [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
     h("button", { class: "btn primary", onclick: async () => {
       close();
       const done = busy("Sposto la cartella…");
       const old = p.path, newPath = join(destRoot, p.name);
       try {
         await S.drive.ensureFolder(destRoot);
         if (await S.drive.stat(newPath)) throw new Error("In quell'elenco esiste già un paziente con lo stesso nome.");
         await S.drive.move(old, destRoot);
       } catch (e) { done(); return toast("Non spostato: " + e.message, true); }
       delete S.meta[old];
       const moved = { ...p, path: newPath, folders: [newPath], group: toBmc ? "BMC" : "", files: p.files.map((f) => ({ ...f, path: newPath + f.path.slice(old.length) })) };
       patchScan((sc) => {
         sc.patients = sc.patients.filter((x) => x.path !== old); sc.bmc = sc.bmc.filter((x) => x.path !== old);
         (toBmc ? sc.bmc : sc.patients).push(moved); (toBmc ? sc.bmc : sc.patients).sort(byNameIt);
       });
       saveCache(); done();
       toast(toBmc ? "Spostato tra i pazienti BMC" : "Spostato tra i pazienti dello Studio");
       location.hash = "#/p/" + encodeURIComponent(newPath);
       refresh(true, true);
     } }, "Sposta")]);
}// ---------- allegati ----------
function attachFlow(p, files) {
  let rename = true;
  const hasDate = (n) => /^\d{4}[_\-.]\d{2}[_\-.]\d{2}/.test(n);
  const target = (f) => {
    let n = f.name;
    if (/^(image|img|photo|foto)[_\-\s]*\d*\.\w+$/i.test(n)) n = "Foto" + n.slice(n.lastIndexOf("."));
    return rename && !hasDate(n) ? `${todayISO().replace(/-/g, "_")}_${n}` : n;
  };
  const listEl = h("ul", { class: "files" });
  const upd = () => listEl.replaceChildren(...files.map((f) => h("li", { class: "plain" }, icon(f.name) + " " + target(f), h("span", { class: "muted small" }, " · " + fmtSize(f.size)))));
  upd();
  const cb = h("input", { type: "checkbox", checked: true, onchange: (e) => { rename = e.target.checked; upd(); } });
  const evSel = eventSelect(p);
  const close = modal(`Allega a ${p.name}`,
    h("div", {}, listEl, h("label", { class: "check" }, cb, " Aggiungi la data davanti al nome (AAAA_MM_GG_…)"), evSel && evSel.box),
    [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
     h("button", { class: "btn primary", onclick: async () => {
        close();
        const ups = [];
        const done = busy("Carico i file…");
        try {
          let i = 0;
          for (const f of files) {
            done.set(`Carico ${++i}/${files.length}: ${f.name}`);
            ups.push(await S.drive.upload(p.path, sanitizeName(target(f)).replace(/ (\.\w+)$/, "$1"), f, "rename", (x) => done.set(`Carico ${i}/${files.length}: ${Math.round(x * 100)}%`)));
          }
          toast("File salvati nella cartella del paziente");
        } catch (e) { toast("Errore nel caricamento: " + e.message, true); }
        await linkAfterSave(p, evSel, ups);
        done(); addLocalFiles(p, ups); saveCache(); if (route().name === "p") render(); refresh(true, true);
      } }, "Allega")]);
}

// ---------- foto (scansione di pagine) ----------
// Rimpicciolisce la foto (quelle dell'iPhone sono molto pesanti) e la raddrizza secondo l'orientamento.
async function shrinkPhoto(file, maxSide = 2000, quality = 0.82) {
  let src, w, h0;
  if (window.createImageBitmap) { src = await createImageBitmap(file, { imageOrientation: "from-image" }); w = src.width; h0 = src.height; }
  else { src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("foto non leggibile")); im.src = URL.createObjectURL(file); }); w = src.naturalWidth; h0 = src.naturalHeight; }
  const k = Math.min(1, maxSide / Math.max(w, h0));
  const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h0 * k);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", quality));
  return { blob, dataUrl: c.toDataURL("image/jpeg", quality), w: c.width, h: c.height };
}

// Fotocamera: si scelgono le pagine una alla volta, poi un solo PDF oppure foto separate (scelta fatta qui).
function scanFlow(p) {
  const pages = [];
  let mode = "pdf";
  const thumbs = h("div", { class: "thumbs" });
  const info = h("div", { class: "muted small" });
  const save = h("button", { class: "btn primary", disabled: true }, "Salva");
  const upd = () => {
    thumbs.replaceChildren(...pages.map((pg, i) => h("div", { class: "thumb" }, h("img", { src: pg.dataUrl, alt: "Pagina " + (i + 1) }),
      h("button", { class: "x", "aria-label": "Togli la pagina " + (i + 1), onclick: () => { pages.splice(i, 1); upd(); } }, "✕"))));
    info.textContent = pages.length ? `${pages.length} ${pages.length === 1 ? "pagina" : "pagine"}` : "Nessuna foto ancora.";
    save.disabled = !pages.length;
  };
  const scatta = () => {
    const inp = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: async () => {
      const f = inp.files[0]; inp.remove(); if (!f) return;
      const done = busy("Preparo la foto…");
      try { pages.push(await shrinkPhoto(f)); upd(); } catch (e) { toast("Foto non letta: " + e.message, true); } finally { done(); }
    } });
    document.body.append(inp); inp.click();
  };
  const evSel = eventSelect(p);
  const radio = (v, t, d) => h("label", { class: "check" }, h("input", { type: "radio", name: "scanmode", value: v, checked: v === mode, onchange: () => (mode = v) }), " " + t, h("span", { class: "muted small" }, " " + d));
  const body = h("div", {},
    h("div", { class: "scanmode" }, radio("pdf", "Un PDF unico", "(una pagina per foto)"), radio("foto", "Foto separate", "(un file per foto)")),
    h("div", { class: "btnrow" }, h("button", { class: "btn", onclick: scatta }, "📷 Scatta una pagina")), info, thumbs, evSel && evSel.box);
  upd();
  const close = modal(`Foto per ${p.name}`, body, [h("button", { class: "btn", onclick: () => close() }, "Annulla"), save]);
  save.onclick = async () => {
    close();
    const done = busy("Preparo i file…");
    const ups = [];
    try {
      const day = todayISO().replace(/-/g, "_");
      if (mode === "pdf") {
        const blob = await buildPhotosPdf(pages);
        done.set("Carico il PDF…");
        ups.push(await S.drive.upload(p.path, sanitizeName(`${day}_Scansione.pdf`), blob, "rename"));
      } else {
        for (let i = 0; i < pages.length; i++) {
          done.set(`Carico ${i + 1}/${pages.length}…`);
          ups.push(await S.drive.upload(p.path, sanitizeName(`${day}_Foto_${i + 1}.jpg`), pages[i].blob, "rename"));
        }
      }
      toast(mode === "pdf" ? "PDF salvato nella cartella del paziente" : "Foto salvate nella cartella del paziente");
    } catch (e) { toast("Errore nel salvataggio: " + e.message, true); }
    await linkAfterSave(p, evSel, ups);
    done(); if (ups.length) { addLocalFiles(p, ups); saveCache(); if (route().name === "p") render(); refresh(true, true); }
  };
}

async function disegnaQr(box, url) {
  try {
    const { default: qrcode } = await import("./vendor/qrcode.mjs");
    const q = qrcode(0, "M"); q.addData(url); q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); // SVG generato dalla libreria, senza dati dell'utente
  } catch (e) { box.replaceChildren(h("p", { class: "warnmsg" }, "Non riesco a disegnare il codice: " + e.message)); }
}

// ---------- firma del paziente ----------
// Pagina aperta sul telefono o tablet del medico (stesso account OneDrive): firma, e il file passa da OneDrive al computer.
async function paginaFirma(token) {
  const esito = (txt, riprova) => document.body.append(h("div", { class: "signfull signdone" }, h("div", { class: "signhead" }, txt),
    h("div", { class: "btnrow" },
      riprova ? h("button", { class: "btn", onclick: () => location.reload() }, "Firma di nuovo") : null,
      h("button", { class: "btn primary", onclick: () => { location.href = location.pathname; } }, "Apri l'app"))));
  if (!/^[a-f0-9]{24}$/.test(token || "")) return esito("Link di firma non valido.");
  const r = await apriFirma({ titolo: "Firma del paziente", conferma: "Conferma firma" });
  if (!r) return esito("Firma annullata.", true);
  const done = busy("Invio la firma…");
  try {
    const folder = join(CONFIG.rootPath, CONFIG.appFolder, "firme");
    await S.drive.ensureFolder(folder);
    await S.drive.upload(folder, token + ".png", await (await fetch(r.dataUrl)).blob(), "replace");
    done(); esito("✓ Firma inviata. Restituisci il telefono al medico.");
  } catch (e) { done(); esito("Firma non inviata: " + e.message, true); }
}

// Dal computer: un QR che apre l'app sul telefono già sulla fotocamera di questo paziente.
// Le foto vanno su OneDrive direttamente dal telefono; il computer si aggiorna da solo.
async function qrFlow(p) {
  const url = location.origin + location.pathname + "#/p/" + encodeURIComponent(p.path) + "/scan";
  const box = h("div", { class: "qrbox" }, h("div", { class: "spinner" }));
  const body = h("div", {}, box,
    h("p", { class: "muted small" }, "Inquadra il codice con la fotocamera dell'iPhone e apri il link: si apre l'app sulla fotocamera. Scatta, salva, e il file compare qui da solo. L'app sul telefono deve essere già stata aperta una volta con lo stesso account."));
  const close = modal("Foto dal telefono · " + p.name, body, [h("button", { class: "btn", onclick: () => close() }, "Chiudi")]);
  await disegnaQr(box, url);
  const t = setInterval(() => { if (!document.body.contains(body)) clearInterval(t); else refresh(true, true); }, 6000);
}

// ---------- nuovo paziente ----------
function viewNewPatient(isBmc) {
  const root = isBmc ? CONFIG.bmcPath : CONFIG.rootPath;
  const pool = isBmc ? S.sc.bmc : S.sc.patients;
  const cog = h("input", { id: "cog", placeholder: "Cognome", autocapitalize: "words", autocomplete: "off" });
  const nom = h("input", { id: "nom", placeholder: "Nome", autocapitalize: "words", autocomplete: "off" });
  // Sesso: obbligatorio, lo scegli tu.
  const ses = h("select", { id: "ses", "aria-label": "Sesso" }, [["", "Scegli…"], ["M", "Maschio"], ["F", "Femmina"]].map(([v, t]) => h("option", { value: v }, t)));
  return h("section", { class: "card" },
    h("h2", {}, isBmc ? "Nuovo paziente BMC" : "Nuovo paziente"),
    h("p", { class: "muted" }, isBmc ? "Verrà creata la cartella “Cognome Nome” dentro la cartella BMC." : "Verrà creata la cartella “Cognome Nome” dentro la cartella Pazienti."),
    h("label", {}, "Cognome", cog), h("label", {}, "Nome", nom), h("label", {}, "Sesso", ses),
    h("div", { class: "btnrow" },
      h("a", { class: "btn", href: "#/" }, "Annulla"),
      h("button", { class: "btn primary", onclick: async () => {
        const name = sanitizeName(`${cog.value} ${nom.value}`);
        if (!name) return toast("Inserisci almeno cognome o nome", true);
        if (!ses.value) return toast("Scegli il sesso del paziente", true);
        const path = join(root, name);
        const dup = pool.find((p) => norm(p.name) === norm(name));
        if (dup) { toast("Esiste già: apro la scheda"); location.hash = "#/p/" + encodeURIComponent(dup.path); return; }
        if (S.st.hiddenFolders.some((x) => norm(x.split("/").pop()) === norm(name))) return toast("Esiste già un paziente con questo nome, nascosto dall'elenco: ripristinalo da Impostazioni.", true);
        const done = busy("Creo la cartella…");
        let existed = false;
        try {
          existed = !!(await S.drive.stat(path));
          if (!existed) {
            try { await S.drive.mkdir(root, name); }
            catch (e) { if (e.status !== 404) throw e; await S.drive.ensureFolder(root); await S.drive.mkdir(root, name); }
          }
        } catch (e) { done(); return toast("Errore: " + e.message, true); }
        try { // nome e cognome vanno anche nell'anagrafica; se la scheda esiste già si completano solo i campi vuoti, mai si sovrascrive
          const np = { path };
          const meta = await loadMeta(np);
          if (meta.readError) throw new Error("non riesco a leggere i dati esistenti: " + meta.readError);
          const a = meta.anagrafica;
          let cambiato = false;
          if (!a.cognome && !a.nome) { a.cognome = cog.value.trim(); a.nome = nom.value.trim(); cambiato = true; }
          if (!a.sesso) { a.sesso = ses.value; cambiato = true; }
          if (cambiato) await saveMeta(np, meta);
        } catch (e) { toast("Paziente creato, ma l'anagrafica non è stata salvata: " + e.message, true); }
        done();
        if (existed) toast("La cartella esisteva già su OneDrive: l'ho aperta");
        addLocalPatient(isBmc, name, path); saveCache();
        location.hash = "#/p/" + encodeURIComponent(path);
        refresh(true, true);      } }, "Crea paziente")));
}

// ---------- nuovo documento ----------
const TEXTS = {
  Visita: "*Motivo della visita:*\n\n*Anamnesi:*\n\n*Esame obiettivo:*\n\n*Conclusioni e terapia:*\n",
  Certificato: "Si certifica che il/la paziente sopra indicato/a è stato/a visitato/a in data odierna e presenta:\n\n\nIl presente certificato viene rilasciato su richiesta dell'interessato/a per gli usi consentiti dalla legge.",
  Referto: "*Quesito clinico:*\n\n*Esame eseguito:*\n\n*Reperti:*\n\n*Conclusioni:*\n",
  Relazione: "Egregio Collega,\n\nsi relaziona in merito al/alla paziente sopra indicato/a.\n\n\nCordiali saluti.",
  Anamnesi: "*Anamnesi familiare:*\n\n*Anamnesi fisiologica:*\n\n*Anamnesi patologica remota:*\n\n*Anamnesi patologica prossima:*\n",
  Ricetta: "*Si prescrive:*\n\n",
  "Ricetta farmaci": "",
  Consenso: "Il/La sottoscritto/a, dopo aver ricevuto adeguata informazione, acconsente al trattamento proposto e al trattamento dei dati personali ai sensi del Reg. UE 2016/679.",
  Lettera: "", Nota: "",
};

function viewNewDoc(key, edit = null) { // edit = { fileName, d }: riapre un documento già salvato e ne sovrascrive i file
  const p = patientByKey(key);
  if (!p) return h("section", { class: "card" }, h("p", {}, "Paziente non trovato."));
  const d = edit ? { titolo: "", extraLines: [], ...edit.d } : { tipo: CONFIG.docTypes[0], data: todayISO(), titolo: "", testo: TEXTS[CONFIG.docTypes[0]] || "", paziente: p.name, extraLines: [] };
  let tpl = edit ? null : d.testo; // in modifica il testo è quello salvato: cambiare tipo non lo sostituisce
  // I modelli hanno le forme doppie ("il/la", "visitato/a"): con il sesso registrato diventano quelle giuste.
  let sessoPaz = "";
  const modello = (t) => adattaSesso(TEXTS[t] || "", sessoPaz);
  const prev = h("div", { class: "preview" });
  const upd = () => { prev.innerHTML = previewHtml(S.st.profile, d, esc, S.st.layout); };
  const tipo = h("select", { onchange: (e) => { d.tipo = e.target.value; aggiornaTipo(); if (d.testo === tpl || !d.testo.trim()) { tpl = modello(d.tipo); d.testo = tpl; ta.value = tpl; } upd(); } },
    CONFIG.docTypes.map((t) => h("option", { value: t }, t)));
  if (edit) tipo.value = d.tipo;
  const data = h("input", { type: "date", value: d.data, oninput: (e) => { d.data = e.target.value; upd(); } });
  const tit = h("input", { value: d.titolo || "", placeholder: "Titolo (se vuoto: tipo di documento)", oninput: (e) => { d.titolo = e.target.value; upd(); } });
  let nbToccato = !!d.nomeBreve; // se lo scrivi tu, non lo cambio più da solo
  const nb = h("input", { value: d.nomeBreve || "", maxlength: 40, placeholder: "es. nome del farmaco", autocomplete: "off", oninput: (e) => { d.nomeBreve = e.target.value; nbToccato = true; } });
  const ta = h("textarea", { rows: 14, value: d.testo, oninput: (e) => { d.testo = e.target.value; upd(); } });
  upd();
  // Dati anagrafici del paziente: se inseriti, si possono riportare nel documento
  const incl = { nascita: true, luogoNascita: true, cf: true };
  let anag = {};
  const anagBox = h("div", { class: "checks" });
  // "Nato il / Nata il", "Nato a / Nata a": l'etichetta segue il sesso
  const etichetta = (k, l) => (k === "nascita" ? etichettaNascita(anag.sesso) : k === "luogoNascita" ? etichettaLuogoNato(anag.sesso) : l);
  // Dati sanitari (solo pazienti dello Studio): caselle come per i dati anagrafici, non spuntate di partenza
  const sanVal = {};
  const sanBox = h("div", { class: "checks" });
  // Elenco su più righe → una riga sola: ogni voce chiude con un punto (senza raddoppiarlo se c'è già)
  const unaRiga = (t) => { const v = t.split("\n").map((r) => r.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
    return v.length < 2 ? v.join("") : v.map((r) => (/[.!?]$/.test(r) ? r : r.replace(/[;:,]$/, "") + ".")).join(" "); }; // una voce sola resta com'è
  let altre = []; // in modifica: righe del documento che non sono dati anagrafici (restano com'erano)
  const syncLines = () => { d.extraLines = [...ANAG_DOC.filter(([k]) => incl[k] && anag[k]).map(([k, l]) => [etichetta(k, l), k === "nascita" ? itDate(anag[k]) : anag[k]]), ...altre]; upd(); };
  // I dati sanitari spuntati finiscono nel testo della visita (in cima), così si possono correggere lì. Togliendo la spunta la riga sparisce, se non è stata modificata.
  const sanRighe = {};
  const sanToggle = (k, label, on) => {
    const righe = ta.value.split("\n");
    if (on) {
      const mie = new Set(Object.values(sanRighe)); let i = 0;
      while (i < righe.length && mie.has(righe[i])) i++; // dopo le righe già importate
      sanRighe[k] = "*" + label + ":* " + sanVal[k];
      righe.splice(i, 0, sanRighe[k]); if (i === 0) righe.splice(1, 0, ""); // riga vuota di separazione dal resto
    } else {
      const i = righe.indexOf(sanRighe[k]);
      if (i < 0) toast("Hai modificato quella riga: toglila a mano dal testo.");
      else { righe.splice(i, 1); if (!Object.keys(sanRighe).some((x) => x !== k) && righe[i] === "" && i === 0) righe.splice(0, 1); }
      delete sanRighe[k];
    }
    ta.value = d.testo = righe.join("\n"); upd();
  };
  loadMeta(p).then((meta) => { // in modifica le caselle partono da ciò che il documento ha già; nome e testo restano quelli salvati
    anag = meta.anagrafica;
    if (!edit) d.paziente = patientFullName(p, meta);
    sessoPaz = anag.sesso || "";
    if (!edit && sessoPaz && (d.testo === tpl || !d.testo.trim())) { tpl = modello(d.tipo); d.testo = tpl; ta.value = tpl; } // testo non ancora modificato: lo si adatta
    if (edit) {
      const gia = new Set((d.extraLines || []).map(([l]) => l));
      ANAG_DOC.forEach(([k, l]) => { incl[k] = gia.has(etichetta(k, l)); });
      altre = (d.extraLines || []).filter(([l]) => !ANAG_DOC.some(([k, ll]) => etichetta(k, ll) === l));
    }
    const avail = ANAG_DOC.filter(([k]) => anag[k]);
    anagBox.replaceChildren(...(avail.length ? [h("div", { class: "muted small full" }, "Dati del paziente da riportare nel documento:"), ...avail.map(([k, l]) =>
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!incl[k], onchange: (e) => { incl[k] = e.target.checked; syncLines(); } }), " " + etichetta(k, l)))] : []));
    if (!edit) syncLines(); // in modifica non si tocca nulla finché non cambi una casella
  });
  if (p.group !== "BMC") loadMeta(p).then((meta) => {
    const s = meta.sanitari || {};
    SANITARI_FIELDS.forEach(([k]) => { sanVal[k] = unaRiga(sanitariValore(s, k)); });
    if (edit) SANITARI_FIELDS.forEach(([k, l]) => { const r = ta.value.split("\n").find((x) => x.startsWith("*" + l + ":*")); if (r) sanRighe[k] = r; }); // voci già riportate nel testo
    sanBox.replaceChildren(h("div", { class: "muted small full" }, "Dati sanitari da riportare nel testo (poi li puoi modificare):"), ...SANITARI_FIELDS.map(([k, l]) =>
      h("label", { class: "check" + (sanVal[k] || sanRighe[k] ? "" : " muted") }, h("input", { type: "checkbox", checked: !!sanRighe[k], disabled: !sanVal[k] && !sanRighe[k], onchange: (e) => sanToggle(k, l, e.target.checked) }), " " + l + (sanVal[k] || sanRighe[k] ? "" : " (vuoto)"))));
  });
  // Pulsanti B / I / S: mettono (o tolgono) i segni attorno al testo selezionato. B = *testo*, I = _testo_, S = __testo__
  const stile = (m) => {
    const v = ta.value; let a = ta.selectionStart, b = ta.selectionEnd;
    while (a < b && /\s/.test(v[a])) a++; while (b > a && /\s/.test(v[b - 1])) b--; // gli spazi ai bordi restano fuori
    const gia = a >= m.length && v.slice(a - m.length, a) === m && v.slice(b, b + m.length) === m;
    if (gia) { ta.value = v.slice(0, a - m.length) + v.slice(a, b) + v.slice(b + m.length); ta.setSelectionRange(a - m.length, b - m.length); }
    else { ta.value = v.slice(0, a) + m + v.slice(a, b) + m + v.slice(b); ta.setSelectionRange(a + m.length, b + m.length); } // senza selezione: cursore in mezzo ai segni
    d.testo = ta.value; ta.focus(); upd();
  };
  const fmtBar = h("div", { class: "fmtbar" },
    h("button", { type: "button", class: "ibtn fmt", title: "Grassetto (Ctrl+B): *testo*", "aria-label": "Grassetto", onmousedown: (e) => e.preventDefault(), onclick: () => stile("*") }, h("b", {}, "B")),
    h("button", { type: "button", class: "ibtn fmt", title: "Corsivo (Ctrl+I): _testo_", "aria-label": "Corsivo", onmousedown: (e) => e.preventDefault(), onclick: () => stile("_") }, h("i", {}, "I")),
    h("button", { type: "button", class: "ibtn fmt", title: "Sottolineato (Ctrl+U): __testo__", "aria-label": "Sottolineato", onmousedown: (e) => e.preventDefault(), onclick: () => stile("__") }, h("u", {}, "S")),
    h("span", { class: "muted small" }, "Seleziona il testo e premi il pulsante"));
  ta.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { const m = { b: "*", i: "_", u: "__" }[e.key.toLowerCase()]; if (m) { e.preventDefault(); stile(m); } } });
  // Ricetta farmaci: scelta dall'elenco AIFA (principio attivo → forma → dosaggio → confezione) o a mano; le note libere restano nel testo
  const taLabel = h("label", {}, "Testo", ta);
  const farmBox = pannelloFarmaci(d, () => { if (!nbToccato && !edit) { nb.value = d.nomeBreve = d.farmaci.map((x) => x.nome).join(", ").slice(0, 40); } upd(); });
  const aggiornaTipo = () => { const f = d.tipo === "Ricetta farmaci"; farmBox.style.display = f ? "" : "none"; taLabel.firstChild.textContent = f ? "Note libere (sotto l'elenco dei farmaci)" : "Testo"; };
  aggiornaTipo();
  const noProfile = !S.st.profile.nome;
  const base = () => (edit ? edit.fileName : docFileName(d)); // in modifica i file mantengono il loro nome e si sovrascrivono (OneDrive conserva le versioni precedenti)
  const conflict = edit ? "replace" : "rename";
  const evSel = eventSelect(p, edit ? edit.fileName : null); // in modifica parte dall'evento a cui il documento è già collegato
  const makeDocx = () => buildDocx(S.st.profile, d, S.st.layout);
  const makePdf = () => buildPdf(S.st.profile, d, S.st.layout);
  const shareBtn = shareButton(makePdf, () => pdfNameOf(base()), "application/pdf", () => JSON.stringify(d));
  return h("section", {},
    h("div", { class: "card" },
      h("h2", {}, edit ? "Modifica documento" : "Nuovo documento"), h("p", { class: "muted" }, "Paziente: " + p.name + (edit ? " · " + edit.fileName : "")),
      noProfile ? h("a", { class: "banner", href: "#/layout" }, "⚠︎ Intestazione, firma e timbro non ancora impostati › ") : h("a", { class: "small", href: "#/layout" }, "✎ Modifica layout"),
      h("div", { class: "grid2" }, h("label", {}, "Tipo", tipo), h("label", {}, "Data", data)),
      h("label", {}, "Titolo", tit), edit ? null : h("label", {}, "Nome breve (facoltativo): compare nel nome del file", nb), evSel && evSel.box, anagBox, sanBox, farmBox, fmtBar, taLabel,
      h("div", { class: "btnrow wrap" },
        h("a", { class: "btn", href: "#/p/" + encodeURIComponent(p.path) }, "Annulla"),
        shareBtn,
        h("button", { class: "btn", onclick: async () => { const b = await guard(makePdf); if (b) saveBlob(b, pdfNameOf(base())); } }, "⬇︎ PDF"),
        h("button", { class: "btn", onclick: async () => { const b = await guard(makeDocx); if (b) saveBlob(b, base()); } }, "⬇︎ Word"),
        h("button", { class: "btn primary", onclick: async () => {
          const r = await guard(() => Promise.all([makeDocx(), makePdf()])); if (!r) return;
          let done = busy("Salvo Word e PDF nella cartella del paziente…");
          let up = null, upPdf = null, mode = conflict;
          // Prima il Word, poi il PDF (mai insieme): se il Word è bloccato, non cambia niente e il PDF resta quello di prima.
          const salvaParziale = async () => { if (up) { await saveEditData(p, up.name || base(), "doc", d); afterSave(p, [up]); } }; // il testo nuovo non si perde
          for (;;) {
            let errore = null, nomeErrore = "";
            if (!up) { try { up = await caricaRiprovando(p, base(), r[0], mode); } catch (e) { errore = e; nomeErrore = base(); } }
            if (!errore && !upPdf) { try { upPdf = await caricaRiprovando(p, pdfNameOf(up.name || base()), r[1], mode); } catch (e) { errore = e; nomeErrore = pdfNameOf(base()); } }
            if (!errore) break;
            if (errore.status !== 423) { done(); await salvaParziale(); return toast((up ? "Word salvato, PDF no: " : "Errore nel salvataggio: ") + errore.message, true); }
            done();
            const scelta = await dialogoBloccato([nomeErrore]);
            if (scelta === "annulla") {
              await salvaParziale();
              return toast(up ? "Il Word è stato aggiornato ma il PDF no (era bloccato): premi di nuovo Salva modifiche tra poco." : "Non salvato: Word e PDF non sono stati cambiati.", !!up);
            }
            if (scelta === "copia") { mode = "rename"; up = upPdf = null; } // copia nuova (“… 2”): l'originale non si tocca
            done = busy("Salvo Word e PDF nella cartella del paziente…");
          }
          await saveEditData(p, (up && up.name) || base(), "doc", d); // dati per poterlo riaprire e modificare
          if (d.tipo === "Ricetta farmaci" || (d.farmaci && d.farmaci.length)) await registraPrescrizioni(p, (up && up.name) || base(), d);
          await linkAfterSave(p, evSel, [up, upPdf]);
          done(); afterSave(p, [up, upPdf]);
          savedDialog(p, { pdf: r[1], pdfName: pdfNameOf((up && up.name) || base()), docxName: (up && up.name) || base(), docxUrl: up && up.webUrl });
        } }, edit ? "Salva modifiche (Word + PDF)" : "Salva su OneDrive (Word + PDF)"))),
    h("div", { class: "card" }, h("h4", {}, "Anteprima"), prev));
}
async function guard(fn) {
  const done = busy("Creo il documento…");
  try { return await fn(); } catch (e) { console.error(e); toast("Errore nella creazione: " + e.message, true); return null; } finally { done(); }
}
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const pdfNameOf = (docxName) => docxName.replace(/\.docx$/i, ".pdf");
// Condivisione col foglio di sistema (iPhone, Mac, Android, Windows con Edge/Chrome)
async function shareBlob(blob, name, mime) {
  const data = { files: [new File([blob], name, { type: mime })], title: name };
  if (!(navigator.canShare && navigator.canShare(data))) return "unsupported";
  try { await navigator.share(data); return "ok"; } catch (e) { return e.name === "AbortError" ? "ok" : e.name === "NotAllowedError" ? "gesture" : "unsupported"; }
}
// Pulsante "Condividi": prepara il file e lo condivide. Se il telefono chiede un nuovo tocco, il file resta pronto.
function shareButton(makeBlob, nameFn, mime, keyFn) {
  let ready = null;
  const label = "📤 Condividi";
  const btn = h("button", { class: "btn" }, label);
  btn.addEventListener("click", async () => {
    const key = keyFn();
    if (!ready || ready.key !== key) {
      const b = await guard(makeBlob); if (!b) return;
      ready = { key, blob: b };
    }
    const r = await shareBlob(ready.blob, nameFn(), mime);
    if (r === "gesture") { btn.textContent = "📤 Tocca per condividere"; return; }
    btn.textContent = label;
    if (r !== "ok") { saveBlob(ready.blob, nameFn()); toast("Condivisione non disponibile su questo dispositivo: file scaricato"); }
    ready = null;
  });
  return btn;
}
// Dopo il salvataggio: comandi per aprire subito il PDF (già in memoria, quindi istantaneo), il Word o condividere.
function savedDialog(p, { pdf, pdfName, docxName, docxUrl }) {
  const go = () => { location.hash = "#/p/" + encodeURIComponent(p.path); };
  const close = modal("✅ Documento salvato",
    h("div", {}, h("p", {}, "Salvati nella cartella di " + p.name + ":"), h("p", { class: "small" }, "📝 " + docxName, h("br"), "📕 " + pdfName)),
    [h("button", { class: "btn primary", onclick: () => { window.open(URL.createObjectURL(pdf), "_blank"); } }, "📕 Apri PDF"),
     docxUrl ? h("button", { class: "btn", onclick: () => window.open(docxUrl, "_blank") }, "📝 Apri Word") : null,
     h("button", { class: "btn", onclick: async () => {
       const r = await shareBlob(pdf, pdfName, "application/pdf");
       if (r === "gesture") toast("Tocca di nuovo per condividere");
       else if (r !== "ok") { saveBlob(pdf, pdfName); toast("Condivisione non disponibile su questo dispositivo: PDF scaricato"); }
     } }, "📤 Condividi"),
     h("button", { class: "btn", onclick: () => { close(); go(); } }, "Chiudi")]);
}
const shareCache = new Map();
async function shareExisting(f) {
  let blob = shareCache.get(f.path);
  if (!blob) {
    const done = busy("Preparo il file…");
    try { blob = await S.drive.blob(f.path); } catch (e) { done(); return toast("Errore: " + e.message, true); }
    done(); shareCache.set(f.path, blob);
  }
  const ext = extOf(f.name);
  const mime = VIEW_MIME[ext] || (ext === "docx" ? DOCX_MIME : blob.type || "application/octet-stream");
  const r = await shareBlob(blob, f.name, mime);
  if (r === "gesture") return toast("Tocca di nuovo 📤 per condividere");
  shareCache.delete(f.path);
  if (r !== "ok") { saveBlob(blob, f.name); toast("Condivisione non disponibile su questo dispositivo: file scaricato"); }
}
function saveBlob(blob, name) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
}

// ---------- riordino file sciolti ----------
function viewReorder() {
  const rows = buildPlan(S.sc);
  const names = S.sc.patients.map((p) => p.name);
  const rowEls = rows.map((r) => {
    const sel = h("select", {},
      h("option", { value: "skip", selected: r.kind === "skip" }, "— decido dopo —"),
      h("option", { value: "ignore" }, "✓ Lascia qui e non avvisarmi più"),
      h("option", { value: "new", selected: r.kind === "new" }, "➕ Nuovo paziente…"),
      h("optgroup", { label: "Pazienti esistenti" }, names.map((n) => h("option", { value: "e:" + n, selected: r.kind === "existing" && r.target === n }, n))));
    const txt = h("input", { value: r.kind === "new" ? r.target : "", placeholder: "Cognome Nome" });
    const sync = () => { txt.style.display = sel.value === "new" ? "" : "none"; r.kind = sel.value === "new" ? "new" : sel.value === "skip" || sel.value === "ignore" ? sel.value : "existing"; if (sel.value.startsWith("e:")) r.target = sel.value.slice(2); };
    sel.addEventListener("change", sync); txt.addEventListener("input", () => (r.target = txt.value)); sync();
    return h("div", { class: "rrow" },
      h("div", { class: "rfile" }, h("span", {}, icon(r.file.name) + " " + r.file.name), h("span", { class: "tag " + r.confidence }, r.confidence === "nessuna" ? "da assegnare" : "affid. " + r.confidence)),
      h("div", { class: "rtarget" }, sel, txt));
  });
  const apply = async () => {
    const ignorati = rows.filter((r) => r.kind === "ignore");
    if (ignorati.length) {
      try { await saveSettings((st) => { st.ignoredFiles = [...new Set([...(st.ignoredFiles || []), ...ignorati.map((r) => looseKey(r.file))])]; }); }
      catch (e) { return toast("Errore: " + e.message, true); }
      S.sc = applyHidden(S.raw || S.sc); saveCache(); renderList();
    }
    const todo = rows.filter((r) => r.kind !== "skip" && r.kind !== "ignore" && r.target.trim());
    if (!todo.length) { if (ignorati.length) { toast(`${ignorati.length} file lasciati dove sono`); location.hash = "#/"; } else toast("Niente da spostare"); return; }
    const newN = new Set(todo.filter((r) => r.kind === "new" && !S.sc.patients.some((p) => norm(p.name) === norm(sanitizeName(r.target)))).map((r) => norm(sanitizeName(r.target)))).size;
    const close = modal("Confermi?", h("p", {}, `Sposto ${todo.length} file nelle cartelle dei pazienti e creo ${newN} nuove cartelle. Nessun file viene cancellato o sovrascritto.`),
      [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
       h("button", { class: "btn primary", onclick: async () => {
          close(); const done = busy("Riordino…");
          const log = await applyPlan(S.drive, scanCfg(), S.sc, todo, (i, n) => done.set(`Sposto ${i}/${n}…`));
          done();
          const bad = log.filter((l) => !l.ok);
          toast(bad.length ? `${log.length - bad.length} spostati, ${bad.length} errori: ${bad[0].name}: ${bad[0].error}` : `${log.length} file sistemati`, !!bad.length);
          await refresh(true);
        } }, "Sposta")]);
  };
  return h("section", {},
    h("div", { class: "card" },
      h("h2", {}, "Riordina file sciolti"),
      h("p", { class: "muted" }, "Ho abbinato i file ai pazienti dal nome. Controlla e correggi, poi premi “Applica”. Nulla viene spostato prima."),
      rows.length ? h("div", { class: "rlist" }, rowEls) : h("p", {}, "✅ Nessun file sciolto."),
      rows.length ? h("div", { class: "btnrow" }, h("button", { class: "btn primary", onclick: apply }, "Applica")) : null),
    S.sc.models.length ? h("div", { class: "card" }, h("h4", {}, "Modelli e carte intestate (restano dove sono)"),
      h("ul", { class: "files" }, S.sc.models.map((f) => fileRow(f, false)))) : null);
}

// ---------- impostazioni ----------
function toPngDataUrl(file, maxW, removeWhite) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxW / img.naturalWidth);
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      const x = c.getContext("2d"); x.drawImage(img, 0, 0, c.width, c.height);
      if (removeWhite) {
        const id = x.getImageData(0, 0, c.width, c.height), d = id.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue; // già trasparente: resta trasparente
          const m = Math.min(d[i], d[i + 1], d[i + 2]);
          const k = m >= 235 ? 0 : m > 190 ? (235 - m) / 45 : 1; // bianco → trasparente, sfumatura sui bordi
          d[i + 3] = Math.round(d[i + 3] * k);
        }
        x.putImageData(id, 0, 0);
      }
      res(c.toDataURL("image/png"));
    };
    img.onerror = () => rej(new Error("Immagine non leggibile"));
    img.src = URL.createObjectURL(file);
  });
}

function viewSettings() {
  const lbl = (n) => (n.includes("/") ? n.split("/").slice(-2).join(" / ") : n);
  const hiddenList = S.st.hiddenFolders.length ? h("ul", { class: "files" }, S.st.hiddenFolders.map((n) =>
    h("li", { class: "plain" }, lbl(n), " ", h("button", { class: "btn small", onclick: async () => {
      try { await saveSettings((st) => { st.hiddenFolders = st.hiddenFolders.filter((x) => x !== n); }); } catch (e) { return toast("Errore: " + e.message, true); }
      S.sc = applyHidden(S.raw || S.sc); render();
    } }, "Ripristina")))) : h("p", { class: "muted small" }, "Nessuna.");  return h("section", {},
    h("div", { class: "card" }, h("h2", {}, "Impostazioni"),
      h("p", { class: "muted" }, "Intestazione, firma, timbro e aspetto dei documenti si modificano nell'editor di layout."),
      h("a", { class: "btn primary", href: "#/layout" }, "✎ Layout referti")),
    cardBmcSettings(),
    h("div", { class: "card" }, h("h4", {}, "Cartella OneDrive"),
      h("p", { class: "muted small" }, `Pazienti: ${CONFIG.rootPath} · BMC: ${CONFIG.bmcPath}`),
      h("div", { class: "btnrow wrap" },
        h("button", { class: "btn small", onclick: () => pickFolder() }, "Cambia cartella"),
        h("button", { class: "btn small", onclick: () => { try { localStorage.removeItem("gp_root"); localStorage.removeItem("gp_bmc"); } catch {} location.reload(); } }, "Ripristina predefinita"))),
    h("div", { class: "card" }, h("h4", {}, "Diagnostica velocità"),
      h("p", { class: "muted small" }, "Mostra dove l'app impiega tempo all'avvio. Se è lenta, copia questo testo e mandalo a chi sta sistemando l'app."),
      (() => {
        const diagText = async () => {
          let ver = "?"; try { ver = (await caches.keys()).join(", ") || "nessuna copia"; } catch {}
          return `Versione app: ${ver}\nDispositivo: ${navigator.userAgent.slice(0, 110)}\nUltimo aggiornamento: ${(document.querySelector("#sync") || {}).textContent || "-"}\n\n${report()}`;
        };
        const box = h("pre", { class: "diag" }, report());
        diagText().then((t) => { box.textContent = t; });
        return h("div", {}, box, h("div", { class: "btnrow wrap" },
          h("button", { class: "btn small", onclick: async () => { box.textContent = await diagText(); } }, "Aggiorna"),
          h("button", { class: "btn small", onclick: async () => { try { await navigator.clipboard.writeText(await diagText()); toast("Copiato"); } catch { toast("Non riesco a copiare: seleziona il testo a mano", true); } } }, "Copia")));
      })()),
    h("div", { class: "card" }, h("h4", {}, "Cartelle nascoste dall'elenco"), hiddenList),
    h("div", { class: "card" }, h("h4", {}, "Account"),
      h("p", { class: "muted small" }, S.drive.isDemo ? "Modalità demo" : `Collegato a OneDrive${S.account ? " come " + S.account : ""}. Cartella: ${CONFIG.rootPath}`),
      S.drive.isDemo ? null : h("div", { class: "btnrow wrap" },
        h("button", { class: "btn", onclick: () => { clearCaches(); toast("Dati salvati su questo dispositivo cancellati"); } }, "Cancella dati salvati su questo dispositivo"),
        h("button", { class: "btn", onclick: () => { clearCaches(); logout(); } }, "Esci"))));
}

// ---------- editor di layout ----------
function viewLayout() {
  const P = { ...S.st.profile };
  const L = mergeLayout(S.st.layout);
  const sample = { tipo: "Visita", data: todayISO(), titolo: "", paziente: "Mario Rossi (esempio)",
    testo: "Motivo della visita:\nControllo periodico.\n\nEsame obiettivo:\nNella norma.\n\nConclusioni e terapia:\nSi consiglia controllo tra sei mesi." };
  const prev = h("div", { class: "preview" });
  const upd = () => { prev.innerHTML = previewHtml(P, sample, esc, L); };

  const text = (k, label, ph) => h("label", {}, label, h("input", { value: P[k], placeholder: ph || "", oninput: (e) => { P[k] = e.target.value; upd(); } }));
  const sel = (key, label, opts, num) => h("label", {}, label,
    h("select", { onchange: (e) => { L[key] = num ? Number(e.target.value) : e.target.value; upd(); } },
      opts.map(([v, t]) => h("option", { value: v, selected: String(L[key]) === String(v) }, t))));
  const range = (key, label, min, max, unit = "") => {
    const out = h("span", { class: "rv" }, L[key] + unit);
    return h("label", {}, h("span", { class: "rl" }, label, out),
      h("input", { type: "range", min, max, step: 1, value: L[key], oninput: (e) => { L[key] = Number(e.target.value); out.textContent = L[key] + unit; upd(); } }));
  };
  const check = (label, get, set) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: get(), onchange: (e) => { set(e.target.checked); upd(); } }), label);

  const imgBox = (k, label, hint) => {
    const box = h("div", { class: "imgbox" });
    const btns = h("div", { class: "btnrow wrap" });
    const show = () => {
      box.replaceChildren(P[k] ? h("img", { src: P[k], alt: label }) : h("span", { class: "muted small" }, "nessuna immagine"));
      btns.replaceChildren(inp, h("button", { class: "btn small", onclick: () => inp.click() }, P[k] ? "Sostituisci" : "Carica foto / immagine"),
        P[k] ? h("button", { class: "btn small", onclick: () => { P[k] = ""; show(); upd(); } }, "Rimuovi") : "");
    };
    const inp = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
      if (!inp.files[0]) return;
      try { P[k] = await toPngDataUrl(inp.files[0], 600, k !== "logoData"); show(); upd(); } catch (e) { toast(e.message, true); }
    } });
    show();
    return h("div", { class: "card inner" }, h("h4", {}, label), box, btns, h("p", { class: "muted small" }, hint));
  };

  const save = async () => {
    const done = busy("Salvo…");
    try { await saveSettings((st) => { st.profile = { ...P }; st.layout = mergeLayout(L); }); toast("Layout salvato"); } catch (e) { toast("Errore: " + e.message, true); }
    done();
  };
  const reset = () => { S.st.layout = mergeLayout(); S.st.profile = { ...P }; render(); toast("Layout ripristinato (non ancora salvato)"); };
  const sampleDoc = async () => {
    const done = busy("Creo l'esempio…");
    try { saveBlob(await buildDocx(P, sample, L), "Esempio layout.docx"); } catch (e) { console.error(e); toast("Errore: " + e.message, true); }
    done();
  };

  const controls = h("div", { class: "designer-controls" },
    h("div", { class: "card" }, h("h3", {}, "I tuoi dati (intestazione)"),
      h("div", { class: "grid2" }, text("nome", "Nome e cognome", "Dott. Mario Rossi"), text("qualifica", "Qualifica", "Medico Chirurgo – Specialista in …")),
      text("indirizzo", "Indirizzo", "Via … , Città"),
      h("div", { class: "grid2" }, text("telefono", "Telefono"), text("email", "Email")),
      text("extra", "Albo / P.IVA / altro", "Iscr. Albo n. …  ·  P.IVA …"),
      h("div", { class: "grid2" }, text("luogo", "Luogo (accanto alla data)", "Milano"), text("piede", "Nota a piè di pagina"))),
    h("div", { class: "card" }, h("h3", {}, "Logo, firma e timbro"),
      imgBox("logoData", "Logo (facoltativo)", "Immagine con il tuo logo; resta com'è, senza togliere lo sfondo."),
      imgBox("firmaData", "Firma (o firma + timbro in un'unica immagine)", "Se hai firma e timbro nello stesso PNG, caricalo qui e lascia vuoto il timbro. Le parti già trasparenti restano trasparenti; lo sfondo bianco viene reso trasparente."),
      imgBox("timbroData", "Timbro (solo se separato dalla firma)", "Meglio su foglio bianco: lo sfondo bianco diventa trasparente.")),
    h("div", { class: "card" }, h("h3", {}, "Intestazione"),
      h("div", { class: "grid2" },
        sel("hAlign", "Posizione del testo", [["left", "In alto a sinistra"], ["center", "Al centro"], ["right", "In alto a destra"]]),
        sel("logoPos", "Logo", [["none", "Nessuno"], ["sopra", "Sopra il testo"], ["sinistra", "A sinistra"], ["destra", "A destra"]])),
      range("logoW", "Dimensione logo", 40, 200, " px"),
      sel("contactMode", "Recapiti", [["inline", "Su una sola riga"], ["lines", "Una riga ciascuno"]]),
      h("div", { class: "checks" },
        check("Qualifica", () => L.show.qualifica, (v) => (L.show.qualifica = v)),
        check("Indirizzo", () => L.show.indirizzo, (v) => (L.show.indirizzo = v)),
        check("Telefono", () => L.show.telefono, (v) => (L.show.telefono = v)),
        check("Email", () => L.show.email, (v) => (L.show.email = v)),
        check("Albo / P.IVA", () => L.show.extra, (v) => (L.show.extra = v)),
        check("Linea sotto l'intestazione", () => L.line, (v) => (L.line = v))),
      h("label", {}, "Colore della linea", h("input", { type: "color", value: L.lineColor, oninput: (e) => { L.lineColor = e.target.value; upd(); } })),
      range("nameSize", "Nome (pt)", 10, 28), range("subSize", "Qualifica (pt)", 8, 18), range("infoSize", "Recapiti (pt)", 7, 14)),
    h("div", { class: "card" }, h("h3", {}, "Pagina e testo"),
      h("div", { class: "grid2" }, sel("font", "Carattere", FONTS.map((f) => [f, f])), sel("margin", "Margini", [["narrow", "Stretti"], ["normal", "Normali"], ["wide", "Ampi"]])),
      range("bodySize", "Testo (pt)", 9, 14),
      h("div", { class: "grid2" }, sel("titleAlign", "Titolo", [["center", "Centrato"], ["left", "A sinistra"]]),
        h("div", {}, check("Testo giustificato", () => L.justify, (v) => (L.justify = v))))),
    h("div", { class: "card" }, h("h3", {}, "Firma e timbro"),
      h("div", { class: "grid2" },
        sel("sigAlign", "Luogo, data e firma", [["right", "A destra"], ["center", "Al centro"], ["left", "A sinistra"]]),
        sel("stampSide", "Con firma e timbro insieme", [["left", "Timbro a sinistra, firma a destra"], ["right", "Firma a sinistra, timbro a destra"]])),
      range("sigW", "Larghezza firma (o firma + timbro)", 80, 500, " px"), range("stampW", "Larghezza timbro", 80, 300, " px")));

  upd();
  return h("section", {},
    h("div", { class: "card" }, h("h2", {}, "Layout referti"),
      h("p", { class: "muted" }, "Imposta i tuoi dati e l'aspetto: l'anteprima si aggiorna mentre modifichi. Il layout vale per tutti i nuovi documenti."),
      h("div", { class: "btnrow wrap" },
        h("button", { class: "btn primary", onclick: save }, "Salva layout"),
        h("button", { class: "btn", onclick: sampleDoc }, "⬇︎ Scarica esempio Word"),
        h("button", { class: "btn", onclick: reset }, "Ripristina predefiniti"))),
    h("div", { class: "designer" }, controls, h("div", { class: "designer-preview" }, h("div", { class: "card" }, h("h4", {}, "Anteprima"), prev))));
}

// ---------- anagrafica e note private ----------
// Anagrafica: nel file nascosto ".paziente.json" dentro la cartella del paziente (segue la cartella se la rinomini o sposti).
// Note: in un file separato in _Gestionale/note/, MAI dentro la cartella del paziente e mai inserite nei documenti.
const ANAG_FIELDS = [
  ["cognome", "Cognome"], ["nome", "Nome"], ["nascita", "Data di nascita", "date"], ["luogoNascita", "Luogo di nascita"],
  ["sesso", "Sesso"], ["cf", "Codice fiscale"], ["indirizzo", "Residenza"], ["telefono", "Telefono"], ["email", "Email"],
];
const ANAG_DOC = [["nascita", "Data di nascita"], ["luogoNascita", "Luogo di nascita"], ["cf", "Codice fiscale"], ["indirizzo", "Residenza"], ["telefono", "Telefono"], ["email", "Email"]];
const metaPath = (p) => join(p.path, ".paziente.json");
const notePath = (id) => join(CONFIG.rootPath, CONFIG.appFolder, "note", id + ".json");
const bmcPath = () => join(CONFIG.rootPath, CONFIG.appFolder, "bmc.json");

// Una sola copia condivisa per paziente (scheda anagrafica e note la usano insieme).
function loadMeta(p) {
  if (!S.meta[p.path]) {
    S.meta[p.path] = (async () => {
      const meta = { id: "", anagrafica: {}, sanitari: {}, eventi: [], prescrizioni: [], consensi: [], richieste: [], readError: "" };
      try {
        const m = await S.drive.readJson(metaPath(p));
        if (m) { meta.id = m.id || ""; meta.richieste = (m.richieste || []).map((x) => ({ ...x })); meta.anagrafica = { ...(m.anagrafica || {}) }; meta.sanitari = { ...(m.sanitari || {}) }; meta.eventi = (m.eventi || []).map((e) => ({ ...e, files: [...(e.files || [])] })); meta.prescrizioni = (m.prescrizioni || []).map((x) => ({ ...x })); meta.consensi = (m.consensi || []).map((x) => ({ ...x })); }
      } catch (e) { console.warn("anagrafica", e); meta.readError = e.message; delete S.meta[p.path]; }
      return meta;
    })();
  }
  return S.meta[p.path];
}
async function saveMeta(p, meta) {
  // Se la lettura dei dati esistenti è fallita, NON si salva: si rischierebbe di sovrascriverli con un file vuoto.
  if (meta.readError) throw new Error("Non riesco a leggere i dati esistenti (" + meta.readError + "). Aggiorna la pagina e riprova.");
  if (!meta.id) meta.id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
  const out = { id: meta.id, anagrafica: meta.anagrafica };
  if (meta.sanitari && Object.keys(meta.sanitari).length) out.sanitari = meta.sanitari; // senza dati sanitari il file resta identico a prima (pazienti BMC compresi)
  if (meta.eventi && meta.eventi.length) out.eventi = meta.eventi; // idem per gli eventi
  if (meta.prescrizioni && meta.prescrizioni.length) out.prescrizioni = meta.prescrizioni; // e per i farmaci prescritti
  if (meta.consensi && meta.consensi.length) out.consensi = meta.consensi; // e per i consensi
  if (meta.richieste && meta.richieste.length) out.richieste = meta.richieste; // richieste al paziente in corso (link e chiavi)
  await S.drive.writeJson(metaPath(p), out);
  document.dispatchEvent(new CustomEvent("metasalvata", { detail: p.path }));
}

// ---------- Ricetta farmaci: elenco AIFA (principio attivo → forme → dosaggi → confezioni) ----------
let farmaciP = null;
const normF = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const capF = (s) => String(s).toLowerCase().replace(/^\s*./, (c) => c.toUpperCase());
function farmaciDb() { // l'elenco (circa 1,4 MB) si scarica solo la prima volta che serve, poi resta in cache anche senza rete
  if (!farmaciP) farmaciP = fetch("farmaci.json").then((r) => { if (!r.ok) throw new Error("elenco farmaci non disponibile"); return r.json(); }).then((j) => {
    const nomi = j.farmaci.map((f) => normF(f.n)), marchi = j.marchi.map(([b]) => normF(b));
    const cerca = (q) => {
      const t = normF(q).split(" ").filter(Boolean); if (!t.length) return [];
      const ok = (s) => t.every((x) => s.includes(x)), out = new Map();
      nomi.forEach((n, i) => { if (ok(n)) out.set(i, { i, via: "", rank: n.startsWith(t[0]) ? 0 : (" " + n).includes(" " + t[0]) ? 1 : 3 }); });
      marchi.forEach((b, k) => { if (ok(b)) for (const i of j.marchi[k][1]) if (!out.has(i)) out.set(i, { i, via: capF(j.marchi[k][0]), rank: b.startsWith(t[0]) ? 0 : (" " + b).includes(" " + t[0]) ? 2 : 4 }); });
      return [...out.values()].sort((a, b) => a.rank - b.rank || j.farmaci[a.i].n.length - j.farmaci[b.i].n.length).slice(0, 12).map((r) => ({ ...r, f: j.farmaci[r.i] }));
    };
    return { j, cerca };
  }).catch((e) => { farmaciP = null; throw e; });
  return farmaciP;
}
// Campo a scelta: menu con le opzioni dell'elenco + "Altro (scrivi)"; senza opzioni è un campo libero.
function campoScelta(label, opz, ph, dopo) {
  const inp = h("input", { placeholder: ph || "Scrivi…", style: opz.length ? "display:none;margin-top:6px" : "", autocomplete: "off" });
  const sel = h("select", { onchange: () => { inp.style.display = sel.value === "__altro" ? "" : "none"; if (sel.value === "__altro") inp.focus(); if (dopo) dopo(); } },
    h("option", { value: "" }, "— non specificato —"), ...opz.map((o) => h("option", { value: o }, o)), h("option", { value: "__altro" }, "Altro (scrivi)…"));
  return { box: h("label", {}, label, opz.length ? sel : null, inp), get value() { return opz.length ? (sel.value === "__altro" ? inp.value.trim() : sel.value) : inp.value.trim(); } };
}
function pannelloFarmaci(d, cambiato, titolo = "Farmaci della ricetta", bottone = "Aggiungi alla ricetta") {
  d.farmaci = d.farmaci || [];
  const elenco = h("ul", { class: "farmlist edit" });
  const mostra = () => elenco.replaceChildren(...d.farmaci.map((f, i) => h("li", {},
    h("div", { class: "fn" }, h("b", {}, f.nome), " " + [f.forma, f.dose, f.conf].filter(Boolean).join(" · ")),
    h("input", { class: "pos", value: f.pos || "", placeholder: "Posologia (es. 1 cp ogni 8 ore per 5 giorni)", oninput: (e) => { f.pos = e.target.value; cambiato(); } }),
    h("button", { type: "button", class: "ibtn", title: "Togli dall'elenco", "aria-label": "Togli dall'elenco", onclick: () => { d.farmaci.splice(i, 1); mostra(); cambiato(); } }, "✕"))));
  const cerca = h("input", { type: "search", placeholder: "Cerca principio attivo o nome commerciale (es. paracetamolo, Tachipirina)", autocomplete: "off" });
  const risultati = h("div", { class: "optlist" }), scheda = h("div", {}), fonte = h("p", { class: "muted small" });
  const apri = (f, nomeManuale) => { // f = principio attivo dell'elenco; null = farmaco scritto a mano
    risultati.replaceChildren();
    const forme = f ? f.f : [];
    const nomeIn = h("input", { value: f ? capF(f.n) : nomeManuale || "", placeholder: "Farmaco", readonly: !!f });
    const slotDose = h("div", {}), slotConf = h("div", {});
    let doseC, confC;
    const forma = () => forme.find((x) => x.n === formaC.value);
    const rifaiConf = () => { const fm = forma(), dose = doseC.value; confC = campoScelta("Confezione", fm ? (dose && fm.c[dose] ? fm.c[dose] : [...new Set(Object.values(fm.c).flat())]) : [], "es. 20 compresse"); slotConf.replaceChildren(confC.box); };
    const rifaiDose = () => { const fm = forma(); doseC = campoScelta("Dosaggio", fm ? fm.d : [], "es. 500 mg", rifaiConf); slotDose.replaceChildren(doseC.box); rifaiConf(); };
    const formaC = campoScelta("Forma", forme.map((x) => x.n), "es. compresse", rifaiDose);
    rifaiDose();
    const pos = h("input", { placeholder: "Posologia (es. 1 cp ogni 8 ore per 5 giorni)", autocomplete: "off" });
    scheda.replaceChildren(h("div", { class: "farmscheda" },
      h("label", {}, f ? "Principio attivo" : "Farmaco (scritto a mano)", nomeIn), formaC.box, slotDose, slotConf, h("label", {}, "Posologia", pos),
      h("div", { class: "btnrow" },
        h("button", { type: "button", class: "btn", onclick: () => scheda.replaceChildren() }, "Annulla"),
        h("button", { type: "button", class: "btn primary", onclick: () => {
          const nome = nomeIn.value.trim(); if (!nome) return toast("Scrivi il nome del farmaco.");
          d.farmaci.push({ nome, forma: formaC.value, dose: doseC.value, conf: confC.value, pos: pos.value.trim(), ...(f && f.a ? { atc: f.a } : {}) });
          scheda.replaceChildren(); cerca.value = ""; mostra(); cambiato();
        } }, bottone))));
    if (!f) nomeIn.focus();
  };
  const risultatiDa = async () => {
    const q = cerca.value; if (normF(q).length < 2) return risultati.replaceChildren();
    try {
      const db = await farmaciDb(); if (cerca.value !== q) return;
      fonte.textContent = "Fonte: AIFA, banca dati farmaci (CC-BY 4.0), aggiornata al " + itDate(db.j.aggiornato) + ".";
      const res = db.cerca(q);
      risultati.replaceChildren(...(res.length ? res.map((r) => h("button", { type: "button", class: "opt", onclick: () => apri(r.f) },
        h("span", { class: "otx" }, h("span", { class: "ot" }, capF(r.f.n)), h("span", { class: "os" }, [r.via && "come " + r.via, r.f.f.slice(0, 3).map((x) => x.n).join(", ")].filter(Boolean).join(" · "))))) : [h("p", { class: "muted small" }, "Nessun risultato: puoi scriverlo a mano.")]));
    } catch (e) { risultati.replaceChildren(h("p", { class: "muted small" }, "Elenco non disponibile (" + e.message + "): scrivi il farmaco a mano.")); }
  };
  cerca.addEventListener("input", risultatiDa);
  cerca.addEventListener("focus", () => { farmaciDb().catch(() => {}); });
  mostra();
  return h("div", { class: "card subtle farmbox" }, h("h4", {}, titolo), elenco, cerca, risultati, scheda,
    h("button", { type: "button", class: "btn small", onclick: () => apri(null, cerca.value.trim()) }, "Non lo trovo: lo scrivo a mano"), fonte);
}
// Elenco dei farmaci già prescritti al paziente (si aggiorna da solo quando salvi una "Ricetta farmaci").
async function registraPrescrizioni(p, fileName, d) {
  if (p.group === "BMC") return;
  try {
    const meta = await loadMeta(p), prima = meta.prescrizioni || [];
    const dopo = prima.filter((x) => x.file !== fileName);
    for (const f of d.farmaci || []) if (f && f.nome) dopo.push({ file: fileName, data: d.data, nome: f.nome, forma: f.forma || "", dose: f.dose || "", conf: f.conf || "", pos: f.pos || "" });
    if (!prima.length && !dopo.length) return; // niente da scrivere: il file del paziente non cambia
    meta.prescrizioni = dopo; await saveMeta(p, meta);
  } catch (e) { toast("Salvato, ma l'elenco dei farmaci prescritti non è stato aggiornato: " + e.message, true); }
}
let _rich = null;
const richiesteUI = () => (_rich ||= creaRichieste({ h, modal, toast, busy, S, join, CONFIG, loadMeta, saveMeta, itDate, todayISO, buildPdf, sanitizeName, sanitariValore, CONSENSI, consensoDef, contesto, datiConsenso, scriviConsenso,
  dopoSalvataggio: (p, ups) => { addLocalFiles(p, ups); saveCache(); if (route().name === "p") render(); refresh(true, true); },
  ricarica: () => { if (route().name === "p") render(); } }));

function cardFarmaci(p) {
  const box = h("div", { class: "card" }, h("h4", {}, "Ricette"));
  const disegna = (meta) => {
    const pr = meta.prescrizioni || [];
    box.querySelectorAll("ul, .vuoto-ric").forEach((u) => u.remove());
    if (!pr.length) { box.append(h("p", { class: "muted small vuoto-ric" }, "Nessuna ricetta ancora. I farmaci prescritti compariranno qui.")); return; }
    const g = new Map();
    for (const x of pr) { const k = [x.nome, x.forma, x.dose].join("|"); const e = g.get(k) || { ...x, n: 0, ultima: "" }; e.n++; if ((x.data || "") >= e.ultima) { e.ultima = x.data || ""; e.pos = x.pos; e.conf = x.conf; } g.set(k, e); }
    box.append(h("ul", { class: "farmlist" }, ...[...g.values()].sort((a, b) => b.ultima.localeCompare(a.ultima)).map((e) => h("li", {},
      h("div", { class: "fn" }, h("b", {}, e.nome), " " + [e.forma, e.dose].filter(Boolean).join(" ")),
      h("div", { class: "fmeta" }, [e.pos, e.ultima && "ultima " + itDate(e.ultima), e.n > 1 ? e.n + " volte" : ""].filter(Boolean).join(" · "))))));
    box.style.display = "";
  };
  loadMeta(p).then(disegna);
  return box;
}
// Terapia = farmaci scelti dall'elenco (terapiaFarmaci) + testo libero già presente (che vale come "altri farmaci").
const rigaFarmaco = (x) => [x.nome, x.forma && x.forma.toLowerCase(), x.dose].filter(Boolean).join(" ") + (x.conf ? ` – ${x.conf}` : "") + (x.pos ? ` – ${x.pos}` : "");
function sanitariValore(s, k) {
  const v = (s[k] || "").trim();
  if (k !== "terapia") return v;
  return [...(s.terapiaFarmaci || []).map(rigaFarmaco), v].filter(Boolean).join("\n");
}

// ---------- consensi (cure, privacy, telemedicina, HIV): solo pazienti dello Studio ----------
// Nessun file finché non sono firmati. Il testo vive nell'app e il PDF si crea al momento: quando lo scarichi, o alla firma (allora si salva).
// Nel file del paziente (.paziente.json, "consensi") restano solo i firmati: [{ id, file, stato:"firmato", firmatoIl, scelte }].
function datiConsenso(p, meta, def, scelte, firma) {
  const a = meta.anagrafica || {};
  const extraLines = ANAG_DOC.filter(([k]) => a[k] || OBBLIGATORI_CONS.includes(k)).map(([k, l]) => [k === "nascita" ? etichettaNascita(a.sesso) : k === "luogoNascita" ? etichettaLuogoNato(a.sesso) : l, a[k] ? (k === "nascita" ? itDate(a[k]) : a[k]) : "(!) DA COMPILARE"]);
  return { tipo: "Consenso", nomeBreve: def.nomeBreve, titolo: def.titolo, data: firma && firma.quando ? String(firma.quando).slice(0, 10) : todayISO(), paziente: patientFullName(p, meta), extraLines, sesso: a.sesso || "",
    testo: testoConsenso(def, contesto(a, S.st.profile), scelte, true), consenso: true, firmaPaz: firma ? firma.dataUrl : "", firmatoIl: firma ? firma.quando : "" };
}
// Salva il consenso FIRMATO (solo PDF) e lo registra nel file del paziente. Il chiamante poi salva meta.
async function scriviConsenso(p, meta, def, scelte, firma) {
  const d = datiConsenso(p, meta, def, scelte, firma);
  const nome = pdfNameOf(docFileName(d));
  const up = await caricaRiprovando(p, nome, await buildPdf(S.st.profile, d, S.st.layout), "replace");
  const rec = { id: def.id, file: up.name || nome, stato: "firmato", firmatoIl: firma.quando, scelte };
  meta.consensi = [...(meta.consensi || []).filter((r) => r.id !== def.id), rec];
  return [up];
}
const consensoFirmato = (meta, id) => (meta.consensi || []).find((r) => r.id === id && r.stato === "firmato");
const OBBLIGATORI_CONS = ["nascita", "luogoNascita"]; // nome e cognome ci sono sempre (cartella del paziente); gli altri dati si scrivono solo se presenti
const datiMancanti = (meta) => ANAG_DOC.filter(([k]) => OBBLIGATORI_CONS.includes(k) && !(meta.anagrafica || {})[k]).map(([, l]) => l);
// Box "Consensi" sotto i Documenti: sempre i 4, con lo stato (firmato o no) e l'avviso se mancano dati del paziente.
function cardConsensi(p) {
  const box = h("div", { class: "card" }, h("h4", {}, "Consensi"), h("div", { class: "spinner" }));
  const pk = encodeURIComponent(p.path);
  const show = (meta) => {
    const manca = datiMancanti(meta), daFirmare = CONSENSI.some((c) => !consensoFirmato(meta, c.id));
    const scarica = async (def) => { const done = busy("Preparo il PDF…"); try { saveBlob(await buildPdf(S.st.profile, datiConsenso(p, meta, def, {}, null), S.st.layout), pdfNameOf(docFileName(datiConsenso(p, meta, def, {}, null)))); } catch (e) { toast("Errore: " + e.message, true); } done(); };
    const riga = (c) => { const r = consensoFirmato(meta, c.id), f = r && p.files.find((x) => x.name === r.file);
      return h("li", { class: "consrow" },
        h("span", { class: "consnome" }, c.nomeBreve),
        h("span", { class: "consstato " + (r ? "ok" : "no") }, r ? "✓ Firmato il " + itDate((r.firmatoIl || "").slice(0, 10)) : "Da firmare"),
        h("span", { class: "btnrow" },
          r && f ? h("button", { class: "btn small", onclick: () => anteprima(p, f) }, "👁 Apri") : null,
          !r ? h("button", { class: "btn small", onclick: () => scarica(c) }, "📄 Scarica PDF") : null,
          h("a", { class: "btn small", href: "#/consenso/" + pk + "/" + c.id }, r ? "Rifai" : "✍️ Firma PDF"))); };
    box.replaceChildren(h("h4", {}, "Consensi"),
      daFirmare && manca.length ? h("p", { class: "consalert" }, "⚠︎ Mancano dati del paziente: " + manca.join(", ") + ". Senza questi non si può firmare al PC.") : "",
      h("ul", { class: "files" }, CONSENSI.map(riga)));
  };
  loadMeta(p).then(show);
  const ascolta = (e) => { if (!box.isConnected && box.dataset.v) return document.removeEventListener("metasalvata", ascolta); if (e.detail === p.path) loadMeta(p).then(show); };
  box.dataset.v = "1"; document.addEventListener("metasalvata", ascolta);
  return box;
}
// Schermata di firma: solo il testo del consenso, poi la firma con il dito.
function viewConsenso(pk, id) {
  const p = patientByKey(pk), def = consensoDef(id);
  const sec = h("section", { class: "card" }, h("div", { class: "spinner" }));
  if (!p || !def || p.group === "BMC") { sec.replaceChildren(h("p", {}, "Consenso non trovato."), h("a", { class: "btn", href: "#/" }, "Indietro")); return sec; }
  loadMeta(p).then(async (meta) => {
    const a = meta.anagrafica || {}, ctx = contesto(a, S.st.profile), scelte = {};
    const rec = (meta.consensi || []).find((r) => r.id === id);
    const manca = datiMancanti(meta);
    const righe = def.righe.map((riga) => h("p", { class: "consriga" }, partiRiga(riga, ctx).flatMap((x) => grassetto(x.txt).map((t) => (t.bold ? h("b", {}, t.text) : t.text)))));
    sec.replaceChildren(
      h("h2", {}, def.titolo),
      manca.length ? h("a", { class: "banner", href: "#/p/" + encodeURIComponent(p.path) }, "⚠︎ Mancano: " + manca.join(", ") + ". Completa prima i dati del paziente › ") : "",
      rec && rec.stato === "firmato" ? h("p", { class: "banner" }, "Già firmato il " + itDate((rec.firmatoIl || "").slice(0, 10)) + ". Se firmi di nuovo, il file firmato viene sostituito (OneDrive conserva la versione precedente).") : "",
      h("div", { class: "conswrap" }, righe),
      h("div", { class: "btnrow" },
        h("a", { class: "btn", href: "#/p/" + encodeURIComponent(p.path) }, "Annulla"),
        h("button", { class: "btn primary", onclick: async () => {
          if (manca.length) return toast("Prima completa: " + manca.join(", ") + " (scheda del paziente)", true);
          const r = await apriFirma({ titolo: "Firma per consenso", conferma: "Conferma firma" }); if (!r) return;
          const dt = new Date(), z = (n) => String(n).padStart(2, "0");
          const quando = `${dt.getFullYear()}-${z(dt.getMonth() + 1)}-${z(dt.getDate())}T${z(dt.getHours())}:${z(dt.getMinutes())}`;
          const done = busy("Salvo il consenso firmato…");
          try { const items = await scriviConsenso(p, meta, def, { ...scelte }, { dataUrl: r.dataUrl, quando }); await saveMeta(p, meta); afterSave(p, items); done(); toast("Consenso firmato e salvato"); location.hash = "#/p/" + encodeURIComponent(p.path); }
          catch (e) { done(); toast("Errore: " + e.message, true); }
        } }, "✍️ Firma PDF")));
  });
  return sec;
}
// Dati sanitari: stessa scheda nascosta ".paziente.json" dell'anagrafica.
const SANITARI_FIELDS = [["fisiologica", "Anamnesi fisiologica"], ["allergie", "Allergie"], ["apr", "APR (anamnesi patologica remota)"], ["terapia", "Terapia"]];
const patientFullName = (p, meta) => {
  const a = (meta && meta.anagrafica) || {};
  return [a.cognome, a.nome].filter(Boolean).join(" ").trim() || p.name;
};
const age = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ""); if (!m) return "";
  const n = new Date(); let a = n.getFullYear() - +m[1];
  if (n.getMonth() + 1 < +m[2] || (n.getMonth() + 1 === +m[2] && n.getDate() < +m[3])) a--;
  return a >= 0 && a < 130 ? `${a} anni` : "";
};

// Elenco dei luoghi di nascita (comuni e stati esteri): si scarica solo la prima volta che serve.
let luoghiP = null;
const caricaLuoghi = () => (luoghiP ||= fetch("comuni.json").then((r) => { if (!r.ok) throw new Error("elenco dei luoghi non disponibile"); return r.json(); }).catch((e) => { luoghiP = null; throw e; }));

function cardAnagrafica(p) {
  const box = h("div", { class: "card" }, h("h4", {}, "Dati anagrafici"), h("div", { class: "spinner" }));
  const show = (meta) => {
    const a = meta.anagrafica;
    const has = ANAG_FIELDS.some(([k]) => a[k]);
    const rows = ANAG_FIELDS.filter(([k]) => a[k]).map(([k, l, t]) => h("div", { class: "kv" }, h("span", { class: "k" }, l), h("span", {}, t === "date" ? itDate(a[k]) + (age(a[k]) ? ` (${age(a[k])})` : "") : k === "sesso" ? ({ M: "Maschio", F: "Femmina" }[a[k]] || a[k]) : a[k])));
    box.replaceChildren(h("h4", {}, "Dati anagrafici"),
      has ? h("div", { class: "kvs" }, rows) : h("p", { class: "muted small" }, "Nessun dato inserito. Se li inserisci compariranno nei documenti che scrivi per questo paziente."),
      h("button", { class: "btn small", onclick: () => edit(meta) }, has ? "Modifica" : "Inserisci dati"));
  };
  const edit = (meta) => {
    const a = { ...meta.anagrafica };
    if (!a.cognome && !a.nome) { // paziente creato prima: propongo cognome e nome dal nome della cartella ("Cognome Nome")
      const parts = p.name.trim().split(" ").filter(Boolean);
      a.cognome = parts[0] || ""; a.nome = parts.slice(1).join(" ");
    }

    const campo = (k, l, t = "text") => h("label", {}, l, h("input", { type: t, value: a[k] || "", autocomplete: "off", oninput: (e) => { a[k] = e.target.value; } }));
    const luoghi = h("datalist", { id: "luoghi-nascita" });
    const aggiornaLuoghi = async (q) => {
      if (String(q).trim().length < 2) return luoghi.replaceChildren();
      try { const dati = await caricaLuoghi(); luoghi.replaceChildren(...cercaLuoghi(dati, q).map((r) => h("option", { value: etichettaLuogo(r) }))); } catch (e) { /* senza elenco si scrive a mano */ }
    };
    const luogoIn = h("input", { value: a.luogoNascita || "", list: "luoghi-nascita", autocomplete: "off", placeholder: "Comune o stato estero", oninput: (e) => { a.luogoNascita = e.target.value; aggiornaLuoghi(e.target.value); } });
    const sesso = h("select", { onchange: (e) => { a.sesso = e.target.value; } },
      [["", "—"], ["M", "Maschio"], ["F", "Femmina"]].map(([v, tx]) => h("option", { value: v, selected: a.sesso === v }, tx)));
    const cfMsg = h("div", { class: "small muted", "aria-live": "polite" });
    const scelte = h("div", { class: "btnrow wrap" });
    const cfIn = h("input", { value: a.cf || "", autocomplete: "off", autocapitalize: "characters", oninput: (e) => { a.cf = e.target.value.toUpperCase().replace(/\s/g, ""); verifica(); } });
    const verifica = () => {
      if (!a.cf) { cfMsg.className = "small muted"; cfMsg.textContent = ""; return; }
      const r = controllaCF(a.cf);
      cfMsg.className = "small " + (r.ok ? "okmsg" : "warnmsg");
      cfMsg.textContent = r.ok ? "✓ Codice valido" : "⚠︎ " + r.motivo;
    };
    const calcola = async () => {
      scelte.replaceChildren(); cfMsg.className = "small muted"; cfMsg.textContent = "Calcolo…";
      let dati;
      try { dati = await caricaLuoghi(); } catch (e) { cfMsg.className = "small warnmsg"; cfMsg.textContent = "Non riesco a leggere l'elenco dei luoghi: serve la connessione la prima volta."; return; }
      let belfiore = "";
      if ((a.luogoNascita || "").trim()) {
        const t = trovaLuogo(dati, a.luogoNascita);
        if (t.nessuno) { cfMsg.className = "small warnmsg"; cfMsg.textContent = "Luogo di nascita non trovato: scegli dall'elenco mentre scrivi (per l'estero scrivi lo stato)."; return; }
        if (t.ambiguo) {
          cfMsg.className = "small warnmsg"; cfMsg.textContent = "Ci sono più luoghi con questo nome: scegli quello giusto.";
          scelte.replaceChildren(...t.ambiguo.map((r) => h("button", { class: "btn small", onclick: () => { a.luogoNascita = etichettaLuogo(r); luogoIn.value = a.luogoNascita; calcola(); } }, etichettaLuogo(r))));
          return;
        }
        belfiore = t.luogo[0];
      }
      const r = calcolaCF({ cognome: a.cognome, nome: a.nome, sesso: a.sesso, nascita: a.nascita, belfiore });
      if (r.errore) { cfMsg.className = "small warnmsg"; cfMsg.textContent = r.errore; return; }
      a.cf = r.cf; cfIn.value = r.cf; verifica();
      if (cfMsg.className.includes("okmsg")) cfMsg.textContent = "✓ Calcolato dai dati inseriti. Controllalo sul tesserino sanitario.";
    };

    box.replaceChildren(h("h4", {}, "Dati anagrafici"),
      h("div", { class: "grid2" },
        campo("cognome", "Cognome"), campo("nome", "Nome"), campo("nascita", "Data di nascita", "date"),
        h("label", {}, "Luogo di nascita", luogoIn, luoghi),
        h("label", {}, "Sesso", sesso),
        h("label", {}, "Codice fiscale", cfIn),
        campo("indirizzo", "Residenza"), campo("telefono", "Telefono"), campo("email", "Email")),
      h("div", { class: "cfrow" }, h("button", { class: "btn small", onclick: calcola }, "Calcola il codice fiscale"), cfMsg), scelte,
      h("div", { class: "btnrow" },
        h("button", { class: "btn", onclick: () => show(meta) }, "Annulla"),
        h("button", { class: "btn primary", onclick: async () => {
          const done = busy("Salvo…");
          try { meta.anagrafica = a; await saveMeta(p, meta); toast("Dati salvati"); } catch (e) { toast("Errore: " + e.message, true); }
          done(); show(meta);
        } }, "Salva")));
    verifica();
  };
  loadMeta(p).then(show);
  return box;
}

function cardSanitari(p) {
  const box = h("div", { class: "card" }, h("h4", {}, "Dati sanitari"), h("div", { class: "spinner" }));
  const show = (meta) => {
    const s = meta.sanitari || {};
    const any = SANITARI_FIELDS.some(([k]) => sanitariValore(s, k));
    // i quattro campi si vedono sempre, anche vuoti (nei file dei pazienti non si scrive nulla finché non inserisci qualcosa)
    const rows = SANITARI_FIELDS.map(([k, l]) => { const v = sanitariValore(s, k); return h("div", { class: "kv" }, h("span", { class: "k" }, l), v ? h("span", { style: "white-space:pre-wrap" }, v) : h("span", { class: "muted" }, "—")); });
    box.replaceChildren(h("h4", {}, "Dati sanitari"),
      h("div", { class: "kvs" }, rows),
      h("button", { class: "btn small", onclick: () => edit(meta) }, any ? "Modifica" : "Inserisci dati"));
  };
  const edit = (meta) => {
    const s = { ...(meta.sanitari || {}) };
    const area = (k, l) => h("label", {}, l, h("textarea", { rows: 3, value: s[k] || "", oninput: (e) => { s[k] = e.target.value; } }));
    const ter = { farmaci: (s.terapiaFarmaci || []).map((x) => ({ ...x })) };
    box.replaceChildren(h("h4", {}, "Dati sanitari"),
      ...SANITARI_FIELDS.flatMap(([k, l]) => k === "terapia" ? [pannelloFarmaci(ter, () => {}, "Terapia: farmaci dall'elenco AIFA", "Aggiungi alla terapia"), area(k, "Terapia: altri farmaci e note")] : [area(k, l)]),
      h("div", { class: "btnrow" },
        h("button", { class: "btn", onclick: () => show(meta) }, "Annulla"),
        h("button", { class: "btn primary", onclick: async () => {
          const done = busy("Salvo…");
          try { if (ter.farmaci.length) s.terapiaFarmaci = ter.farmaci; else delete s.terapiaFarmaci; meta.sanitari = s; await saveMeta(p, meta); toast("Dati salvati"); } catch (e) { toast("Errore: " + e.message, true); }
          done(); show(meta);
        } }, "Salva")));
  };
  loadMeta(p).then(show);
  return box;
}

// ---------- eventi (es. "Febbre"): raggruppano i file collegati. Solo pazienti dello Studio. ----------
// Dati in ".paziente.json" (chiave "eventi"): [{ id, titolo, data, chiuso, files: [percorso relativo alla cartella del paziente] }]
function relPath(p, path) { return path.startsWith(p.path + "/") ? path.slice(p.path.length + 1) : path; }
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const eventLabel = (e) => e.titolo + " · " + itDate(e.data);
// Collega file (percorsi completi) a un evento; un file sta in un solo evento.
async function linkToEvent(p, eventId, paths) {
  const meta = await loadMeta(p);
  const rels = paths.filter(Boolean).map((x) => relPath(p, x));
  for (const e of meta.eventi) e.files = e.files.filter((f) => !rels.includes(f));
  const ev = eventId && meta.eventi.find((e) => e.id === eventId);
  if (ev) ev.files = [...new Set([...ev.files, ...rels])];
  await saveMeta(p, meta);
}
// Casella "Evento" per documenti e allegati: mostra solo gli eventi aperti, e solo se ce ne sono.
function eventSelect(p, fileName = null) { // con fileName (modifica) parte dall'evento del file, anche se chiuso
  if (p.group === "BMC") return null;
  const sel = h("select", {}, h("option", { value: "" }, "— nessuno —"));
  const box = h("label", { style: "display:none" }, "Collega a un evento", sel);
  const st = { iniziale: "" };
  loadMeta(p).then((meta) => {
    const rel = fileName ? relPath(p, join(p.path, fileName)) : null;
    const corr = rel ? meta.eventi.find((e) => e.files.includes(rel)) : null;
    const lista = meta.eventi.filter((e) => !e.chiuso || (corr && e.id === corr.id));
    if (!lista.length) return;
    sel.append(...lista.map((e) => h("option", { value: e.id }, eventLabel(e))));
    if (corr) { sel.value = corr.id; st.iniziale = corr.id; }
    box.style.display = "";
  });
  return { box, get value() { return sel.value; }, get iniziale() { return st.iniziale; } };
}
async function linkAfterSave(p, evSel, items) {
  if (!evSel || evSel.value === evSel.iniziale) return; // niente da cambiare
  try { await linkToEvent(p, evSel.value, items.filter(Boolean).map((x) => x.path)); }
  catch (e) { toast("Salvato, ma non collegato all'evento: " + e.message, true); }
}
// Collega (o scollega) un file già presente a un evento.
async function eventDialog(p, f) {
  const meta = await loadMeta(p), rel = relPath(p, f.path);
  if (!meta.eventi.length) return toast("Crea prima un evento nel riquadro “Eventi” della scheda.");
  let cur = (meta.eventi.find((e) => e.files.includes(rel)) || {}).id || "";
  // Elenco di scelte: si tocca una riga (quella attiva è evidenziata)
  const righe = [];
  const opt = (v, t, sub) => { const b = h("button", { type: "button", class: "opt" + (v === cur ? " on" : ""), onclick: () => { cur = v; righe.forEach(([x, bb]) => bb.classList.toggle("on", x === cur)); } },
    h("span", { class: "dot" }), h("span", { class: "otx" }, h("span", { class: "ot" }, t), sub ? h("span", { class: "os" }, sub) : null)); righe.push([v, b]); return b; };
  const close = modal("Collega a un evento", h("div", { class: "optlist" }, h("p", { class: "muted small" }, f.name), opt("", "Nessun evento"),
    ...meta.eventi.map((e) => opt(e.id, e.titolo, [e.data ? itDate(e.data) : "", e.chiuso ? "chiuso" : "aperto"].filter(Boolean).join(" · ")))),
    [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
     h("button", { class: "btn primary", onclick: async () => {
       close();
       try { await linkToEvent(p, cur, [f.path]); toast("Fatto"); } catch (e) { toast("Errore: " + e.message, true); }
       if (route().name === "p") render();
     } }, "Salva")]);
}
function cardEventi(p) {
  const box = h("div", { class: "card" }, h("h4", {}, "Eventi"), h("div", { class: "spinner" }));
  // Finestra dell'evento: nome e data, note libere, file collegati, e i pulsanti Chiudi evento / Elimina.
  const apri = (meta, e, byRel) => {
    const w = { titolo: e.titolo, data: e.data, note: e.note || "", files: [...e.files] }; // copia di lavoro: si applica solo con "Salva"
    const applica = () => { e.titolo = w.titolo.trim() || e.titolo; e.data = w.data; e.note = w.note; e.files = w.files; if (!e.note.trim()) delete e.note; };
    const tit = h("input", { value: w.titolo, autocomplete: "off", oninput: (x) => { w.titolo = x.target.value; } });
    const data = h("input", { type: "date", value: w.data, oninput: (x) => { w.data = x.target.value; } });
    const note = h("textarea", { class: "evnote", rows: 9, value: w.note, placeholder: "Note libere su questo evento…", oninput: (x) => { w.note = x.target.value; } });
    const elenco = h("ul", { class: "files" });
    const aggiorna = () => elenco.replaceChildren(...(w.files.length ? w.files.map((r) => { const f = byRel.get(r);
      return h("li", { class: "frow" },
        f ? h("button", { class: "file", onclick: () => openFile(f) }, h("span", { class: "ficon" }, icon(f.name)), h("span", { class: "fbody" }, h("span", { class: "fname" }, f.name), h("span", { class: "fmeta" }, f.date ? itDate(f.date) : "")))
          : h("span", { class: "file muted small" }, r + " (non trovato: spostato o rinominato?)"),
        h("button", { class: "btn small appbtn", title: "Scollega dall'evento", onclick: () => { w.files = w.files.filter((x) => x !== r); aggiorna(); } }, "✕"));
    }) : [h("li", { class: "plain muted small" }, "Nessun file collegato. Usa 🏷 accanto a un documento, oppure scegli l'evento quando crei o allegi un file.")]));
    aggiorna();
    let close;
    const chiudiEvento = () => { applica(); e.chiuso = !e.chiuso; close(); save(meta, e.chiuso ? "Evento chiuso" : "Evento riaperto"); };
    const elimina = () => {
      const c2 = modal("Elimina evento", h("p", {}, `Elimino l'evento “${e.titolo}”? I file collegati restano nella cartella del paziente: si scollegano soltanto.`),
        [h("button", { class: "btn", onclick: () => c2() }, "Annulla"),
         h("button", { class: "btn primary", onclick: () => { c2(); close(); meta.eventi = meta.eventi.filter((x) => x !== e); save(meta, "Evento eliminato"); } }, "Elimina")]);
    };
    close = modal(e.titolo + (e.chiuso ? " (chiuso)" : ""),
      h("div", { class: "evmodal" },
        h("div", { class: "grid2" }, h("label", {}, "Evento", tit), h("label", {}, "Data", data)),
        h("label", {}, "Note", note),
        h("h4", {}, "File collegati"), elenco,
        h("div", { class: "btnrow wrap" }, h("button", { class: "btn", onclick: chiudiEvento }, e.chiuso ? "Riapri evento" : "Chiudi evento"), h("button", { class: "btn", onclick: elimina }, "Elimina evento"))),
      [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
       h("button", { class: "btn primary", onclick: () => { applica(); close(); save(meta, "Salvato"); } }, "Salva")]);
    elenco.closest(".modal")?.classList.add("wide"); // finestra più larga: note e file hanno spazio
  };
  const save = async (meta, ok) => { try { await saveMeta(p, meta); if (ok) toast(ok); } catch (e) { toast("Errore: " + e.message, true); } show(meta); };
  const show = (meta) => {
    const byRel = new Map(p.files.map((f) => [relPath(p, f.path), f]));
    const ordered = [...meta.eventi].sort((a, b) => (a.chiuso - b.chiuso) || (b.data || "").localeCompare(a.data || ""));
    // Elenco compatto: una riga per evento (nome, data, stato, numero di file). Il tocco apre la finestra con note e file.
    const row = (e) => h("li", { class: "plain evrow" },
      h("button", { class: "file", onclick: () => apri(meta, e, byRel) },
        h("span", { class: "ficon" }, e.chiuso ? "✔️" : "🩺"),
        h("span", { class: "fbody" }, h("span", { class: "fname" }, e.titolo),
          h("span", { class: "fmeta" }, [itDate(e.data), e.chiuso ? "chiuso" : "aperto", e.files.length + " file",(e.note || "").trim() ? "con note" : ""].filter(Boolean).join(" · ")))));
    box.replaceChildren(h("h4", {}, "Eventi"),
      ordered.length ? h("ul", { class: "files" }, ordered.map(row)) : h("p", { class: "muted small" }, "Nessun evento. Un evento (es. “Febbre”) raggruppa i documenti di un episodio acuto."),
      h("button", { class: "btn small", onclick: () => nuovo(meta) }, "+ Nuovo evento"));
  };
  const nuovo = (meta) => {
    const ev = { id: newId(), titolo: "", data: todayISO(), chiuso: false, files: [] };
    const tit = h("input", { placeholder: "Es. Febbre", autocomplete: "off", oninput: (e) => { ev.titolo = e.target.value; } });
    const data = h("input", { type: "date", value: ev.data, oninput: (e) => { ev.data = e.target.value; } });
    box.replaceChildren(h("h4", {}, "Eventi"),
      h("div", { class: "grid2" }, h("label", {}, "Evento", tit), h("label", {}, "Data", data)),
      h("div", { class: "btnrow" },
        h("button", { class: "btn", onclick: () => show(meta) }, "Annulla"),
        h("button", { class: "btn primary", onclick: () => { if (!ev.titolo.trim()) return toast("Scrivi il nome dell'evento", true); ev.titolo = ev.titolo.trim(); meta.eventi.push(ev); save(meta, "Evento creato"); } }, "Crea")));
    tit.focus();
  };
  loadMeta(p).then(show);
  return box;
}

function cardNote(p) {
  const box = h("div", { class: "card note" }, h("h4", {}, "🔒 Note private"), h("div", { class: "spinner" }));
  loadMeta(p).then(async (meta) => {
    let text = "", saved = "";
    if (meta.id) { try { const j = await S.drive.readJson(notePath(meta.id)); text = (j && j.text) || ""; } catch (e) { console.warn("note", e); } }
    saved = text;
    const st = h("span", { class: "muted small" }, "");
    const ta = h("textarea", { rows: 6, placeholder: "Appunti riservati su questo paziente…", value: text, oninput: (e) => { text = e.target.value; st.textContent = text === saved ? "" : "modifiche non salvate"; } });
    box.replaceChildren(h("h4", {}, "🔒 Note private"), ta,
      h("p", { class: "muted small" }, "Solo per te: non compaiono mai nei documenti e non stanno nella cartella del paziente (sono in “_Gestionale/note”)."),
      h("div", { class: "btnrow wrap" }, h("button", { class: "btn small primary", onclick: async () => {
        try {
          if (!meta.id) await saveMeta(p, meta);
          await S.drive.writeJson(notePath(meta.id), { text, updated: new Date().toISOString() });
          saved = text; st.textContent = "salvate ✓";
        } catch (e) { toast("Errore: " + e.message, true); }
      } }, "Salva note"), st));
  });
  return box;
}

// ---------- referto BMC ----------
const BMC_FIELDS = [
  ["numero", "Numero incarico", "text"], ["paziente", "Paz.", "text"], ["nascita", "Data di nascita", "date"],
  ["dataVisita", "Data visita", "date"], ["luogoVisita", "Luogo visita", "text"], ["medico", "Medico incaricato", "text"],
];
function viewBmcDoc(key) {
  const p = patientByKey(key);
  if (!p) return h("section", { class: "card" }, h("p", {}, "Paziente non trovato."));
  const d = { ...EMPTY_BMC_DOC(), paziente: p.name, consensoNome: p.name, medico: S.bmc.medico || S.st.profile.nome || "", luogoVisita: S.bmc.luogo || "", conFirma: !!(S.st.profile.firmaData || S.st.profile.timbroData) };
  const prev = h("div", { class: "preview" });
  const upd = () => { prev.innerHTML = bmcHtml(d, S.bmc, S.st.profile, esc); };
  const el = {};
  const inp = (k, label, type = "text") => (el[k] = h("input", { type, value: d[k], autocomplete: "off", oninput: (e) => { d[k] = e.target.value; if (k === "paziente" && d.consensoNome === prevName) { d.consensoNome = d.paziente; el.consensoNome.value = d.paziente; } if (k === "paziente") prevName = d.paziente; upd(); } }));
  let prevName = d.paziente;
  const area = (k, rows = 3) => (el[k] = h("textarea", { rows, value: d[k], oninput: (e) => { d[k] = e.target.value; upd(); } }));
  const small = (k, ph) => (el[k] = h("input", { value: d[k], placeholder: ph, inputmode: "decimal", oninput: (e) => { d[k] = e.target.value; upd(); } }));
  const L = (t, node) => h("label", {}, t, node);

  // Firma del paziente: sullo schermo di questo dispositivo, oppure sul telefono/tablet del medico tramite QR (il file passa da OneDrive).
  const sigBox = h("div", { class: "sigbox" });
  const showSig = () => sigBox.replaceChildren(
    d.firmaPazienteData ? h("img", { class: "sigprev", src: d.firmaPazienteData, alt: "firma del paziente" }) : h("span", { class: "muted small" }, "Nessuna firma del paziente: resta la riga da firmare a mano."),
    h("div", { class: "btnrow wrap" },
      h("button", { class: "btn small", onclick: async () => { const r = await apriFirma({ titolo: firmaPaziente(d.sesso) }); if (r) { d.firmaPazienteData = r.dataUrl; showSig(); upd(); } } }, "✍️ Fai firmare qui"),
      CONFIG.relayUrl ? h("button", { class: "btn small", onclick: firmaDalPaziente }, "📲 Il paziente firma col suo telefono") : null,
      matchMedia("(pointer: coarse)").matches ? null : h("button", { class: "btn small", onclick: firmaAltroDispositivo }, "📲 Firma sul mio telefono o tablet"),
      d.firmaPazienteData ? h("button", { class: "btn small", onclick: () => { d.firmaPazienteData = ""; showSig(); upd(); } }, "Togli la firma") : null));
  async function firmaDalPaziente() { // il paziente firma col SUO telefono: la firma arriva cifrata dal ponte
    const token = nuovoToken(), key = nuovaChiave();
    const url = new URL("firma/", location.href).href.split("#")[0] + "#" + token + "." + key; // pagina a sé: si apre subito il riquadro di firma, senza app né accesso
    const box = h("div", { class: "qrbox" }, h("div", { class: "spinner" }));
    const body = h("div", {}, box, h("input", { class: "linkbox", readonly: true, value: url, "aria-label": "Link di firma", onclick: (e) => e.target.select() }), h("p", { class: "muted small" }, "Il paziente inquadra il codice con la fotocamera del suo telefono, apre il link e firma. La firma compare qui da sola. Il codice vale una volta sola e per 15 minuti."));
    const close = modal("Firma col telefono del paziente", body, [h("button", { class: "btn", onclick: () => close() }, "Annulla")]);
    disegnaQr(box, url);
    let busyPoll = false;
    const t = setInterval(async () => {
      if (!document.body.contains(body)) return clearInterval(t);
      if (busyPoll) return; busyPoll = true;
      try {
        const res = await fetch(CONFIG.relayUrl + "/f/" + token);
        if (res.status === 404) return;
        if (!res.ok) throw new Error("ponte " + res.status);
        const sig = await normalizzaFirma(await decifraFirma(key, await res.text()));
        clearInterval(t); d.firmaPazienteData = sig.dataUrl;
        close(); showSig(); upd(); toast("Firma ricevuta");
      } catch (e) { console.warn("firma", e); } finally { busyPoll = false; }
    }, 2000);
  }
  async function firmaAltroDispositivo() {
    const token = nuovoToken();
    const url = location.origin + location.pathname + "#/firma/" + token;
    const file = join(CONFIG.rootPath, CONFIG.appFolder, "firme", token + ".png");
    const box = h("div", { class: "qrbox" }, h("div", { class: "spinner" }));
    const body = h("div", {}, box, h("p", { class: "muted small" }, "Inquadra il codice con il telefono o il tablet su cui hai già aperto l'app (stesso account OneDrive), poi passa il dispositivo al paziente. La firma compare qui da sola."));
    const close = modal("Firma sul telefono o tablet", body, [h("button", { class: "btn", onclick: () => close() }, "Annulla")]);
    disegnaQr(box, url);
    let busyPoll = false;
    const t = setInterval(async () => {
      if (!document.body.contains(body)) return clearInterval(t);
      if (busyPoll) return; busyPoll = true;
      try {
        if (!(await S.drive.stat(file))) return;
        const sig = await normalizzaFirma(await S.drive.blob(file));
        clearInterval(t); d.firmaPazienteData = sig.dataUrl;
        S.drive.remove(file).catch(() => {}); // il file di passaggio non serve più (finisce nel cestino di OneDrive)
        close(); showSig(); upd(); toast("Firma ricevuta");
      } catch (e) { console.warn("firma", e); } finally { busyPoll = false; }
    }, 2500);
  }
  const form = h("div", { class: "card" },
    h("h2", {}, "Medical report BMCh24"), h("p", { class: "muted" }, "Paziente: " + p.name),
    h("div", { class: "grid2" }, L("Numero incarico", inp("numero")), L("Paz.", inp("paziente"))),
    h("div", { class: "grid2" }, L("Data di nascita", inp("nascita", "", "date")), L("Medico incaricato", inp("medico"))),
    h("div", { class: "grid2" }, L("Data visita", inp("dataVisita", "", "date")), L("Luogo visita", inp("luogoVisita"))),
    L("Motivo della chiamata", area("motivo", 3)),
    h("h4", {}, "Anamnesi"),
    L("APR (anamnesi patologica remota)", area("apr", 3)), L("APP (anamnesi patologica prossima)", area("app", 3)), L("Allergie", area("allergie", 2)),
    h("h4", {}, "Parametri vitali all'ingresso"),
    h("div", { class: "grid4" }, L("P.A. max", small("pa1", "120")), L("P.A. min (mmHg)", small("pa2", "80")), L("F.C. (/min)", small("fc", "72")), L("F.R. (/min)", small("fr", "16")), L("T° (°C)", small("temp", "36.5")), L("SpO2 (%)", small("spo2", "98"))),
    h("h4", {}, "Esame obiettivo"),
    L("Neurologia", area("neuro", 2)), L("Torace", area("torace", 2)), L("Addome", area("addome", 2)), L("Arti inferiori", area("arti", 2)), L("Altro", area("altro", 2)),
    L("DIAGNOSI", area("diagnosi", 4)), L("PROGNOSI", area("prognosi", 3)), L("Conclusione / TERAPIA", area("terapia", 6)),
    L("Note aggiuntive (facoltativo, es. traduzione)", area("extra", 4)),
    h("h4", {}, "Consenso e firme"),
    h("div", { class: "grid2" }, L("Paziente (cognome e nome) nel consenso", inp("consensoNome")), L("Firma del paziente — precisazione (facoltativa, es. familiare)", inp("firmaNote"))),
    h("label", { class: "check" }, h("input", { type: "checkbox", checked: d.conFirma, onchange: (e) => { d.conFirma = e.target.checked; upd(); } }), " Inserisci la mia firma e il mio timbro"),
    h("h4", {}, "Firma del paziente"),
    sigBox,
    S.bmc.logoData ? null : h("a", { class: "banner", href: "#/impostazioni" }, "⚠︎ Logo BMCh24 non impostato › "));

  const makeDocx = () => buildBmcDocx(d, S.bmc, S.st.profile);
  const makePdf = () => buildBmcPdf(d, S.bmc, S.st.profile);
  const shareBtn = shareButton(makePdf, () => pdfNameOf(bmcFileName(d)), "application/pdf", () => JSON.stringify(d));
  form.append(h("div", { class: "btnrow wrap" },
    h("a", { class: "btn", href: "#/p/" + encodeURIComponent(p.path) }, "Annulla"),
    shareBtn,
    h("button", { class: "btn", onclick: () => { if (!printHtml(bmcHtml(d, S.bmc, S.st.profile, esc), "Medical report")) toast("Il browser ha bloccato la finestra: consenti i popup", true); } }, "🖨 Stampa"),
    h("button", { class: "btn", onclick: async () => { const b = await guard(makePdf); if (b) saveBlob(b, pdfNameOf(bmcFileName(d))); } }, "⬇︎ PDF"),
    h("button", { class: "btn", onclick: async () => { const b = await guard(makeDocx); if (b) saveBlob(b, bmcFileName(d)); } }, "⬇︎ Word"),
    h("button", { class: "btn primary", onclick: async () => {
      const r = await guard(() => Promise.all([makeDocx(), makePdf()])); if (!r) return;
      const done = busy("Salvo Word e PDF nella cartella del paziente…");
      let up, upPdf;
      try { [up, upPdf] = await Promise.all([S.drive.upload(p.path, bmcFileName(d), r[0]), S.drive.upload(p.path, pdfNameOf(bmcFileName(d)), r[1])]); }
      catch (e) { done(); return toast("Errore nel salvataggio: " + e.message, true); }
      done(); afterSave(p, [up, upPdf]);
      savedDialog(p, { pdf: r[1], pdfName: pdfNameOf(bmcFileName(d)), docxName: bmcFileName(d), docxUrl: up && up.webUrl });
    } }, "Salva su OneDrive (Word + PDF)")));
  showSig(); upd();

  // Dati anagrafici del paziente (se inseriti) precompilano il modulo
  loadMeta(p).then((meta) => {
    const a = meta.anagrafica, full = patientFullName(p, meta);
    if (full !== d.paziente) { d.paziente = full; el.paziente.value = full; if (d.consensoNome === prevName) { d.consensoNome = full; el.consensoNome.value = full; } prevName = full; }
    if (a.nascita && !d.nascita) { d.nascita = a.nascita; el.nascita.value = a.nascita; }
    if (a.sesso) d.sesso = a.sesso; // il consenso e la firma seguono il sesso
    upd();
  });
  return h("section", {}, form, h("div", { class: "card" }, h("h4", {}, "Anteprima"), prev));
}

// ---------- impostazioni BMC ----------
function cardBmcSettings() {
  const B = { ...S.bmc };
  const box = h("div", { class: "imgbox" });
  const btns = h("div", { class: "btnrow wrap" });
  const show = () => {
    box.replaceChildren(B.logoData ? h("img", { src: B.logoData, alt: "logo BMC" }) : h("span", { class: "muted small" }, "nessun logo"));
    btns.replaceChildren(fileInp, h("button", { class: "btn small", onclick: () => fileInp.click() }, B.logoData ? "Sostituisci logo" : "Carica logo"));
  };
  const fileInp = h("input", { type: "file", accept: "image/*", hidden: true, onchange: async () => {
    if (!fileInp.files[0]) return;
    try { B.logoData = await toPngDataUrl(fileInp.files[0], 1000, false); show(); } catch (e) { toast(e.message, true); }
  } });
  show();
  const t = (k, label) => h("label", {}, label, h("input", { value: B[k] || "", oninput: (e) => (B[k] = e.target.value) }));
  return h("div", { class: "card" }, h("h4", {}, "Cliente BMCh24"),
    box, btns,
    h("div", { class: "grid2" }, t("titolo", "Titolo del referto"), t("direzione", "Direzione sanitaria")),
    h("div", { class: "grid2" }, t("medico", "Medico incaricato (predefinito)"), t("luogo", "Luogo visita (predefinito)")),
    h("div", { class: "btnrow" }, h("button", { class: "btn primary", onclick: async () => {
      const done = busy("Salvo…");
      try {
        if (S.bmcP) await S.bmcP;
        if (S.bmcErr) { loadBmc(); throw new Error("i dati BMC non sono stati letti (" + S.bmcErr + "). Per non perdere il logo non salvo: ricarica la pagina e riprova."); }
        S.bmc = { ...DEFAULT_BMC, ...B }; await S.drive.writeJson(bmcPath(), S.bmc); toast("Impostazioni BMC salvate");
      } catch (e) { toast("Errore: " + e.message, true); }
      done();
    } }, "Salva")));
}

async function loadBmc() {
  try { const j = await S.drive.readJson(bmcPath()); if (j) S.bmc = { ...DEFAULT_BMC, ...j }; S.bmcErr = ""; } catch (e) { S.bmcErr = e.message || "errore"; console.warn("bmc", e); }
}

// ---------- avvio ----------
function showFatal(e) {
  if (e && e.status === 404 && S.drive && !S.drive.isDemo) return noFolderScreen();
  $("#app").replaceChildren(h("div", { class: "center" }, h("div", { class: "card" },
    h("h2", {}, "Qualcosa non va"),
    h("p", {}, String((e && e.message) || e)),
    h("button", { class: "btn primary", onclick: () => location.reload() }, "Riprova"))));
}

function noFolderScreen() {
  screen(h("h2", {}, "Non trovo la cartella pazienti"),
    h("p", {}, "Account collegato: ", h("b", {}, S.account || "sconosciuto")),
    h("p", { class: "muted" }, `In questo OneDrive non esiste la cartella “${CONFIG.rootPath}”. Di solito significa che hai fatto l'accesso con un account diverso da quello dei pazienti (ad esempio quello di lavoro o dell'università), oppure che la cartella ha un altro percorso.`),
    h("div", { class: "btnrow wrap" },
      h("button", { class: "btn", onclick: () => { clearCaches(); logout(); } }, "Accedi con un altro account"),
      h("button", { class: "btn primary", onclick: () => pickFolder() }, "Scegli la cartella")));
}

// Sceglie la cartella dei pazienti navigando nel OneDrive (valida solo su questo dispositivo)
async function pickFolder() {
  let path = "";
  const cur = h("div", { class: "muted small" }), listEl = h("div", { class: "files" });
  const useBtn = h("button", { class: "btn primary", onclick: () => {
    if (!path) return toast("Entra nella cartella dei pazienti", true);
    try { localStorage.setItem("gp_root", path); localStorage.setItem("gp_bmc", join(path.split("/").slice(0, -1).join("/"), "BMC")); } catch {}
    location.reload();
  } }, "Usa questa cartella");
  const close = modal("Scegli la cartella dei pazienti", h("div", {}, cur, listEl), [h("button", { class: "btn", onclick: () => close() }, "Annulla"), useBtn]);
  const show = async () => {
    cur.textContent = "OneDrive" + (path ? " / " + path.split("/").join(" / ") : "");
    listEl.replaceChildren(h("div", { class: "spinner" }));
    let items = [];
    try { items = (await S.drive.list(path)).filter((x) => x.isFolder).sort((a, b) => a.name.localeCompare(b.name, "it")); } catch (e) { toast("Errore: " + e.message, true); }
    listEl.replaceChildren(
      path ? h("button", { class: "file", onclick: () => { path = path.split("/").slice(0, -1).join("/"); show(); } }, h("span", { class: "ficon" }, "↩︎"), h("span", { class: "fbody" }, "Indietro")) : "",
      ...items.map((x) => h("button", { class: "file", onclick: () => { path = x.path; show(); } }, h("span", { class: "ficon" }, "📁"), h("span", { class: "fbody" }, x.name))),
      items.length ? "" : h("p", { class: "muted small" }, "Nessuna sottocartella."));
  };
  show();
}

function screen(...kids) { $("#app").replaceChildren(h("div", { class: "center" }, h("div", { class: "card login" }, ...kids))); }

async function startWith(drive) {
  S.drive = drive;
  if (drive.isDemo) window.__S = S; // solo in prova: serve ai test automatici
  if (route().name === "firma") return paginaFirma(route().arg); // aperto dal QR del computer: solo il riquadro per firmare
  buildShell();
  setTimeout(() => richiesteUI(), 0); // avvia il controllo automatico delle risposte dei pazienti
  // Impostazioni e dati BMC (con le immagini) si leggono in background: non bloccano la comparsa dell'elenco.
  S.stP = timed("impostazioni: lettura", () => loadSettings()).finally(() => (S.stDone = true));
  S.bmcP = timed("dati BMC: lettura", () => loadBmc()).finally(() => (S.bmcDone = true));
  const cached = drive.isDemo ? null : loadCache();
  const afterSettings = () => { if (S.raw) { S.sc = applyHidden(S.raw); renderList(); } }; // cartelle nascoste, appena lette le impostazioni
  if (cached) { // avvio immediato dalla copia salvata, poi aggiornamento silenzioso
    S.raw = cached; S.good = cached; S.sc = applyHidden(cached); S.tFirst = performance.now();
    render(); mark("elenco pronto (da copia salvata)");
    S.stP.then(afterSettings);
    refresh(true, true).then(() => mark("elenco aggiornato da OneDrive"));
    return;
  }
  S.stP.then(afterSettings);
  await refresh(true); // senza schermata di attesa: l'elenco dei nomi compare appena letto
  mark("elenco pronto (letto da OneDrive)");
}async function boot() {
  const demo = new URLSearchParams(location.search).has("demo");
  // Vecchi QR della firma (v27): ora il QR apre la pagina autonoma firma/, senza app né accesso.
  const qr = location.hash.match(/^#\/firma\/([a-f0-9]{24})\.([a-f0-9]{32})$/); // vecchi QR (v27): si rinvia alla pagina di firma autonoma
  if (qr) { location.replace(new URL("firma/", location.href).href.split("#")[0] + "#" + qr[1] + "." + qr[2]); return; }
  if (demo) return startWith(new DemoDrive(CONFIG.rootPath, CONFIG.bmcPath));
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    // Quando esce una versione nuova dell'app, il service worker la attiva: si ricarica da soli (solo su elenco/scheda, mai mentre si scrive).
    if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (S.reloading) return;
      if (/[#&?](code|state|error)=/.test(location.hash)) return; // sto tornando dal login Microsoft: non ricaricare
      const r = route().name;
      if (r === "home" || r === "p") { S.reloading = true; location.reload(); } else toast("Nuova versione disponibile: ricarica la pagina quando hai finito.");
    });
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {}); // il file del service worker non va mai preso dalla memoria del browser
  }
  let a;
  try { a = await initAuth(); } catch (e) { return showFatal(e); }
  const demoBtn = h("a", { class: "btn", href: "?demo=1" }, "Prova la demo");
  if (a.state === "noclient") {
    const id = h("input", { placeholder: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx", autocomplete: "off" });
    return screen(h("h2", {}, "Gestionale pazienti"),
      h("p", {}, "Prima di collegare OneDrive serve registrare l'app su Microsoft (una volta sola, gratis). Segui la GUIDA.md e incolla qui l'“ID applicazione (client)”."),
      h("label", {}, "ID applicazione", id),
      h("div", { class: "btnrow wrap" }, demoBtn, h("button", { class: "btn primary", onclick: () => { if (id.value.trim()) { saveClientId(id.value); location.reload(); } } }, "Continua")));
  }
  if (a.state === "loggedout") {
    return screen(h("h2", {}, "Gestionale pazienti"), h("p", {}, "Accedi con il tuo account Microsoft per collegare la cartella dei pazienti su OneDrive."),
      h("div", { class: "btnrow wrap" }, demoBtn, h("button", { class: "btn primary", onclick: () => login() }, "Accedi con Microsoft")));
  }
  S.account = a.account.username || "";
  return startWith(new GraphDrive());
}

boot();
