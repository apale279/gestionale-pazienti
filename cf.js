// Codice fiscale (calcolo e controllo), ricerca dei luoghi di nascita e sesso dedotto dal nome.
// Nessuna dipendenza. L'elenco dei luoghi è in comuni.json (fonte e licenza: comuni.NOTICE.txt).

const MESI = "ABCDEHLMPRST";
const DISPARI = { 0: 1, 1: 0, 2: 5, 3: 7, 4: 9, 5: 13, 6: 15, 7: 17, 8: 19, 9: 21, A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23 };

// Solo lettere maiuscole senza accenti ("D'Angelo" → "DANGELO", "Müller" → "MULLER")
export const lettere = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z]/g, "");
const consonanti = (s) => s.replace(/[AEIOU]/g, "");
const vocali = (s) => s.replace(/[^AEIOU]/g, "");

export function codiceCognome(cognome) {
  const s = lettere(cognome);
  return (consonanti(s) + vocali(s) + "XXX").slice(0, 3);
}
export function codiceNome(nome) {
  const s = lettere(nome), c = consonanti(s);
  return c.length >= 4 ? c[0] + c[2] + c[3] : (c + vocali(s) + "XXX").slice(0, 3);
}
function carattereControllo(quindici) {
  let somma = 0;
  for (let i = 0; i < 15; i++) {
    const ch = quindici[i];
    somma += i % 2 === 0 ? DISPARI[ch] : (/\d/.test(ch) ? +ch : ch.charCodeAt(0) - 65);
  }
  return String.fromCharCode(65 + (somma % 26));
}

// Data in formato AAAA-MM-GG (come nel campo data dell'app)
export function leggiData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? { y, mo, d } : null;
}

// Restituisce { cf } oppure { errore } con un messaggio chiaro su cosa manca
export function calcolaCF({ cognome, nome, sesso, nascita, belfiore }) {
  const mancanti = [];
  if (!lettere(cognome)) mancanti.push("il cognome");
  if (!lettere(nome)) mancanti.push("il nome");
  const dt = leggiData(nascita);
  if (!dt) mancanti.push("la data di nascita");
  if (sesso !== "M" && sesso !== "F") mancanti.push("il sesso");
  if (!/^[A-Z]\d{3}$/.test(belfiore || "")) mancanti.push("il luogo di nascita");
  if (mancanti.length) return { errore: "Manca " + mancanti.join(", ") + "." };
  const quindici = codiceCognome(cognome) + codiceNome(nome)
    + String(dt.y % 100).padStart(2, "0") + MESI[dt.mo - 1] + String(dt.d + (sesso === "F" ? 40 : 0)).padStart(2, "0") + belfiore;
  return { cf: quindici + carattereControllo(quindici) };
}

// Controllo di un codice scritto a mano: { ok, motivo }
export function controllaCF(cf) {
  const s = String(cf || "").toUpperCase().replace(/\s/g, "");
  if (s.length !== 16) return { ok: false, motivo: "Deve avere 16 caratteri." };
  if (!/^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(s)) return { ok: false, motivo: "Il formato non è quello di un codice fiscale." };
  return carattereControllo(s.slice(0, 15)) === s[15] ? { ok: true } : { ok: false, motivo: "L'ultimo carattere di controllo non coincide." };
}

// ---------- luoghi di nascita ----------
const titolo = (s) => s.toLowerCase().replace(/(^|[\s'’-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
export const etichettaLuogo = (r) => (r[1] === "EE" ? `${titolo(r[2])} (estero)` : `${titolo(r[2])} (${r[1]})`);
const chiave = (s) => lettere(s);

// q: testo scritto dall'utente ("Mon", "Monza", "Monza (MB)", "Romania"). Prima i comuni ancora esistenti.
export function cercaLuoghi(dati, q, limite = 12) {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(String(q || "").trim());
  const testo = chiave(m ? m[1] : q), sig = m ? lettere(m[2]) : "";
  if (testo.length < 2) return [];
  const estero = sig === "ESTERO" ? "EE" : sig;
  const esatti = [], inizio = [];
  for (const r of dati.c) {
    if (estero && r[1] !== estero) continue;
    const k = chiave(r[2]);
    if (k === testo) esatti.push(r); else if (k.startsWith(testo)) inizio.push(r);
  }
  const ordina = (a, b) => b[3] - a[3] || a[2].localeCompare(b[2], "it");
  return [...esatti.sort(ordina), ...inizio.sort(ordina)].slice(0, limite);
}

// Trova UN luogo dal testo scritto. { luogo } | { ambiguo: [...] } | { nessuno: true }
export function trovaLuogo(dati, testo) {
  const trovati = cercaLuoghi(dati, testo, 50);
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(String(testo || "").trim());
  const k = chiave(m ? m[1] : testo);
  const esatti = trovati.filter((r) => chiave(r[2]) === k);
  if (!esatti.length) return { nessuno: true };
  const vivi = esatti.filter((r) => r[3]);
  const scelta = vivi.length ? vivi : esatti;
  const codici = new Set(scelta.map((r) => r[0]));
  if (codici.size === 1) return { luogo: scelta[0] };
  return { ambiguo: scelta };
}

// ---------- sesso dedotto dal nome ----------
const M = "alessandro alessio andrea angelo antonio arturo augusto beniamino benedetto bruno carlo carmelo christian claudio cristian cristiano damiano daniele danilo dario davide diego domenico edoardo elia emanuele enrico enzo ettore fabio fabrizio federico felice filippo flavio francesco franco gabriele gaetano gianluca gianni giacomo gianfranco gianmarco gianpaolo giancarlo giorgio giovanni giulio giuseppe guido ignazio igor ivan jacopo lorenzo luca luciano lucio luigi manuel manuele marcello marco mario massimiliano massimo matteo mattia maurizio mauro michele mirko nicola nicolo oscar ottavio paolo pasquale patrizio piero pietro raffaele renato riccardo roberto rocco rodolfo romeo ruggero salvatore samuele sandro sergio silvio simone stefano tommaso ugo umberto valerio vincenzo vittorio walter lino aldo alberto alfredo amedeo amerigo achille adriano agostino alvise ambrogio anselmo attilio bernardo bortolo carmine cesare ciro corrado cosimo dino donato dante elio emilio ennio enea eugenio evaristo ezio faustino fausto fiorenzo fortunato fulvio gastone genesio gerardo germano gerolamo gilberto gino giordano giovanbattista giuliano graziano gregorio guglielmo innocenzo isidoro italo ivo leonardo leone leopoldo livio loris marino martino mirco moreno natale nello nunzio oreste orlando osvaldo otello pierluigi pierpaolo pierangelo piergiorgio primo quirino remo rino rinaldo rosario saverio sebastiano severino sante tiziano tullio valentino vasco vito vitaliano zeno tobia elias noah liam ethan jonathan joshua jeremy kevin brian ryan tobias john michael david daniel peter james robert william thomas jose carlos juan luis miguel pedro jean pierre antoine mohamed mohammed ahmed ali hassan omar youssef karim ion andrei marian florin adrian mihai dmitri pavel aleksandr alexander lukas jan marek tomasz piotr krzysztof hans klaus stefan felix marc raul";
const F = "adriana agnese alessandra alice alida amalia anastasia angela angelica anna annamaria antonella antonia arianna aurora barbara beatrice bianca camilla carla carlotta carmela carolina caterina cecilia chiara cinzia clara claudia clelia concetta cristina daniela debora deborah diana donatella elena eleonora elisa elisabetta ella emanuela emilia emma enrica erica ester eva fabiana federica filomena fiorella flavia francesca gabriella gaia giada giorgia ginevra gioia gisella giovanna giulia giuliana giuseppina gloria graziella grazia ida ilaria imma ines irene iris isabella jessica katia laura lara lia liliana lina lisa lorella loredana lorenza lucia luciana lucrezia ludovica luisa maddalena manuela margherita maria mariagrazia marialuisa mariangela marina marta martina matilde maura michela milena miriam monica nadia naomi natalia nicoletta nives noemi nunzia olga ornella paola patrizia paula pia rachele raffaella renata rita roberta romina rosa rosalba rosaria rosella rossana sabrina samantha sara serena silvana silvia simona sofia sonia stefania tamara teresa tiziana valentina valeria vanessa vera veronica viola virginia vittoria wanda zaira allyson ashley emily jennifer ruth rachel judith esther edith elisabeth karen ingrid astrid mercedes dolores carmen doris marilyn katarzyna anya olena oksana natalya tatiana svetlana irina ewa agnieszka magdalena malgorzata joanna lidia daria mariella lella nella rina tina nina maya leyla fatima amina khadija aicha samira nadine sophie marie anne claire laurence julia sandra andreea mihaela";
const SET_M = new Set(M.split(" ")), SET_F = new Set(F.split(" "));
const MASCHILI_IN_A = new Set(["andrea", "luca", "nicola", "mattia", "elia", "gianluca", "tobia", "geremia", "isaia", "battista", "cosma", "barnaba", "joshua"]);
const FEMMINILI_IN_E = new Set(["beatrice", "agnese", "irene", "rachele", "michelle", "denise", "annette", "alice"]);

const parola = (t) => lettere(t).toLowerCase();

// Deduce il sesso da un nome ("Rosa", "Cognome Nome", "Maria Chiara Rossi").
// Restituisce { sesso: "M"|"F"|"", affidabilita: "sicuro"|"probabile"|"da scegliere" }
export function deduciSesso(testo) {
  const toks = String(testo || "").split(/[\s,]+/).map(parola).filter(Boolean);
  if (!toks.length) return { sesso: "", affidabilita: "da scegliere" };
  const trovatiM = toks.filter((t) => SET_M.has(t)), trovatiF = toks.filter((t) => SET_F.has(t));
  if (trovatiM.length && !trovatiF.length) return { sesso: "M", affidabilita: "sicuro" };
  if (trovatiF.length && !trovatiM.length) return { sesso: "F", affidabilita: "sicuro" };
  if (trovatiM.length && trovatiF.length) return { sesso: "", affidabilita: "da scegliere" }; // es. un cognome uguale a un nome
  // Nessun nome riconosciuto: si prova con la terminazione dell'ultima parola (di solito è il nome: "Cognome Nome")
  const u = toks[toks.length - 1];
  if (u.length < 3) return { sesso: "", affidabilita: "da scegliere" };
  if (u.endsWith("a")) return { sesso: MASCHILI_IN_A.has(u) ? "M" : "F", affidabilita: "probabile" };
  if (u.endsWith("o")) return { sesso: "M", affidabilita: "probabile" };
  if (u.endsWith("e")) return { sesso: FEMMINILI_IN_E.has(u) ? "F" : "M", affidabilita: "probabile" };
  return { sesso: "", affidabilita: "da scegliere" };
}
