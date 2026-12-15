// Richieste al paziente: "Richiedi dati" (anagrafica, dati sanitari, consensi da firmare), invio del link, controllo delle risposte.
// Il paziente apre un link, compila un modulo VUOTO o firma un consenso; la risposta arriva cifrata e solo qui viene aperta.
// Solo pazienti dello Studio (mai BMC). Dati: "richieste" in .paziente.json; testi dei consensi: _Gestionale/consensi.json.
import { RICHIESTE_API, RICHIESTE_PAGINA, CAMPI_RICHIESTA } from "./richieste-cfg.js";
import { generaChiavi, decifraTesto, idCasuale } from "./rcrypto.js";

export function creaRichieste(c) {
  const { h, modal, toast, busy, S, join, CONFIG, loadMeta, saveMeta, itDate, todayISO, buildPdf, sanitizeName, sanitariValore, dopoSalvataggio, ricarica } = c;
  const GRUPPI = [["anagrafica", "Dati anagrafici"], ["sanitari", "Dati sanitari"]];

  // ---------- cassetta ----------
  let segretoCache = null;
  async function segreto() {
    if (segretoCache) return segretoCache;
    let s = null;
    try { s = localStorage.getItem("gp_richieste_segreto"); } catch { /* ignora */ }
    if (!s) { const j = await S.drive.readJson(join(CONFIG.rootPath, CONFIG.appFolder, "richieste", "segreto.json")); s = j && j.segreto; }
    if (!s) throw new Error("Manca il codice di accesso alla cassetta (file “_Gestionale/richieste/segreto.json”).");
    return (segretoCache = s);
  }
  async function cassetta(metodo, percorso, body) {
    const r = await fetch(RICHIESTE_API + percorso, { method: metodo, body, headers: { "X-Segreto": await segreto() } });
    return r;
  }

  // ---------- testi dei consensi (li scrive il medico) ----------
  const consensiPath = () => join(CONFIG.rootPath, CONFIG.appFolder, "consensi.json");
  const leggiConsensi = async () => { const j = await S.drive.readJson(consensiPath()); return (j && j.consensi) || []; };
  const salvaConsensi = (lista) => S.drive.writeJson(consensiPath(), { consensi: lista });

  async function gestisciConsensi(dopo) {
    let lista; try { lista = await leggiConsensi(); } catch (e) { return toast("Errore: " + e.message, true); }
    const corpo = h("div");
    const disegna = () => {
      corpo.replaceChildren(
        lista.length ? h("ul", { class: "files" }, lista.map((x) => h("li", { class: "frow" }, h("span", { class: "fname" }, x.titolo || "(senza titolo)"),
          h("span", { class: "btnrow" }, h("button", { class: "btn small", onclick: () => modifica(x) }, "Modifica"),
            h("button", { class: "btn small", onclick: async () => { if (!confirm("Tolgo “" + x.titolo + "” dall'elenco dei consensi?")) return; lista = lista.filter((y) => y !== x); try { await salvaConsensi(lista); } catch (e) { toast("Errore: " + e.message, true); } disegna(); } }, "Elimina"))))) : h("p", { class: "muted small" }, "Nessun consenso ancora."),
        h("button", { class: "btn small", onclick: () => modifica(null) }, "+ Nuovo consenso"));
    };
    const modifica = (x) => {
      const n = { id: x ? x.id : idCasuale(), titolo: x ? x.titolo : "", testo: x ? x.testo : "" };
      const t = h("input", { value: n.titolo, autocomplete: "off", oninput: (e) => { n.titolo = e.target.value; } });
      const a = h("textarea", { rows: 12, value: n.testo, oninput: (e) => { n.testo = e.target.value; } });
      const close = modal(x ? "Modifica consenso" : "Nuovo consenso", h("div", {}, h("label", {}, "Titolo", t), h("label", {}, "Testo (una riga vuota separa i paragrafi)", a)),
        [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
         h("button", { class: "btn primary", onclick: async () => {
           if (!n.titolo.trim() || !n.testo.trim()) return toast("Servono titolo e testo.", true);
           n.titolo = n.titolo.trim(); n.testo = n.testo.trim();
           const nuova = x ? lista.map((y) => (y === x ? n : y)) : [...lista, n];
           try { await salvaConsensi(nuova); lista = nuova; close(); disegna(); } catch (e) { toast("Errore: " + e.message, true); }
         } }, "Salva")]);
    };
    disegna();
    const close = modal("Testi dei consensi", corpo, [h("button", { class: "btn primary", onclick: () => { close(); dopo && dopo(); } }, "Chiudi")]);
  }

  // ---------- "Richiedi dati" ----------
  const valoreAttuale = (meta, g, k) => String(g === "anagrafica" ? (meta.anagrafica[k] || "") : sanitariValore(meta.sanitari || {}, k)).trim();
  const breve = (s) => (s.length > 40 ? s.slice(0, 40) + "…" : s).replace(/\s+/g, " ");

  async function richiedi(p) {
    const meta = await loadMeta(p);
    let consensi = []; let errCons = "";
    try { consensi = await leggiConsensi(); } catch (e) { errCons = e.message; }
    const scelte = new Map();    // "gruppo:k" -> casella
    const sceltiConsensi = new Map();
    const righe = (g) => CAMPI_RICHIESTA.filter((x) => x.gruppo === g).map((x) => {
      const v = valoreAttuale(meta, g, x.k);
      const cb = h("input", { type: "checkbox", id: `rc_${g}_${x.k}`, checked: !v });
      scelte.set(g + ":" + x.k, cb);
      return h("label", { class: "rcriga", for: cb.id }, cb, h("span", { class: "rctx" }, x.label), v ? h("span", { class: "muted small" }, "già compilato: " + breve(v)) : h("span", { class: "warnmsg small" }, "da compilare"));
    });
    const blocco = (g, tit) => h("div", { class: "rcgruppo" }, h("h4", {}, tit),
      h("div", { class: "btnrow" }, h("button", { class: "btn small", type: "button", onclick: () => CAMPI_RICHIESTA.filter((x) => x.gruppo === g).forEach((x) => { scelte.get(g + ":" + x.k).checked = !valoreAttuale(meta, g, x.k); }) }, "Solo le vuote"),
        h("button", { class: "btn small", type: "button", onclick: () => CAMPI_RICHIESTA.filter((x) => x.gruppo === g).forEach((x) => { scelte.get(g + ":" + x.k).checked = true; }) }, "Tutte"),
        h("button", { class: "btn small", type: "button", onclick: () => CAMPI_RICHIESTA.filter((x) => x.gruppo === g).forEach((x) => { scelte.get(g + ":" + x.k).checked = false; }) }, "Nessuna")),
      ...righe(g));
    const boxCons = h("div", { class: "rcgruppo" });
    const disegnaCons = () => {
      boxCons.replaceChildren(h("h4", {}, "Consensi da firmare"),
        ...(consensi.length ? consensi.map((x) => { const cb = h("input", { type: "checkbox", id: "rcc_" + x.id, checked: sceltiConsensi.has(x.id) ? sceltiConsensi.get(x.id).checked : false }); sceltiConsensi.set(x.id, cb); return h("label", { class: "rcriga", for: cb.id }, cb, h("span", { class: "rctx" }, x.titolo)); })
          : [h("p", { class: "muted small" }, errCons ? "Non riesco a leggere i consensi: " + errCons : "Nessun testo di consenso ancora.")]),
        h("button", { class: "btn small", type: "button", onclick: () => gestisciConsensi(async () => { try { consensi = await leggiConsensi(); } catch { /* resta l'elenco di prima */ } disegnaCons(); }) }, "Gestisci i testi dei consensi"));
    };
    disegnaCons();
    const close = modal("Richiedi dati al paziente",
      h("div", { class: "rcbox" }, h("p", { class: "muted small" }, "Il paziente riceve un modulo vuoto con solo le voci spuntate. Le voci già compilate non sono spuntate: spunta quelle che vuoi ricontrollare."),
        blocco("anagrafica", "Dati anagrafici"), blocco("sanitari", "Dati sanitari"), boxCons),
      [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
       h("button", { class: "btn primary", onclick: async () => {
         const campi = CAMPI_RICHIESTA.filter((x) => scelte.get(x.gruppo + ":" + x.k).checked).map((x) => ({ k: x.k, label: x.label, tipo: x.tipo || "text", g: x.gruppo }));
         const cons = consensi.filter((x) => sceltiConsensi.get(x.id) && sceltiConsensi.get(x.id).checked);
         if (!campi.length && !cons.length) return toast("Spunta almeno una voce o un consenso.", true);
         close(); await crea(p, meta, campi, cons);
       } }, "Crea il link")]);
  }

  async function crea(p, meta, campi, cons) {
    const done = busy("Preparo il link…");
    const nuovi = [];
    try {
      const studio = (S.st.profile.nome ? "Studio " + S.st.profile.nome : "Studio medico");
      const invia = async (req, info) => {
        const id = idCasuale(), { pub, priv } = await generaChiavi();
        const r = await cassetta("PUT", "/q/" + id, JSON.stringify({ v: 1, studio, ...req, pub }));
        if (r.status !== 201) throw new Error("cassetta " + r.status);
        const voce = { id, kind: req.kind, titolo: info.titolo, creata: new Date().toISOString(), priv, ...info.extra };
        meta.richieste = [...(meta.richieste || []), voce]; nuovi.push({ ...voce, url: RICHIESTE_PAGINA + "#" + id });
      };
      if (campi.length) await invia({ kind: "dati", titolo: "Completa i tuoi dati", campi: campi.map(({ k, label, tipo }) => ({ k, label, tipo })) }, { titolo: "Dati: " + campi.map((x) => x.label).join(", "), extra: { campi: campi.map(({ k, label, g }) => ({ k, label, g })) } });
      for (const x of cons) await invia({ kind: "consenso", titolo: x.titolo, testo: x.testo }, { titolo: "Consenso: " + x.titolo, extra: { testo: x.testo } });
    } catch (e) { toast("Errore: " + e.message, true); }
    try { if (nuovi.length) await saveMeta(p, meta); } catch (e) { toast("Link creati ma non registrati nella scheda: " + e.message, true); }
    done();
    if (nuovi.length) invio(p, meta, nuovi);
    ricarica();
  }

  function numeroWhatsApp(t) {
    let d = String(t || "").replace(/[^\d+]/g, "");
    if (d.startsWith("+")) return d.slice(1);
    if (d.startsWith("00")) return d.slice(2);
    d = d.replace(/\D/g, "");
    return /^3\d{8,9}$/.test(d) ? "39" + d : d;
  }
  function invio(p, meta, nuovi) {
    const dati = nuovi.filter((x) => x.kind === "dati"), cons = nuovi.filter((x) => x.kind === "consenso");
    const nome = S.st.profile.nome || "il suo medico";
    const righe = ["Buongiorno, sono " + nome + "."];
    if (dati.length) righe.push("Le chiedo di compilare i suoi dati da questo link (ci vuole un minuto):", dati[0].url);
    for (const x of cons) righe.push(`Le chiedo di leggere e firmare “${x.titolo.replace(/^Consenso: /, "")}” da questo link:`, x.url);
    righe.push("Il link vale per 14 giorni. Grazie.");
    const ta = h("textarea", { rows: 9, value: righe.join("\n") });
    const tel = numeroWhatsApp((meta.anagrafica || {}).telefono), mail = (meta.anagrafica || {}).email || "";
    const close = modal("Link pronto: invialo al paziente", h("div", {},
      h("p", { class: "muted small" }, "Il messaggio si può modificare. L'invio lo fai tu dall'app che si apre."), ta,
      !tel ? h("p", { class: "warnmsg small" }, "Manca il telefono del paziente: WhatsApp si aprirà senza destinatario.") : null),
      [h("button", { class: "btn", onclick: () => close() }, "Chiudi"),
       h("button", { class: "btn", onclick: async () => { try { await navigator.clipboard.writeText(ta.value); toast("Messaggio copiato"); } catch { ta.select(); toast("Copialo a mano dal riquadro", true); } } }, "Copia"),
       h("a", { class: "btn", target: "_blank", rel: "noopener", href: "", onclick: (e) => { e.currentTarget.href = `mailto:${encodeURIComponent(mail)}?subject=${encodeURIComponent("Richiesta del suo medico")}&body=${encodeURIComponent(ta.value)}`; } }, "✉️ Email"),
       h("a", { class: "btn primary", target: "_blank", rel: "noopener", href: "", onclick: (e) => { e.currentTarget.href = `https://wa.me/${tel}?text=${encodeURIComponent(ta.value)}`; } }, "WhatsApp")]);
  }

  // ---------- elenco delle richieste e risposte ----------
  function cardRichieste(p) {
    const box = h("div", { class: "card", style: "display:none" });
    const stato = new Map(); // id -> "attesa" | "arrivata" | "errore"
    const disegna = (meta) => {
      const lista = meta.richieste || [];
      box.style.display = lista.length ? "" : "none";
      box.replaceChildren(h("h4", {}, "Richieste al paziente"),
        h("ul", { class: "files" }, lista.map((x) => {
          const s = stato.get(x.id) || "…";
          return h("li", { class: "frow" }, h("span", { class: "fname" }, x.titolo, h("span", { class: "muted small" }, " · " + itDate(String(x.creata).slice(0, 10)))),
            h("span", { class: "btnrow" },
              s === "arrivata" ? h("span", { class: "okmsg small" }, "Risposta arrivata") : s === "attesa" ? h("span", { class: "muted small" }, "In attesa") : h("span", { class: "muted small" }, s === "errore" ? "Non riesco a controllare" : "Controllo…"),
              s === "arrivata" ? h("button", { class: "btn small primary", onclick: () => esamina(p, meta, x, ricontrolla) }, "Da controllare") : null,
              s !== "arrivata" ? h("button", { class: "btn small", onclick: () => ritira(p, meta, x, ricontrolla) }, "Ritira") : null));
        })),
        h("button", { class: "btn small", onclick: () => ricontrolla() }, "⟳ Controlla le risposte"));
    };
    let metaCorrente;
    async function ricontrolla() {
      if (!metaCorrente) return;
      const lista = metaCorrente.richieste || [];
      await Promise.all(lista.map(async (x) => {
        try { const r = await cassetta("GET", "/r/" + x.id); stato.set(x.id, r.status === 200 ? "arrivata" : r.status === 404 ? "attesa" : "errore"); }
        catch { stato.set(x.id, "errore"); }
      }));
      disegna(metaCorrente);
    }
    loadMeta(p).then((meta) => { metaCorrente = meta; disegna(meta); if ((meta.richieste || []).length) ricontrolla(); });
    return box;
  }

  async function ritira(p, meta, x, dopo) {
    if (!confirm("Ritiro questa richiesta? Il link smette di funzionare.")) return;
    try { await cassetta("DELETE", "/q/" + x.id); } catch { /* se la cassetta non risponde si toglie comunque dalla scheda */ }
    meta.richieste = (meta.richieste || []).filter((y) => y.id !== x.id);
    try { await saveMeta(p, meta); } catch (e) { return toast("Errore: " + e.message, true); }
    ricarica();
  }

  async function esamina(p, meta, x, dopo) {
    const done = busy("Apro la risposta…");
    let r, pay;
    try {
      const res = await cassetta("GET", "/r/" + x.id);
      if (res.status !== 200) throw new Error("risposta non disponibile (" + res.status + ")");
      pay = JSON.parse(await decifraTesto(x.priv, await res.text()));
    } catch (e) { done(); return toast("Errore: " + e.message, true); }
    done();
    if (pay.kind === "consenso") return esaminaConsenso(p, meta, x, pay);
    return esaminaDati(p, meta, x, pay);
  }

  const chiudiRichiesta = async (p, meta, x) => {
    try { await cassetta("DELETE", "/r/" + x.id); } catch { /* si cancellerà da sola dopo 30 giorni */ }
    meta.richieste = (meta.richieste || []).filter((y) => y.id !== x.id);
    await saveMeta(p, meta);
  };

  function esaminaDati(p, meta, x, pay) {
    const ricevuti = pay.dati || {};
    const catalogo = (x.campi && x.campi.length ? x.campi : CAMPI_RICHIESTA.map((c) => ({ k: c.k, label: c.label, g: c.gruppo }))).filter((c) => ricevuti[c.k] != null);
    const voci = catalogo.map((c) => {
      const attuale = valoreAttuale(meta, c.g, c.k), nuovo = String(ricevuti[c.k]).trim();
      const stesso = attuale && attuale.replace(/\s+/g, " ").toLowerCase() === nuovo.replace(/\s+/g, " ").toLowerCase();
      return { c, attuale, nuovo, stesso, usa: !attuale && !stesso, valore: nuovo };
    });
    const righe = voci.map((v) => {
      if (v.stesso) return h("div", { class: "rcvoce" }, h("strong", {}, v.c.label), h("div", { class: "muted small" }, "Uguale a quello già presente: nulla da fare."));
      if (!v.attuale) {
        const cb = h("input", { type: "checkbox", id: "ap_" + v.c.k, checked: true, onchange: () => { v.usa = cb.checked; } });
        const ed = h("textarea", { rows: v.c.g === "sanitari" ? 3 : 1, value: v.valore, oninput: (e) => { v.valore = e.target.value; } });
        return h("div", { class: "rcvoce" }, h("label", { for: cb.id, class: "rcriga" }, cb, h("strong", {}, v.c.label), h("span", { class: "muted small" }, "campo vuoto: lo compilo")), ed);
      }
      const sc = h("input", { type: "radio", name: "cf_" + v.c.k, checked: true, onchange: () => { v.usa = false; } });
      const su = h("input", { type: "radio", name: "cf_" + v.c.k, onchange: () => { v.usa = true; } });
      const ed = h("textarea", { rows: v.c.g === "sanitari" ? 3 : 1, value: v.valore, oninput: (e) => { v.valore = e.target.value; } });
      return h("div", { class: "rcvoce conflitto" }, h("strong", {}, "⚠︎ " + v.c.label + ": conflitto"),
        h("div", { class: "small" }, "Ora nella scheda: ", h("span", { style: "white-space:pre-wrap" }, v.attuale)),
        h("label", { class: "rcriga" }, sc, "Tengo quello attuale"),
        h("label", { class: "rcriga" }, su, "Uso quello ricevuto (lo puoi correggere):"), ed);
    });
    if (!voci.length) righe.push(h("p", { class: "muted" }, "Il paziente non ha scritto nulla."));
    const close = modal("Da controllare: " + x.titolo, h("div", { class: "rcbox" }, h("p", { class: "muted small" }, "Ricevuto il " + itDate((pay.quando || "").slice(0, 10)) + ". Nulla viene scritto finché non premi “Applica”."), ...righe),
      [h("button", { class: "btn", onclick: () => close() }, "Chiudi"),
       h("button", { class: "btn primary", onclick: async () => {
         const d = busy("Salvo…");
         try {
           meta.anagrafica = { ...meta.anagrafica }; meta.sanitari = { ...(meta.sanitari || {}) };
           for (const v of voci) {
             if (!v.usa || v.stesso) continue;
             const val = v.valore.trim(); if (!val) continue;
             if (v.c.g === "anagrafica") meta.anagrafica[v.c.k] = v.c.k === "cf" ? val.toUpperCase().replace(/\s/g, "") : val;
             else meta.sanitari[v.c.k] = val;
           }
           await saveMeta(p, meta); await chiudiRichiesta(p, meta, x);
           toast("Dati applicati");
         } catch (e) { toast("Errore: " + e.message, true); }
         d(); close(); ricarica();
       } }, "Applica")]);
  }

  function esaminaConsenso(p, meta, x, pay) {
    const quando = pay.quando || new Date().toISOString();
    const close = modal("Consenso firmato", h("div", {},
      h("p", {}, h("strong", {}, (pay.titolo || x.titolo.replace(/^Consenso: /, ""))), " · firmato da ", h("strong", {}, pay.nome || "?")),
      h("p", { class: "muted small" }, "Il " + itDate(quando.slice(0, 10)) + " alle " + new Date(quando).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })),
      pay.firma ? h("img", { class: "sigprev", src: pay.firma, alt: "firma del paziente" }) : null,
      h("p", { class: "muted small" }, "Se il nome non corrisponde al paziente, non salvarlo.")),
      [h("button", { class: "btn", onclick: () => close() }, "Chiudi"),
       h("button", { class: "btn primary", onclick: async () => {
         const d = busy("Creo il PDF…");
         try {
           const giorno = todayISO();
           const titolo = pay.titolo || x.titolo.replace(/^Consenso: /, "");
           const consensi = await leggiConsensi();
           const testo = (consensi.find((t) => t.titolo === titolo) || {}).testo || x.testo || "";
           const doc = { tipo: "Consenso", titolo, data: giorno, paziente: p.name, extraLines: [], testo: testo || "(testo non disponibile)", consenso: true, firmaPaz: pay.firma, firmatoIl: new Date(quando).toISOString().slice(0, 10) + "T" + new Date(quando).toTimeString().slice(0, 5) };
           doc.testo += `\n\nFirmato da: ${pay.nome || ""}${pay.testoSha256 ? `\n(Impronta del testo letto: ${pay.testoSha256.slice(0, 16)}…)` : ""}`;
           const pdf = await buildPdf(S.st.profile, doc, S.st.layout);
           const nome = `${giorno.replace(/-/g, "_")}_Consenso_${sanitizeName(titolo).slice(0, 40)}_${sanitizeName(p.name)}.pdf`;
           const up = await S.drive.upload(p.path, nome, pdf, "rename");
           await chiudiRichiesta(p, meta, x);
           toast("Consenso salvato nella cartella del paziente");
           d(); close(); dopoSalvataggio(p, [up]); return;
         } catch (e) { toast("Errore: " + e.message, true); }
         d();
       } }, "Salva nel fascicolo")]);
  }

  return { btnRichiedi: (p) => h("button", { class: "btn", onclick: () => richiedi(p) }, "📨 Richiedi dati"), cardRichieste };
}
