// Riquadro per firmare a tutto schermo (dito, penna o mouse). Restituisce un PNG trasparente ritagliato sul tratto,
// con le proporzioni originali: così nel documento entra in un riquadro fisso senza deformarsi.

const INK = "#111111";
const MAX_W = 900, MAX_H = 300; // pixel massimi della firma salvata
const MIN_LEN = 40;             // lunghezza minima del tratto (px) per accettare la firma

// Ritaglia il tratto: strokes = liste di punti {x,y} in px; w = spessore del tratto in px.
export function renderSignature(strokes, w = 2.8) {
  const pts = strokes.flat();
  if (!pts.length) return null;
  const pad = w * 2;
  const x0 = Math.min(...pts.map((p) => p.x)) - pad, x1 = Math.max(...pts.map((p) => p.x)) + pad;
  const y0 = Math.min(...pts.map((p) => p.y)) - pad, y1 = Math.max(...pts.map((p) => p.y)) + pad;
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const k = Math.min(3, MAX_W / bw, MAX_H / bh); // mai oltre i limiti, e senza ingrandire troppo una firma piccola
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bw * k)); c.height = Math.max(1, Math.round(bh * k));
  paint(c.getContext("2d"), strokes, (p) => ({ x: (p.x - x0) * k, y: (p.y - y0) * k }), Math.max(2, w * k));
  return { dataUrl: c.toDataURL("image/png"), w: c.width, h: c.height };
}

function paint(g, strokes, map, lw) {
  g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = INK; g.fillStyle = INK; g.lineWidth = lw;
  for (const s of strokes) {
    const q = s.map(map);
    if (q.length === 1) { g.beginPath(); g.arc(q[0].x, q[0].y, lw / 2, 0, 7); g.fill(); continue; }
    g.beginPath(); g.moveTo(q[0].x, q[0].y);
    for (let i = 1; i < q.length - 1; i++) g.quadraticCurveTo(q[i].x, q[i].y, (q[i].x + q[i + 1].x) / 2, (q[i].y + q[i + 1].y) / 2);
    g.lineTo(q[q.length - 1].x, q[q.length - 1].y); g.stroke();
  }
}

const length = (strokes) => strokes.reduce((a, s) => a + s.reduce((b, p, i) => (i ? b + Math.hypot(p.x - s[i - 1].x, p.y - s[i - 1].y) : b), 0), 0);

// Apre il riquadro. Risolve con { dataUrl, w, h } alla conferma, oppure null se annullato.
export function apriFirma({ titolo = "Firma", conferma = "Conferma" } = {}) {
  return new Promise((resolve) => {
    const strokes = [];           // coordinate normalizzate 0..1 (così sopravvivono a una rotazione dello schermo)
    let cur = null;
    const canvas = document.createElement("canvas");
    canvas.className = "signcanvas";
    const msg = document.createElement("div"); msg.className = "signmsg";
    const mk = (cls, txt, fn) => { const b = document.createElement("button"); b.className = "btn " + cls; b.textContent = txt; b.onclick = fn; return b; };
    const over = document.createElement("div"); over.className = "signfull";
    const head = document.createElement("div"); head.className = "signhead"; head.textContent = titolo;
    const hint = document.createElement("div"); hint.className = "signhint"; hint.textContent = "Firmi con il dito sopra la riga";
    const area = document.createElement("div"); area.className = "signarea";
    const line = document.createElement("div"); line.className = "signline";
    area.append(canvas, line);
    const bar = document.createElement("div"); bar.className = "btnrow signbar";
    const fine = (v) => { window.removeEventListener("resize", fit); over.remove(); document.body.classList.remove("noscroll"); resolve(v); };
    bar.append(
      mk("", "Annulla", () => fine(null)),
      mk("", "Cancella", () => { strokes.length = 0; redraw(); msg.textContent = ""; }),
      mk("primary", conferma, () => {
        const px = strokes.map((s) => s.map((p) => ({ x: p.x * canvas.clientWidth, y: p.y * canvas.clientHeight })));
        if (length(px) < MIN_LEN) { msg.textContent = "Firma troppo breve: riprova."; return; }
        fine(renderSignature(px));
      }));
    over.append(head, hint, area, msg, bar);
    document.body.append(over); document.body.classList.add("noscroll");

    function fit() {
      const r = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * r); canvas.height = Math.round(canvas.clientHeight * r);
      redraw();
    }
    function redraw() {
      const r = window.devicePixelRatio || 1, g = canvas.getContext("2d");
      g.clearRect(0, 0, canvas.width, canvas.height);
      paint(g, strokes.map((s) => s), (p) => ({ x: p.x * canvas.width, y: p.y * canvas.height }), 2.8 * r);
    }
    const pos = (e) => { const b = canvas.getBoundingClientRect(); return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }; };
    canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); try { canvas.setPointerCapture(e.pointerId); } catch (_) {} cur = [pos(e)]; strokes.push(cur); msg.textContent = ""; redraw(); });
    canvas.addEventListener("pointermove", (e) => { if (!cur) return; e.preventDefault(); const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : []; // alcuni browser li danno vuoti: allora vale l'evento stesso
      for (const ev of (evs.length ? evs : [e])) cur.push(pos(ev)); redraw(); });
    const up = () => { cur = null; };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    window.addEventListener("resize", fit);
    fit();
  });
}

// Qualunque immagine letta da OneDrive si ricodifica come PNG: così si è certi che sia un'immagine valida e di dimensioni sensate.
export async function normalizzaFirma(blob) {
  const bmp = await createImageBitmap(blob);
  if (bmp.width > 4000 || bmp.height > 4000) throw new Error("immagine troppo grande");
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d").drawImage(bmp, 0, 0);
  return { dataUrl: c.toDataURL("image/png"), w: c.width, h: c.height };
}

// ---- cifratura per il ponte: AES-GCM, chiave a 128 bit che sta SOLO nel QR (dopo il "#", che il browser non invia a nessun server) ----
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g).map((x) => parseInt(x, 16)));
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const nuovaChiave = () => hex(crypto.getRandomValues(new Uint8Array(16)));
export const nuovoToken = () => hex(crypto.getRandomValues(new Uint8Array(12)));
const chiave = (keyHex) => crypto.subtle.importKey("raw", unhex(keyHex), "AES-GCM", false, ["encrypt", "decrypt"]);

// blob PNG -> testo "iv.dati" (base64) da mandare al ponte
export async function cifraFirma(keyHex, blob) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chiave(keyHex), await blob.arrayBuffer()));
  return b64(iv) + "." + b64(ct);
}
export async function decifraFirma(keyHex, testo) {
  const [iv, ct] = testo.trim().split(".");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await chiave(keyHex), unb64(ct));
  return new Blob([pt], { type: "image/png" });
}
