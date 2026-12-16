// Richieste al paziente: "Richiedi dati" (anagrafica, dati sanitari, consensi da firmare), invio del link, controllo delle risposte.
// Il paziente apre un link, compila un modulo VUOTO o firma un consenso; la risposta arriva cifrata e solo qui viene aperta.
// Solo pazienti dello Studio (mai BMC). Dati: "richieste" in .paziente.json; testi dei consensi: _Gestionale/consensi.json.
import { RICHIESTE_API, RICHIESTE_PAGINA, CAMPI_RICHIESTA } from "./richieste-cfg.js";
import { generaChiavi, decifraTesto, idCasuale, nuovaChiaveLink, cifraConChiave } from "./rcrypto.js";

export function creaRichieste(c) {
  const { h, modal, toast, busy, S, join, CONFIG, loadMeta, saveMeta, itDate, todayISO, buildPdf, sanitizeName, sanitariValore, dopoSalvataggio, ricarica, CONSENSI, consensoDef, contesto, datiConsenso, scriviConsenso } = c;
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

  // ---------- controllo automatico ----------
  // Le richieste aperte si ricordano per paziente; l'app le controlla da sola ogni minuto (e al ritorno sulla finestra),
  // così appena il paziente firma, il PDF si crea e si salva nella sua cartella senza aprire la scheda.
  const REG = "gp_richieste_attive";
  const leggiReg = () => { try { return JSON.parse(localStorage.getItem(REG) || "[]"); } catch { return []; } };
  const scriviReg = (l) => { try { localStorage.setItem(REG, JSON.stringify([...new Set(l)])); } catch { /* ignora */ } };
  const registra = (path) => scriviReg([...leggiReg(), path]);
  const deregistra = (path) => scriviReg(leggiReg().filter((x) => x !== path));
  let sorvegliando = false;
  const recente = (v) => Date.now() - Date.parse(v.creata) < 7 * 86400000; // oltre 7 giorni non si controlla più da sola (il tasto "Controlla le risposte" resta)
  const aperta = (v) => v.kind === "richiesta" && Array.isArray(v.fatto) && recente(v);
  const pausa = new Map(); // path -> ora del prossimo tentativo, dopo un errore
  async function controllaTutte() {
    // prima le impostazioni: senza profilo il PDF uscirebbe senza nome, firma e timbro del medico, e la risposta andrebbe persa
    if (sorvegliando || !S.drive || !S.sc || !S.stDone || S.stErr) return;
    sorvegliando = true;
    try {
      for (const path of leggiReg()) {
        const p = (S.sc.patients || []).find((x) => x.path === path);
        if (!p || p.group === "BMC") continue; // mai BMC
        if ((pausa.get(path) || 0) > Date.now()) continue;
        try {
          const meta = await loadMeta(p);
          if (!(meta.richieste || []).some(aperta)) { deregistra(path); continue; }
          const n = await elabora(p, meta);
          if ((meta.richieste || []).some((v) => errori.has(v.id))) pausa.set(path, Date.now() + 10 * 60000); // errore ripetuto: riprova tra 10 minuti, non ogni minuto
          if (n) toast("Consenso firmato: PDF salvato nella cartella di " + p.name);
        } catch { /* ritenta al prossimo giro */ }
      }
    } finally { sorvegliando = false; }
  }
  function avviaControllo() {
    if (avviaControllo.fatto) return; avviaControllo.fatto = true;
    setTimeout(controllaTutte, 4000);
    setInterval(() => { if (document.visibilityState === "visible") controllaTutte(); }, 60000);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") controllaTutte(); });
  }

  // ---------- "Richiedi dati" ----------
// I consensi sono i 4 fissi dello Studio (consensi.js): cure, privacy, telemedicina, HIV.
  const valoreAttuale = (meta, g, k) => String(g === "anagrafica" ? (meta.anagrafica[k] || "") : sanitariValore(meta.sanitari || {}, k)).trim();
  const breve = (s) => (s.length > 40 ? s.slice(0, 40) + "…" : s).replace(/\s+/g, " ");

  async function richiedi(p) {
    const meta = await loadMeta(p);
    const scelte = new Map();    // "gruppo:k" -> casella
    const sceltiConsensi = new Map();
    const conta = h("span", { class: "rqcount" });
    const aggiorna = () => { const n = [...scelte.values(), ...sceltiConsensi.values()].filter((c) => c.checked).length; conta.textContent = n ? n + (n === 1 ? " voce scelta" : " voci scelte") : "Nessuna voce scelta"; };
    const chip = (cb, testo, stato, ok, titolo) => h("label", { class: "rchip" + (ok ? " ok" : ""), for: cb.id, title: titolo || "" }, cb, h("span", { class: "rctx" }, testo), stato ? h("small", {}, stato) : null);
    const voci = (g) => CAMPI_RICHIESTA.filter((x) => x.gruppo === g);
    const chipsDi = (g) => voci(g).map((x) => {
      const v = valoreAttuale(meta, g, x.k);
      const cb = h("input", { type: "checkbox", id: `rc_${g}_${x.k}`, checked: !v, onchange: aggiorna });
      scelte.set(g + ":" + x.k, cb);
      return chip(cb, x.label, v ? "già compilato" : "da compilare", !!v, v ? breve(v) : "");
    });
    const imposta = (g, f) => { voci(g).forEach((x) => { scelte.get(g + ":" + x.k).checked = f(valoreAttuale(meta, g, x.k)); }); aggiorna(); };
    const seg = (g) => h("div", { class: "rqseg" },
      h("button", { class: "btn small", type: "button", onclick: () => imposta(g, (v) => !v) }, "Solo le vuote"),
      h("button", { class: "btn small", type: "button", onclick: () => imposta(g, () => true) }, "Tutte"),
      h("button", { class: "btn small", type: "button", onclick: () => imposta(g, () => false) }, "Nessuna"));
    const blocco = (g, tit) => h("section", { class: "rqgruppo" }, h("div", { class: "rqhead" }, h("h4", {}, tit), seg(g)), h("div", { class: "rqchips" }, ...chipsDi(g)));
    const boxCons = h("section", { class: "rqgruppo" }, h("div", { class: "rqhead" }, h("h4", {}, "Consensi da firmare")),
      h("div", { class: "rqchips" }, ...CONSENSI.map((x) => {
        const r = (meta.consensi || []).find((y) => y.id === x.id), firmato = r && r.stato === "firmato";
        const cb = h("input", { type: "checkbox", id: "rcc_" + x.id, checked: false, onchange: aggiorna }); sceltiConsensi.set(x.id, cb);
        return chip(cb, x.nomeBreve, firmato ? "firmato il " + itDate((r.firmatoIl || "").slice(0, 10)) : "da firmare", !!firmato, x.titolo.split(" · ")[0]);
      })));
    aggiorna();
    const close = modal("Richiedi dati al paziente",
      h("div", { class: "rcbox" }, h("div", { class: "rqtop" }, conta), blocco("anagrafica", "Dati anagrafici"), blocco("sanitari", "Dati sanitari"), boxCons),
      [h("button", { class: "btn", onclick: () => close() }, "Annulla"),
       h("button", { class: "btn primary", onclick: async () => {
         const campi = CAMPI_RICHIESTA.filter((x) => scelte.get(x.gruppo + ":" + x.k).checked).map((x) => ({ k: x.k, label: x.label, tipo: x.tipo || "text", g: x.gruppo }));
         const cons = CONSENSI.filter((x) => sceltiConsensi.get(x.id) && sceltiConsensi.get(x.id).checked);
         if (!campi.length && !cons.length) return toast("Spunta almeno una voce o un consenso.", true);
         if (cons.length) { // con i consensi: obbligatori nome, cognome, data e luogo di nascita. Se mancano, si chiedono (insieme agli altri anagrafici mancanti, facoltativi); se ci sono già, il passo dati si salta
           const OBBL = ["cognome", "nome", "nascita", "luogoNascita"], vuote = CAMPI_RICHIESTA.filter((c) => c.gruppo === "anagrafica" && !valoreAttuale(meta, "anagrafica", c.k));
           if (vuote.some((c) => OBBL.includes(c.k))) {
             for (const x of vuote) {
               const g = campi.find((c) => c.k === x.k), ob = OBBL.includes(x.k);
               if (g) { if (ob) g.obbl = true; } else campi.push({ k: x.k, label: x.label, tipo: x.tipo || "text", g: x.gruppo, obbl: ob });
             }
           }
         }
         close(); await crea(p, meta, campi, cons);
       } }, "Crea il link")]);
    const mm = [...document.querySelectorAll(".overlay .modal")].pop(); if (mm) mm.classList.add("wide", "rq"); aggiorna();
  }

  // Un solo link per richiesta, a più passi: 1) dati (partono subito) 2) ogni consenso (parte alla firma).
  // Voce in .paziente.json: { id, kind:"richiesta", creata, priv, chiave, campi:[{k,label,g}], consensi:[{id,nome}], fatto:[passi già ricevuti], daControllare?:{quando,dati:{k:valore}} }
  async function crea(p, meta, campi, cons) {
    const done = busy("Preparo il link…");
    let voce = null;
    try {
      const studio = (S.st.profile.nome ? "Studio " + S.st.profile.nome : "Studio medico");
      const id = idCasuale(), { pub, priv } = await generaChiavi();
      const req = { v: 1, kind: "richiesta", studio, campi: campi.map(({ k, label, tipo, obbl }) => ({ k, label, tipo, obbl: !!obbl })), consensi: cons.map((x) => x.id), pub };
      let chiave = "";
      if (cons.length) { // i dati del paziente per l'intestazione dei consensi viaggiano cifrati con un codice che sta solo nel link: la cassetta non li legge
        chiave = nuovaChiaveLink();
        req.enc = await cifraConChiave(chiave, JSON.stringify({ studio, ctx: (({ titolare, titolareMail }) => ({ titolare, titolareMail }))(contesto({}, S.st.profile)) }));
      }
      const r = await cassetta("PUT", "/q/" + id, JSON.stringify(req));
      if (r.status !== 201) throw new Error("cassetta " + r.status);
      const nuova = { id, kind: "richiesta", creata: new Date().toISOString(), priv, chiave, campi: campi.map(({ k, label, g }) => ({ k, label, g })), consensi: cons.map((x) => ({ id: x.id, nome: x.nomeBreve })), fatto: [] };
      meta.richieste = [...(meta.richieste || []), nuova];
      await saveMeta(p, meta);
      voce = nuova; // il link si mostra solo se la chiave privata è stata salvata: senza, le risposte non si potrebbero aprire
      registra(p.path);
    } catch (e) { toast("Errore: " + e.message, true); }
    done();
    if (voce) invio(p, meta, voce);
    ricarica();
  }

  function numeroWhatsApp(t) {
    let d = String(t || "").replace(/[^\d+]/g, "");
    if (d.startsWith("+")) return d.slice(1);
    if (d.startsWith("00")) return d.slice(2);
    d = d.replace(/\D/g, "");
    return /^3\d{8,9}$/.test(d) ? "39" + d : d;
  }
  const urlRichiesta = (v) => RICHIESTE_PAGINA + "#" + v.id + (v.chiave ? "." + v.chiave : "");
  function invio(p, meta, voce) {
    const nome = S.st.profile.nome || "il suo medico";
    const cosa = [voce.campi.length ? "compilare i suoi dati" : "", voce.consensi.length ? "leggere e firmare " + (voce.consensi.length > 1 ? "i consensi" : "il consenso") + " (" + voce.consensi.map((x) => x.nome).join(", ") + ")" : ""].filter(Boolean).join(" e ");
    const ta = h("textarea", { rows: 8, value: ["Buongiorno, sono " + nome + ".", `Le chiedo di ${cosa} da questo link (ci vogliono pochi minuti):`, urlRichiesta(voce), "Il link vale 48 ore e si può usare una sola volta. Grazie."].join("\n") });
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
  const errori = new Set(); // id delle richieste che non si riescono a leggere
  const completa = (v) => (!v.campi.length || v.fatto.includes("dati")) && v.consensi.every((c) => v.fatto.includes(c.id)) && !v.daControllare;
  function cardRichieste(p) {
    const box = h("div", { class: "card", style: "display:none" });
    let metaCorrente, controllando = false;
    const disegna = (meta) => {
      const lista = (meta.richieste || []).filter((v) => v.kind === "richiesta" && Array.isArray(v.fatto) && !completa(v)); // solo quelle ancora aperte: le vecchie a link singolo e quelle concluse non si mostrano
      box.style.display = lista.length ? "" : "none";
      box.replaceChildren(h("h4", {}, "Richieste al paziente"),
        h("ul", { class: "files" }, lista.map((v) => h("li", { class: "frow rcreq" },
          h("span", { class: "fname" }, "Richiesta del " + itDate(String(v.creata).slice(0, 10)),
            v.campi.length ? h("div", { class: "small " + (v.fatto.includes("dati") ? "okmsg" : "muted") }, v.fatto.includes("dati") ? "✓ Dati ricevuti e applicati" : "Dati: in attesa") : null,
            ...v.consensi.map((c) => h("div", { class: "small " + (v.fatto.includes(c.id) ? "okmsg" : "muted") }, v.fatto.includes(c.id) ? `✓ Consenso ${c.nome} firmato (PDF salvato)` : `Consenso ${c.nome}: in attesa`)),
            errori.has(v.id) ? h("div", { class: "small warnmsg" }, "Non riesco a leggere le risposte: riprova.") : null),
          h("span", { class: "btnrow" },
            v.daControllare ? h("button", { class: "btn small primary", onclick: () => esaminaSanitari(p, meta, v) }, "Dati sanitari da controllare") : null,
            !completa(v) ? h("button", { class: "btn small", onclick: () => ritira(p, meta, v) }, "Ritira") : null)))),
        h("button", { class: "btn small", disabled: controllando, onclick: () => ricontrolla() }, controllando ? "Controllo…" : "⟳ Controlla le risposte"));
    };
    async function ricontrolla() {
      if (!metaCorrente || controllando) return;
      controllando = true; disegna(metaCorrente);
      try { await elabora(p, metaCorrente); } finally { controllando = false; }
      disegna(metaCorrente);
    }
    loadMeta(p).then((meta) => { metaCorrente = meta; disegna(meta); if ((meta.richieste || []).length) { if (meta.richieste.some(aperta)) registra(p.path); ricontrolla(); } });
    return box;
  }

  async function ritira(p, meta, v) {
    if (!confirm("Ritiro questa richiesta? Il link smette di funzionare.")) return;
    try { await cassetta("DELETE", "/q/" + v.id); } catch { /* se la cassetta non risponde si toglie comunque dalla scheda */ }
    meta.richieste = (meta.richieste || []).filter((y) => y.id !== v.id);
    try { await saveMeta(p, meta); } catch (e) { return toast("Errore: " + e.message, true); }
    ricarica();
  }

  // Chiude la richiesta quando non resta nulla da fare: il link smette di funzionare e la cassetta si svuota.
  async function chiudiSeFinita(p, meta, v) {
    if (!completa(v)) return false;
    try { await cassetta("DELETE", "/q/" + v.id); } catch { /* scade da sola */ }
    meta.richieste = (meta.richieste || []).filter((y) => y.id !== v.id);
    return true;
  }

  // ---------- ricezione ----------
  // Ordine: 1) anagrafica applicata subito (sovrascrive, mai con valori vuoti) 2) dati sanitari messi da parte "da controllare" 3) PDF dei consensi firmati.
  const normalizza = (k, val) => (k === "cf" ? val.toUpperCase().replace(/\s/g, "") : val);
  const lockRichieste = new Map();
  function elabora(p, meta) {
    if (lockRichieste.has(p.path)) return lockRichieste.get(p.path);
    const pr = (async () => {
      let n = 0;
      for (const v of [...(meta.richieste || [])]) {
        if (v.kind !== "richiesta") continue;
        // Si legge direttamente ogni passo noto (l'elenco della cassetta può arrivare in ritardo di un minuto).
        const letti = new Map(); // passo -> contenuto decifrato (null = non ancora arrivato)
        try {
          const attesi = [...(v.campi.length && !v.fatto.includes("dati") ? ["dati"] : []), ...v.consensi.map((c) => c.id).filter((k) => !v.fatto.includes(k))];
          for (const k of attesi) letti.set(k, await leggiPasso(v, k));
          errori.delete(v.id);
        } catch { errori.add(v.id); continue; }
        const nuovi = [...letti].filter(([, pay]) => pay).map(([k]) => k);
        // dati: prima di tutto, così i consensi trovano l'anagrafica già aggiornata
        if (nuovi.includes("dati")) {
          try {
            const pay = letti.get("dati");
            if (pay) {
              const ammessi = new Map(v.campi.map((c) => [c.k, c.g]));
              const san = {}; let nAnag = 0;
              meta.anagrafica = { ...meta.anagrafica };
              for (const [k, val] of Object.entries(pay.dati || {})) {
                const g = ammessi.get(k), t = String(val == null ? "" : val).trim();
                if (!g || !t) continue; // voci non richieste o vuote: ignorate (un dato già presente non si cancella mai)
                if (g === "anagrafica") { meta.anagrafica[k] = normalizza(k, t); nAnag++; } else san[k] = t;
              }
              if (Object.keys(san).length) v.daControllare = { quando: pay.quando || new Date().toISOString(), dati: { ...(v.daControllare ? v.daControllare.dati : {}), ...san } };
              v.fatto.push("dati");
              await saveMeta(p, meta); // anagrafica e stato del passo: da qui in poi non si perde
              await cassetta("DELETE", "/r/" + v.id + "/dati");
              n++;
              if (nAnag) toast("Dati anagrafici aggiornati dal paziente");
            }
          } catch (e) { errori.add(v.id); toast("Errore nei dati ricevuti: " + e.message, true); continue; }
        }
        // consensi firmati: solo PDF, con i dati anagrafici attuali
        for (const c of v.consensi.filter((x) => nuovi.includes(x.id))) {
          const d = busy("Creo il PDF firmato…");
          try {
            const pay = letti.get(c.id);
            const def = consensoDef(c.id);
            if (!def) throw new Error("consenso sconosciuto: aggiorna l'app");
            if (pay) {
              const quando = (pay.quando || "").length >= 16 ? pay.quando.slice(0, 16) : new Date().toISOString().slice(0, 16);
              const items = await scriviConsenso(p, meta, def, {}, { dataUrl: pay.firma, quando }); // scrive solo il PDF firmato e il record "firmato" in meta.consensi
              v.fatto.push(c.id);
              await saveMeta(p, meta);
              await cassetta("DELETE", "/r/" + v.id + "/" + c.id);
              n++;
              toast(`Consenso ${def.nomeBreve} firmato: PDF salvato`);
              dopoSalvataggio(p, items);
            }
          } catch (e) { errori.add(v.id); toast("Errore nel consenso: " + e.message, true); }
          d();
        }
        if (await chiudiSeFinita(p, meta, v)) { try { await saveMeta(p, meta); } catch (e) { toast("Errore: " + e.message, true); } n++; }
      }
      if (n) ricarica();
      return n;
    })().finally(() => lockRichieste.delete(p.path));
    lockRichieste.set(p.path, pr);
    return pr;
  }
  async function leggiPasso(v, k) { // null se il passo era già stato svuotato
    const res = await cassetta("GET", "/r/" + v.id + "/" + k);
    if (res.status === 404) return null;
    if (res.status !== 200) throw new Error("risposta non disponibile (" + res.status + ")");
    const t = (await res.text()).trim();
    if (t === "-") return null;
    return JSON.parse(await decifraTesto(v.priv, t));
  }

  // ---------- dati sanitari ricevuti: da controllare, con i conflitti ----------
  function esaminaSanitari(p, meta, v) {
    const ricevuti = (v.daControllare && v.daControllare.dati) || {};
    const catalogo = v.campi.filter((c) => c.g === "sanitari" && ricevuti[c.k] != null);
    const voci = catalogo.map((c) => {
      const attuale = valoreAttuale(meta, c.g, c.k), nuovo = String(ricevuti[c.k]).trim();
      const stesso = attuale && attuale.replace(/\s+/g, " ").toLowerCase() === nuovo.replace(/\s+/g, " ").toLowerCase();
      return { c, attuale, nuovo, stesso, usa: !attuale && !stesso, valore: nuovo };
    });
    const righe = voci.map((x) => {
      if (x.stesso) return h("div", { class: "rcvoce" }, h("strong", {}, x.c.label), h("div", { class: "muted small" }, "Uguale a quello già presente: nulla da fare."));
      if (!x.attuale) {
        const cb = h("input", { type: "checkbox", id: "ap_" + x.c.k, checked: true, onchange: () => { x.usa = cb.checked; } });
        const ed = h("textarea", { rows: 3, value: x.valore, oninput: (e) => { x.valore = e.target.value; } });
        return h("div", { class: "rcvoce" }, h("label", { for: cb.id, class: "rcriga" }, cb, h("strong", {}, x.c.label), h("span", { class: "muted small" }, "campo vuoto: lo compilo")), ed);
      }
      const sc = h("input", { type: "radio", name: "cf_" + x.c.k, checked: true, onchange: () => { x.usa = false; } });
      const su = h("input", { type: "radio", name: "cf_" + x.c.k, onchange: () => { x.usa = true; } });
      const ed = h("textarea", { rows: 3, value: x.valore, oninput: (e) => { x.valore = e.target.value; } });
      return h("div", { class: "rcvoce conflitto" }, h("strong", {}, "⚠︎ " + x.c.label + ": conflitto"),
        h("div", { class: "small" }, "Ora nella scheda: ", h("span", { style: "white-space:pre-wrap" }, x.attuale)),
        h("label", { class: "rcriga" }, sc, "Tengo quello attuale"),
        h("label", { class: "rcriga" }, su, "Uso quello ricevuto (lo puoi correggere):"), ed);
    });
    const close = modal("Dati sanitari da controllare", h("div", { class: "rcbox" }, h("p", { class: "muted small" }, "Ricevuti il " + itDate(String((v.daControllare || {}).quando || "").slice(0, 10)) + ". I dati anagrafici sono già stati aggiornati. Questi sanitari non si scrivono finché non premi “Applica”."), ...righe),
      [h("button", { class: "btn", onclick: () => close() }, "Chiudi"),
       h("button", { class: "btn primary", onclick: async () => {
         const d = busy("Salvo…");
         try {
           meta.sanitari = { ...(meta.sanitari || {}) };
           for (const x of voci) { if (!x.usa || x.stesso) continue; const val = x.valore.trim(); if (val) meta.sanitari[x.c.k] = val; }
           delete v.daControllare;
           await chiudiSeFinita(p, meta, v);
           await saveMeta(p, meta);
           toast("Dati sanitari applicati");
         } catch (e) { toast("Errore: " + e.message, true); }
         d(); close(); ricarica();
       } }, "Applica")]);
  }

  avviaControllo();
  return { btnRichiedi: (p) => h("button", { class: "btn", onclick: () => richiedi(p) }, "📨 Richiedi dati"), cardRichieste };
}
