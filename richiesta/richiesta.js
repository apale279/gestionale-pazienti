// Pagina del paziente: non legge nulla di lui. Mostra un modulo vuoto o un consenso da firmare, cifra la risposta sul telefono e la invia.
import { cifra } from "../rcrypto.js";

const API = "https://richieste-paziente.apale279.workers.dev";
const m = document.getElementById("m"), passo = document.getElementById("passo");
const h = (tag, a = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a)) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ""); else if (v !== false && v != null) e.setAttribute(k, v); } for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
const mostra = (...n) => m.replaceChildren(...n);
const id = location.hash.slice(1);

function fine(titolo, testo) {
  passo.textContent = "";
  mostra(h("div", { class: "ok", "aria-hidden": "true" }, "✓"), h("h1", {}, titolo), h("p", {}, testo),
    h("p", { class: "nota" }, "Il link non funziona più. Se serve inviare altro, il medico ti manderà un nuovo link."));
  history.replaceState(null, "", location.pathname); // toglie il codice dall'indirizzo
}
const errore = (t) => { passo.textContent = ""; mostra(h("h1", {}, "Link non valido"), h("p", {}, t)); };

async function invia(req, payload) {
  const testo = await cifra(req.pub, JSON.stringify({ v: 1, kind: req.kind, quando: new Date().toISOString(), ...payload }));
  const r = await fetch(`${API}/r/${id}`, { method: "PUT", body: testo, headers: { "Content-Type": "text/plain" } });
  if (r.status === 404) throw new Error("Questo link è scaduto o è già stato usato.");
  if (!r.ok) throw new Error("Invio non riuscito (" + r.status + "). Riprova tra poco.");
}

function campo(c) {
  const a = { id: "c_" + c.k, name: c.k, autocomplete: "off", autocapitalize: "off" };
  let el;
  if (c.tipo === "textarea") el = h("textarea", a);
  else if (c.tipo === "sesso") el = h("select", a, h("option", { value: "" }, ""), h("option", { value: "F" }, "Femmina"), h("option", { value: "M" }, "Maschio"));
  else el = h("input", { ...a, type: c.tipo === "date" ? "date" : c.tipo === "tel" ? "tel" : c.tipo === "email" ? "email" : "text", inputmode: c.tipo === "tel" ? "tel" : null });
  return h("label", { for: a.id }, c.label, el);
}

function modulo(req) {
  const msg = h("div", { class: "msg", role: "alert" });
  const btn = h("button", { class: "primary", type: "button" }, "Invia al medico");
  const campi = req.campi || [];
  btn.addEventListener("click", async () => {
    const dati = {};
    for (const c of campi) { const v = (document.getElementById("c_" + c.k).value || "").trim(); if (v) dati[c.k] = v; }
    if (!Object.keys(dati).length) { msg.textContent = "Scrivi almeno una voce."; return; }
    btn.disabled = true; msg.textContent = "Invio in corso…";
    try { await invia(req, { dati }); fine("Inviato al medico", "Il tuo medico ha ricevuto i dati. Puoi chiudere questa pagina."); }
    catch (e) { msg.textContent = e.message; btn.disabled = false; }
  });
  mostra(h("h1", {}, req.titolo || "Completa i tuoi dati"), h("p", {}, "Scrivi solo le voci qui sotto. Quello che invii arriva soltanto al tuo medico."), ...campi.map(campo), msg, btn);
}

function consenso(req) {
  passo.textContent = "Passo 1 di 2";
  const corpo = h("div", { class: "testo", tabindex: "0" }, String(req.testo || "").split(/\n{2,}/).filter(Boolean).map((p) => h("p", {}, p)));
  const sp = h("input", { type: "checkbox", id: "letto" });
  const avanti = h("button", { class: "primary", type: "button", disabled: true }, "Continua alla firma");
  sp.addEventListener("change", () => { avanti.disabled = !sp.checked; });
  avanti.addEventListener("click", () => firma(req));
  mostra(h("h1", {}, req.titolo || "Consenso"), corpo, h("label", { class: "spunta", for: "letto" }, sp, "Ho letto e ho capito il testo."), avanti);
}

function firma(req) {
  passo.textContent = "Passo 2 di 2"; scrollTo(0, 0);
  const canvas = h("canvas", { "aria-label": "Riquadro per la firma" });
  const vuoto = h("div", { class: "vuoto" }, "Firma qui con il dito");
  const pad = h("div", { class: "pad" }, canvas, h("div", { class: "riga" }), vuoto);
  const nome = h("input", { id: "nome", type: "text", autocomplete: "off", autocapitalize: "words" });
  const msg = h("div", { class: "msg", role: "alert" });
  const bCanc = h("button", { type: "button" }, "Cancella e rifai");
  const bInvia = h("button", { class: "primary", type: "button" }, "Firma e invia");
  const bTorna = h("button", { type: "button" }, "Indietro");
  mostra(h("h1", {}, "Firma qui sotto"), h("p", {}, "Scrivi nome e cognome, poi disegna la tua firma con il dito dentro il riquadro."),
    h("label", { for: "nome" }, "Nome e cognome", nome), pad, bCanc,
    h("p", { class: "nota" }, "Premendo il tasto qui sotto, il consenso firmato viene inviato al tuo medico."), msg, h("div", { class: "riga2" }, bTorna, bInvia));

  let strokes = [], cur = null;
  const g = canvas.getContext("2d");
  const fit = () => { const r = pad.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); canvas.width = Math.round(r.width * d); canvas.height = Math.round(r.height * d); g.setTransform(d, 0, 0, d, 0, 0); disegna(); };
  const disegna = () => {
    g.clearRect(0, 0, canvas.width, canvas.height); g.lineCap = g.lineJoin = "round"; g.strokeStyle = g.fillStyle = "#111"; g.lineWidth = 2.8;
    const W = pad.clientWidth, H = pad.clientHeight;
    for (const s of strokes) {
      const q = s.map((p) => ({ x: p.x * W, y: p.y * H }));
      if (q.length === 1) { g.beginPath(); g.arc(q[0].x, q[0].y, 1.6, 0, 7); g.fill(); continue; }
      g.beginPath(); g.moveTo(q[0].x, q[0].y);
      for (let i = 1; i < q.length - 1; i++) g.quadraticCurveTo(q[i].x, q[i].y, (q[i].x + q[i + 1].x) / 2, (q[i].y + q[i + 1].y) / 2);
      g.lineTo(q[q.length - 1].x, q[q.length - 1].y); g.stroke();
    }
    vuoto.style.display = strokes.length ? "none" : "";
  };
  const pt = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); canvas.setPointerCapture(e.pointerId); cur = [pt(e)]; strokes.push(cur); disegna(); });
  canvas.addEventListener("pointermove", (e) => { if (!cur) return; e.preventDefault(); cur.push(pt(e)); disegna(); });
  const su = () => { cur = null; };
  canvas.addEventListener("pointerup", su); canvas.addEventListener("pointercancel", su);
  addEventListener("resize", fit); requestAnimationFrame(fit);
  const lunghezza = () => { const W = pad.clientWidth, H = pad.clientHeight; return strokes.reduce((a, s) => a + s.reduce((b, p, i) => (i ? b + Math.hypot((p.x - s[i - 1].x) * W, (p.y - s[i - 1].y) * H) : b), 0), 0); };

  bCanc.addEventListener("click", () => { strokes = []; disegna(); msg.textContent = ""; });
  bTorna.addEventListener("click", () => { removeEventListener("resize", fit); consenso(req); });
  bInvia.addEventListener("click", async () => {
    const n = nome.value.trim().replace(/\s+/g, " ");
    if (n.length < 3 || !n.includes(" ")) { msg.textContent = "Scrivi nome e cognome."; nome.focus(); return; }
    if (lunghezza() < 40) { msg.textContent = "Disegna la tua firma nel riquadro."; return; }
    bInvia.disabled = bCanc.disabled = bTorna.disabled = true; msg.textContent = "Invio in corso…";
    try {
      const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(req.testo || ""))))].map((b) => b.toString(16).padStart(2, "0")).join("");
      await invia(req, { nome: n, firma: canvas.toDataURL("image/png"), titolo: req.titolo || "", testoSha256: sha });
      removeEventListener("resize", fit);
      fine("Inviato al medico", "Il tuo medico ha ricevuto il consenso firmato. Puoi chiudere questa pagina.");
    } catch (e) { msg.textContent = e.message; bInvia.disabled = bCanc.disabled = bTorna.disabled = false; }
  });
}

(async () => {
  if (!/^[a-f0-9]{24}$/.test(id)) return errore("Il link è incompleto. Chiedi al medico di rimandarlo.");
  try {
    const r = await fetch(`${API}/q/${id}`, { cache: "no-store" });
    if (r.status === 404) return errore("Il link è scaduto o è già stato usato. Chiedi al medico di mandarne uno nuovo.");
    if (!r.ok) throw new Error();
    const req = await r.json();
    document.getElementById("studio").textContent = req.studio || "Studio medico";
    document.title = req.studio || "Studio medico";
    if (req.kind === "consenso") consenso(req); else modulo(req);
  } catch { errore("Non riesco a collegarmi. Controlla la connessione e riprova."); }
})();
