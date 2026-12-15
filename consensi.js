// Consensi dello Studio: cure, privacy, telemedicina, test HIV. Testi dai moduli di ".Moduli consensi" (01, 02, 03, 04).
// I dati del paziente (anagrafica) non si riscrivono nel testo: entrano nell'intestazione del documento.
// Nel testo: {c:chiave|etichetta} = casella da spuntare · {t:chiave|etichetta|@campo} = campo da compilare (@campo = dato già noto: anagrafica o profilo del medico).

const BL = "..................................."; // spazio da compilare a penna

export const CONSENSI = [
  {
    id: "cure", nomeBreve: "Cure", titolo: "Consenso informato alla prestazione sanitaria", gruppi: [["ok", "no"]], richiede: ["ok", "no"],
    righe: [
      "Prestazione proposta: {t:prestazione|prestazione}",
      "Motivo: {t:motivo|motivo}",
      "Rischi principali (frequenti e rari ma gravi): {t:rischi|rischi}",
      "Alternative, compreso non fare nulla: {t:alternative|alternative}",
      "Istruzioni prima e dopo: {t:istruzioni|istruzioni}",
      "",
      "*Dichiaro che*",
      "• ho ricevuto informazioni chiare su scopo, benefici, rischi, alternative e conseguenze del rifiuto, e ho potuto fare domande;",
      "• posso ritirare questo consenso in qualsiasi momento;",
      "• se durante la prestazione emerge un imprevisto urgente, il medico farà quanto necessario per la mia salute (L. 219/2017 art. 1).",
      "",
      "Persona di fiducia che può ricevere informazioni sulla mia salute (facoltativo): {t:fiducia|nome, rapporto, telefono}",
      "",
      "{c:ok|ACCONSENTO alla prestazione}      {c:no|NON ACCONSENTO}",
      "",
      "Il medico: ho informato di persona, con parole chiare, e ho risposto alle domande.",
    ],
  },
  {
    id: "privacy", nomeBreve: "Privacy", titolo: "Informativa sul trattamento dei dati personali (art. 13 GDPR) e consensi", gruppi: [["a_si", "a_no"], ["c_si", "c_no"], ["d_si", "d_no"]], richiede: [],
    righe: [
      "Titolare: {@titolare}.",
      "• Quali dati: anagrafici, di contatto, fiscali e sulla salute (storia clinica, esami, diagnosi, terapie, referti, eventuali immagini).",
      "• Per curarla (visita, diagnosi, terapia, ricette, referti, promemoria): non serve il suo consenso, sono un medico tenuto al segreto professionale (art. 9 par. 2 lett. h GDPR). Senza questi dati non posso curarla.",
      "• Per obblighi di legge: fattura e contabilità.",
      "• Per altro (terzi, immagini, comunicazioni informative): solo con il suo consenso, qui sotto, revocabile senza conseguenze sulla cura.",
      "• A chi: nessuno fuori dallo studio, salvo laboratori e colleghi coinvolti nella cura, fornitori nominati responsabili (gestionale, posta, commercialista), autorità quando la legge lo impone, persone indicate da lei. Nessuna diffusione, nessun trasferimento fuori dall'UE senza garanzie.",
      "• Per quanto: documentazione clinica e consensi 10 anni dall'ultimo contatto (minori: 10 anni dalla maggiore età); dati fiscali 10 anni.",
      "• Suoi diritti: accesso e copia, rettifica, cancellazione, limitazione, opposizione, portabilità, revoca dei consensi, reclamo al Garante (garanteprivacy.it). Scriva a {@titolareMail}.",
      "Per minori o rappresentati, firma di chi rappresenta: {t:rappresentante|nome e qualità}",
      "",
      "*Consensi facoltativi* (ognuno vale da solo; dire no non cambia la cura)",
      "A. Canali: voglio ricevere promemoria, comunicazioni e referti via {c:a_tel|telefono} {c:a_sms|SMS} {c:a_mail|e-mail} {t:a_mailv|indirizzo|@email} {c:a_wa|WhatsApp} {t:a_wav|numero|@telefono}. So che e-mail e app di messaggistica non garantiscono la riservatezza di una consegna di persona e accetto il rischio.   {c:a_si|Sì}  {c:a_no|No, solo di persona}",
      "B. Promemoria della ricetta elettronica: {c:b_carta|su carta} {c:b_mail|via e-mail} {t:b_mailv|indirizzo|@email} {c:b_sms|via SMS/app} {t:b_smsv|numero|@telefono}",
      "C. Terzi: il medico può dare informazioni e referti a {t:c_chi|nome, rapporto, contatto}.   {c:c_si|Sì}  {c:c_no|No}",
      "D. Comunicazioni informative dello studio (orari, servizi, prevenzione), al massimo {t:d_n|numero} all'anno: {c:d_mail|e-mail} {c:d_sms|SMS}.   {c:d_si|Sì}  {c:d_no|No}",
      "",
      "Revoca dei consensi: ☐ A ☐ B ☐ C ☐ D dal " + BL.slice(0, 14) + "   Firma " + BL,
    ],
  },
  {
    id: "tele", nomeBreve: "Telemedicina", titolo: "Visita in telemedicina · informativa e consenso", gruppi: [["ok", "no"]], richiede: ["ok", "no"],
    righe: [
      "Durante la televisita sarò a: {t:dove|indirizzo|@indirizzo}   Telefono: {t:tel|telefono|@telefono}",
      "Presente con me: {t:presente|nome, se c'è}",
      "Scopo: {t:scopo|scopo}",
      "Piattaforma: {t:piattaforma|piattaforma}, collegamento cifrato; link via {t:canale|canale}. Alla prima televisita mostro un documento d'identità.",
      "",
      "*Ho capito che*",
      "• la televisita è una visita a distanza in videochiamata: il medico non può visitarmi con le mani né con strumenti; se serve una visita in presenza o un esame, lo fisseremo;",
      "• non sostituisce la prima visita in presenza quando il medico la ritiene necessaria; se il collegamento non è adeguato si interrompe e si riprogramma senza costi;",
      "• non serve per le emergenze: se sto male all'improvviso chiamo il 112; se cade la linea il medico mi richiama al numero sopra;",
      "• la televisita non viene registrata (salvo accordo scritto: {c:reg|registrazione concordata per} {t:reg_scopo|scopo}, conservata {t:reg_durata|durata}); foto ed esami che invio entrano nella mia documentazione clinica;",
      "• per i dati vale l'informativa privacy già firmata; la piattaforma è responsabile del trattamento con server in {t:server|UE o paese|UE};",
      "• riceverò il referto firmato sul canale scelto, con la nota che la visita è avvenuta a distanza; costo {t:costo|importo} €;",
      "• posso interrompere la televisita e ritirare questo consenso in qualsiasi momento.",
      "",
      "{c:ok|ACCONSENTO alle televisite per il percorso indicato dal} {t:dal|data}      {c:no|NON ACCONSENTO}",
      "(a distanza: {c:video|consenso espresso a video e annotato nel referto il} {t:video_data|data})",
      "",
      "Il medico: ho valutato che la televisita è adeguata alla condizione del paziente.",
    ],
  },
  {
    id: "hiv", nomeBreve: "HIV", titolo: "Test HIV · informazione e consenso (L. 135/1990 art. 5)", gruppi: [["ok", "no"]], richiede: ["ok", "no"],
    righe: [
      "Test proposto: {t:test|test}",
      "Motivo: {t:motivo|motivo}",
      "",
      "*Mi è stato spiegato che*",
      "• il test cerca nel sangue anticorpi o parti del virus HIV; dopo un contatto a rischio può restare negativo per alcune settimane (periodo finestra): il medico mi ha detto se e quando ripeterlo: {t:ripeti|indicazione};",
      "• un primo risultato positivo viene sempre confermato con un secondo esame;",
      "• il risultato mi verrà comunicato di persona e solo a me; non va a familiari, datore di lavoro o assicurazioni senza il mio consenso scritto; la legge vieta ogni discriminazione;",
      "• l'infezione da HIV oggi si cura; se serve il medico mi indirizzerà a un centro specialistico;",
      "• il test è volontario: posso rifiutarlo o rimandarlo senza conseguenze sul resto delle cure.",
      "",
      "Ricevo il risultato: {c:r_studio|di persona in studio}  {c:r_fid|con la persona di fiducia} {t:fid|nome} presente",
      "",
      "{c:ok|ACCONSENTO al test HIV}      {c:no|NON ACCONSENTO}",
      "",
      "Il medico: ho fatto il colloquio pre-test e comunicherò il risultato solo al paziente, di persona.",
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
