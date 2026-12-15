// Consensi dello Studio: cure, privacy, telemedicina, test HIV. Testi dai moduli di ".Moduli consensi" (01, 02, 03, 04).
// I dati del paziente (anagrafica) non si riscrivono nel testo: entrano nell'intestazione del documento.
// Nel testo: {c:chiave|etichetta} = casella da spuntare · {t:chiave|etichetta|@campo} = campo da compilare (@campo = dato già noto: anagrafica o profilo del medico).

const BL = "..................................."; // spazio da compilare a penna

export const CONSENSI = [
  {
    id: "cure", nomeBreve: "Cure", titolo: "Consenso informato alle cure", gruppi: [], richiede: [],
    righe: [
      "*Il medico mi ha informato/a*",
      "• sulla mia situazione di salute, sulle cure e sugli accertamenti che propone, sui benefici attesi, sui rischi principali e sulle alternative, compreso non fare nulla;",
      "• sulle conseguenze di un eventuale rifiuto delle cure;",
      "• con parole chiare, e ho potuto fare tutte le domande che volevo.",
      "",
      "*Ho capito che*",
      "• posso rifiutare una cura o ritirare questo consenso in qualsiasi momento, senza perdere il diritto di essere seguito/a dal medico;",
      "• questo consenso vale per le cure ordinarie dello studio (visite, prescrizioni, controlli, referti); per prestazioni particolari (procedure invasive, sedazione, test specifici) il medico mi chiederà un consenso a parte;",
      "• se durante una prestazione emerge un imprevisto urgente, il medico farà quanto necessario per la mia salute (L. 219/2017).",
      "",
      "Il medico: ho informato di persona, con parole chiare, e ho risposto alle domande.",
      "",
      "*Con la mia firma confermo di aver letto e capito questo testo e do il consenso alle cure proposte dal medico.*",
    ],
  },
  {
    id: "privacy", nomeBreve: "Privacy", titolo: "Informativa sul trattamento dei dati personali (art. 13 GDPR)", gruppi: [], richiede: [],
    righe: [
      "*Chi tratta i miei dati*",
      "Titolare del trattamento: {@titolare}.",
      "",
      "*Quali dati e perché*",
      "• Dati anagrafici, di contatto, fiscali e sulla salute (storia clinica, esami, diagnosi, terapie, referti, eventuali immagini).",
      "• Per curarmi (visita, diagnosi, terapia, ricette, referti, promemoria) non serve un consenso a parte: il medico è tenuto al segreto professionale (art. 9 par. 2 lett. h GDPR). Senza questi dati non può curarmi.",
      "• Per obblighi di legge: fatturazione e contabilità.",
      "• Per ogni altro uso (immagini, comunicazioni informative, informazioni a terzi) serve un mio consenso scritto a parte, che posso revocare senza conseguenze sulla cura.",
      "",
      "*Chi ha i miei dati*",
      "• Li ha il medico titolare, nella documentazione dello studio (carta e archivio digitale protetto).",
      "• Altri possono riceverli solo se necessario alla cura o alla gestione dello studio: laboratori e colleghi coinvolti nella mia cura, fornitori del gestionale, della posta e della contabilità (nominati responsabili del trattamento), autorità quando la legge lo impone, persone da me indicate.",
      "• Nessuna diffusione. Nessun trasferimento fuori dall'Unione europea senza garanzie adeguate.",
      "",
      "*Per quanto tempo*",
      "• La documentazione clinica e i consensi si conservano per 10 anni dall'ultimo contatto (per i minori, 10 anni dalla maggiore età); i dati fiscali per 10 anni.",
      "",
      "*I miei diritti*",
      "• Accesso e copia dei miei dati, rettifica, limitazione, opposizione, portabilità, revoca dei consensi.",
      "• Cancellazione: posso chiederla; la documentazione clinica però il medico deve conservarla per il tempo previsto dalla legge, poi viene cancellata.",
      "• Reclamo al Garante per la protezione dei dati personali (garanteprivacy.it).",
      "• Per esercitarli scrivo a {@titolareMail}.",
      "",
      "*Con la mia firma confermo di aver ricevuto e letto questa informativa.*",
    ],
  },
  {
    id: "tele", nomeBreve: "Telemedicina", titolo: "Visita in telemedicina · informativa e consenso", gruppi: [], richiede: [],
    righe: [
      "*Che cos'è*",
      "La televisita è una visita a distanza, in videochiamata o per messaggio, con gli strumenti che il medico e io scegliamo: WhatsApp o altre piattaforme simili (per esempio Zoom, Teams, Google Meet).",
      "",
      "*Ho capito i limiti*",
      "• il medico non può visitarmi con le mani né con strumenti: se serve una visita in presenza o un esame, lo fisseremo;",
      "• la televisita non sostituisce la prima visita in presenza quando il medico la ritiene necessaria;",
      "• la qualità dipende dalla connessione e dalla camera: se il collegamento non è adeguato la visita si interrompe e si riprogramma, senza costi;",
      "• non serve per le emergenze: se sto male all'improvviso chiamo il 112; se cade la linea il medico mi richiama al mio numero di telefono;",
      "• WhatsApp e le altre piattaforme non garantiscono la riservatezza di una consegna di persona: accetto questo rischio;",
      "• la televisita non viene registrata; foto, video ed esami che invio entrano nella mia documentazione clinica;",
      "• per i miei dati vale l'informativa sulla privacy;",
      "• riceverò il referto firmato sul canale che concorderemo, con la nota che la visita è avvenuta a distanza;",
      "• posso interrompere la televisita e ritirare questo consenso in qualsiasi momento.",
      "",
      "Il medico: ho valutato che la televisita è adeguata alla condizione del paziente.",
      "",
      "*Con la mia firma confermo di aver letto e capito questo testo e do il consenso alle televisite.*",
    ],
  },
  {
    id: "hiv", nomeBreve: "HIV", titolo: "Test HIV · informazione e consenso (L. 135/1990 art. 5)", gruppi: [], richiede: [],
    righe: [
      "*Test proposto*",
      "Ricerca di antigeni/RNA del virus HIV nel sangue.",
      "",
      "*Mi è stato spiegato che*",
      "• il test cerca nel sangue parti del virus HIV; dopo un contatto a rischio può restare negativo per alcune settimane (periodo finestra): il medico mi dice se e quando ripeterlo;",
      "• un primo risultato positivo viene sempre confermato con un secondo esame;",
      "• il test è volontario: posso rifiutarlo o rimandarlo senza conseguenze sul resto delle cure;",
      "• l'infezione da HIV oggi si cura; se serve, il medico mi indirizza a un centro specialistico.",
      "",
      "*Segreto*",
      "• il risultato mi viene comunicato di persona e solo a me;",
      "• è coperto dal segreto professionale: non viene dato a familiari, datore di lavoro, assicurazioni o altri senza il mio consenso scritto;",
      "• la legge vieta ogni discriminazione a causa dell'infezione da HIV.",
      "",
      "Il medico: ho fatto il colloquio pre-test e comunicherò il risultato solo al paziente, di persona.",
      "",
      "*Con la mia firma confermo di aver letto e capito questo testo e do il consenso al test.*",
    ],
  },
];

export const consensoDef = (id) => CONSENSI.find((c) => c.id === id);

// Contesto con i dati già noti (anagrafica del paziente e profilo del medico) per i campi precompilati.
export function contesto(anag, profilo) {
  const a = anag || {}, pr = profilo || {};
  const titolare = [pr.nome || "Dott. Andrea Paleari", pr.indirizzo, pr.email, pr.telefono].filter(Boolean).join(", ");
  return { indirizzo: a.indirizzo || "", telefono: a.telefono || "", email: a.email || "", titolare, titolareMail: pr.email || "[email dello studio]" };
}

const TOK = /\{(c|t):([a-z0-9_]+)\|([^|}]*)(?:\|@([a-zA-Z]+))?\}|\{@([a-zA-Z]+)\}/g;

// Una riga → parti: testo semplice, casella, campo, dato noto.
export function partiRiga(riga, ctx, scelte = {}) {
  const out = []; let i = 0, m; TOK.lastIndex = 0;
  while ((m = TOK.exec(riga))) {
    if (m.index > i) out.push({ txt: riga.slice(i, m.index) });
    if (m[5]) out.push({ txt: ctx[m[5]] || "" });
    else if (m[1] === "c") out.push({ c: m[2], label: m[3], on: !!scelte[m[2]] });
    else out.push({ t: m[2], label: m[3], val: scelte[m[2]] !== undefined ? scelte[m[2]] : (m[4] ? ctx[m[4]] || "" : ""), manca: !!m[4] && !ctx[m[4]] });
    i = TOK.lastIndex;
  }
  if (i < riga.length) out.push({ txt: riga.slice(i) });
  return out;
}

// Testo del documento (Word/PDF/anteprima): *grassetto*, caselle ☒/☐, campi vuoti come puntini.
export function testoConsenso(def, ctx, scelte = {}, segnala = false) { // segnala: i dati mancanti si scrivono "(!) DA COMPILARE" (solo nel consenso firmato)
  return def.righe.map((r) => partiRiga(r, ctx, scelte).map((p) =>
    p.txt !== undefined ? p.txt : p.c ? (p.on ? "[X] " : "[  ] ") + p.label : (p.val || "").trim() || (p.manca && segnala ? "(!) DA COMPILARE" : "..................")).join("")).join("\n");
}

// Le scelte sono complete? (serve una risposta ACCONSENTO/NON ACCONSENTO dove prevista)
export function mancano(def, scelte = {}) {
  return (def.richiede || []).length && !def.richiede.some((k) => scelte[k]) ? "Scegli ACCONSENTO oppure NON ACCONSENTO." : "";
}
