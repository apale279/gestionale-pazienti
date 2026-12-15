// Pagina del paziente: non legge nulla di lui. Mostra un modulo vuoto o un consenso da firmare, cifra la risposta sul telefono e la invia.
import { cifra, decifraConChiave } from "../rcrypto.js";
import { consensoDef, partiRiga, mancano } from "../consensi.js";

const API = "https://richieste-paziente.apale279.workers.dev";
const m = document.getElementById("m"), passo = document.getElementById("passo");
const h = (tag, a = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a)) { if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ""); else if (v !== false && v != null) e.setAttribute(k, v); } for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c)); return e; };
const mostra = (...n) => m.replaceChildren(...n);
const [id, chiave] = location.hash.slice(1).split("."); // il consenso porta anche una chiave: sta solo nel link

function fine(titolo, testo) {
  passo.textContent = "";
  mostra(h("div", { class: "ok", "aria-hidden": "true" }, "✓"), h("h1", {}, titolo), h("p", {}, testo),
    h("p", { class: "nota" }, "Il link non funziona più. Se serve inviare altro, il medico ti manderà un nuovo link."));
  history.replaceState(null, "", location.pathname); // toglie il codice dall'indirizzo
}
const errore = (t) => { passo.textContent = ""; mostra(h("h1", {}, "Link non valido"), h("p", {}, t)); };

// Invia una risposta cifrata. Con il link a più passi (kind "richiesta") ogni passo ha il suo nome ("dati", "cure", …) e parte da solo.
async function invia(req, payload, passoNome) {
  const multi = req.kind === "richiesta";
  const testo = await cifra(req.pub, JSON.stringify({ v: 1, kind: passoNome === "dati" ? "dati" : req.kind === "richiesta" ? "consenso" : req.kind, quando: new Date().toISOString(), ...payload }));
  const r = await fetch(`${API}/r/${id}${multi ? "/" + passoNome : ""}`, { method: "PUT", body: testo, headers: { "Content-Type": "text/plain" } });
  if (multi && r.status === 409) return; // già inviato (es. dopo un ricaricamento): si va avanti
  if (r.status === 404) throw new Error("Questo link è scaduto o è già stato usato.");
  if (!r.ok) throw new Error("Invio non riuscito (" + r.status + "). Riprova tra poco.");
}

function campo(c) {
  const a = { id: "c_" + c.k, name: c.k, autocomplete: "off", autocapitalize: "off" };
  let el;
  if (c.tipo === "textarea") el = h("textarea", a);
  else if (c.tipo === "sesso") el = h("select", a, h("option", { value: "" }, ""), h("option", { value: "F" }, "Femmina"), h("option", { value: "M" }, "Maschio"));
  else el = h("input", { ...a, type: c.tipo === "date" ? "date" : c.tipo === "tel" ? "tel" : c.tipo === "email" ? "email" : "text", inputmode: c.tipo === "tel" ? "tel" : null });
  return h("label", { for: a.id }, c.label + (c.obbl ? " *" : ""), el);
}

function modulo(req, dopo, n = 0, tot = 0) {
  if (tot > 1) passo.textContent = `Passo ${n} di ${tot}`;
  const msg = h("div", { class: "msg", role: "alert" });
  const btn = h("button", { class: "primary", type: "button" }, dopo ? "Invia i miei dati" : "Invia al medico");
  const campi = req.campi || [];
  btn.addEventListener("click", async () => {
    const dati = {};
    for (const c of campi) { const v = (document.getElementById("c_" + c.k).value || "").trim(); if (v) dati[c.k] = v; }
    const manca = campi.filter((c) => c.obbl && !dati[c.k]);
    if (manca.length) { msg.textContent = "Compila: " + manca.map((c) => c.label).join(", ") + "."; document.getElementById("c_" + manca[0].k).focus(); return; }
    if (!Object.keys(dati).length) { msg.textContent = "Scrivi almeno una voce."; return; }
    btn.disabled = true; msg.textContent = "Invio in corso…";
    try {
      await invia(req, { dati }, "dati");
      if (!dopo) return fine("Inviato al medico", "Il tuo medico ha ricevuto i dati. Puoi chiudere questa pagina.");
      mostra(h("div", { class: "ok", "aria-hidden": "true" }, "✓"), h("h1", {}, "Dati inviati ✓"), h("p", {}, "Ora i consensi da leggere e firmare."));
      setTimeout(dopo, 1400);
    }
    catch (e) { msg.textContent = e.message; btn.disabled = false; }
  });
  mostra(h("h1", {}, req.titolo || "Completa i tuoi dati"), h("p", {}, "Scrivi le voci qui sotto" + (campi.some((c) => c.obbl) ? " (quelle con * sono obbligatorie)" : "") + ". Quello che invii arriva soltanto al tuo medico."), ...campi.map(campo), msg, btn);
}

const grassetto = (t) => t.split(/(\*[^*]+\*)/).filter(Boolean).map((x) => (/^\*[^*]+\*$/.test(x) ? h("b", {}, x.slice(1, -1)) : x));
const oraLocale = () => { const d = new Date(), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };

// Consenso dello Studio: solo testo, caselle e campi, poi la firma. I dati anagrafici non si mostrano: finiscono nel PDF dal lato del medico.
function consenso(req, info, dopo, n = 1, tot = 1) {
  passo.textContent = tot > 1 ? `Passo ${n} di ${tot}` : "";
  const def = consensoDef(info.id);
  if (!def) return errore("Questo consenso non è disponibile. Chiedi al medico di rimandare il link.");
  const scelte = info.scelte || {};
  const gruppo = (k) => (def.gruppi || []).find((g) => g.includes(k));
  const msg = h("div", { class: "msg", role: "alert" });
  const righe = def.righe.map((riga) => h("p", { class: "consriga" }, partiRiga(riga, info.ctx || {}, scelte).flatMap((x) => {
    if (x.txt !== undefined) return grassetto(x.txt);
    if (x.c) {
      const inp = h("input", { type: "checkbox", "data-c": x.c, checked: !!x.on });
      inp.addEventListener("change", () => { scelte[x.c] = inp.checked; if (inp.checked) for (const o of gruppo(x.c) || []) if (o !== x.c) { scelte[o] = false; const el = m.querySelector(`input[data-c="${o}"]`); if (el) el.checked = false; } });
      return h("label", { class: "conscheck" }, inp, " " + x.label);
    }
    const f = h("input", { class: "consfield", type: "text", value: x.val || "", placeholder: x.label, "aria-label": x.label, autocomplete: "off" });
    if (x.val) scelte[x.t] = x.val;
    f.addEventListener("input", () => { scelte[x.t] = f.value; });
    return f;
  })));
  const avanti = h("button", { class: "primary", type: "button" }, "Continua: firma per consenso");
  avanti.addEventListener("click", () => { const e = mancano(def, scelte); if (e) { msg.textContent = e; return; } firma(req, info, def, scelte, dopo, n, tot); });
  mostra(h("h1", {}, def.titolo), h("div", { class: "testo2" }, righe), msg, avanti);
}

function firma(req, info, def, scelte, dopo, n, tot) {
  passo.textContent = (tot > 1 ? `Passo ${n} di ${tot} · ` : "") + "firma per consenso"; scrollTo(0, 0);
  const canvas = h("canvas", { "aria-label": "Riquadro per la firma per consenso" });
  const vuoto = h("div", { class: "vuoto" }, "Firma qui con il dito");
  const pad = h("div", { class: "pad" }, canvas, h("div", { class: "riga" }), vuoto);
  const msg = h("div", { class: "msg", role: "alert" });
  const bCanc = h("button", { type: "button" }, "Cancella e rifai");
  const bInvia = h("button", { class: "primary", type: "button" }, "Firma e invia");
  const bTorna = h("button", { type: "button" }, "Indietro");
  // In verticale: pagina normale. In orizzontale (telefono girato): il riquadro firma si apre a tutto schermo, con pochi tasti compatti.
  const sede = h("div", {}, pad, bCanc), riga2 = h("div", { class: "riga2" }, bTorna, bInvia), sedeMsg = h("div", {}, msg, riga2);
  const full = h("div", { class: "pfull" }), barra = h("div", { class: "pbarra" });
  mostra(h("h1", {}, "Firma per consenso"), h("p", {}, "Disegna la tua firma con il dito dentro il riquadro."), sede,
    h("p", { class: "nota" }, "Premendo il tasto qui sotto, la tua firma per consenso viene inviata al tuo medico."), sedeMsg);
  const orizzontale = matchMedia("(orientation: landscape) and (max-height: 520px)");
  const sistema = () => { // i tratti sono salvati in coordinate relative al riquadro: cambiando dimensione si mantengono
    if (orizzontale.matches) {
      barra.replaceChildren(bTorna, bCanc, msg, bInvia); full.replaceChildren(pad, barra); if (!full.isConnected) document.body.append(full);
    } else {
      full.remove(); sede.replaceChildren(pad, bCanc); riga2.replaceChildren(bTorna, bInvia); sedeMsg.replaceChildren(msg, riga2);
    }
  };
  const esci = () => { removeEventListener("resize", riadatta); full.remove(); };

  let strokes = [], cur = null;
  const g = canvas.getContext("2d");
  function fit() { const r = pad.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); canvas.width = Math.round(r.width * d); canvas.height = Math.round(r.height * d); g.setTransform(d, 0, 0, d, 0, 0); disegna(); }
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
  const riadatta = () => { sistema(); fit(); };
  addEventListener("resize", riadatta); sistema(); requestAnimationFrame(fit);
  const lunghezza = () => { const W = pad.clientWidth, H = pad.clientHeight; return strokes.reduce((a, s) => a + s.reduce((b, p, i) => (i ? b + Math.hypot((p.x - s[i - 1].x) * W, (p.y - s[i - 1].y) * H) : b), 0), 0); };

  bCanc.addEventListener("click", () => { strokes = []; disegna(); msg.textContent = ""; });
  bTorna.addEventListener("click", () => { esci(); consenso(req, { ...info, scelte }, dopo, n, tot); });
  bInvia.addEventListener("click", async () => {
    if (lunghezza() < 40) { msg.textContent = "Disegna la tua firma nel riquadro."; return; }
    bInvia.disabled = bCanc.disabled = bTorna.disabled = true; msg.textContent = "Invio in corso…";
    try {
      await invia(req, { firma: canvas.toDataURL("image/png"), quando: oraLocale() }, info.id); // dal paziente arrivano solo la firma e l'ora
      esci();
      dopo();
    } catch (e) { msg.textContent = e.message; bInvia.disabled = bCanc.disabled = bTorna.disabled = false; }
  });
}

// Link a più passi: prima i dati (che partono subito con "Invia i miei dati"), poi ogni consenso (parte da solo alla firma).
function avvia(req, info) {
  const fatti = new Set(req.fatti || []);
  const passi = [];
  if ((req.campi || []).length && !fatti.has("dati")) passi.push({ t: "dati" });
  for (const cid of req.consensi || []) if (!fatti.has(cid)) passi.push({ t: "consenso", id: cid });
  const tot = passi.length;
  const vai = (i) => {
    if (i >= tot) return fine(tot ? "Tutto inviato" : "Già inviato", tot ? "Il tuo medico ha ricevuto quanto richiesto. Puoi chiudere questa pagina." : "Hai già inviato tutto quello che serviva. Puoi chiudere questa pagina.");
    const x = passi[i], dopo = () => vai(i + 1);
    scrollTo(0, 0);
    if (x.t === "dati") return modulo(req, i + 1 < tot ? dopo : null, i + 1, tot);
    consenso(req, { ...info, id: x.id }, dopo, i + 1, tot);
  };
  vai(0);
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
    if (req.kind === "richiesta") {
      let info = {};
      if ((req.consensi || []).length) {
        if (!req.enc || !chiave) return errore("Il link è incompleto: copialo per intero oppure chiedi di rimandarlo.");
        try { info = JSON.parse(await decifraConChiave(chiave, req.enc)); } catch { return errore("Il link è incompleto o rovinato. Chiedi al medico di rimandarlo."); }
        document.getElementById("studio").textContent = info.studio || req.studio || "Studio medico";
      }
      return avvia(req, info);
    }
    modulo(req); // link semplice di sola raccolta dati (versione precedente)
  } catch { errore("Non riesco a collegarmi. Controlla la connessione e riprova."); }
})();
