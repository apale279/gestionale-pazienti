// Adatta i testi al sesso del paziente. I modelli si scrivono con le forme doppie ("il/la paziente", "visitato/a")
// e qui diventano "il paziente, visitato" oppure "la paziente, visitata". Senza sesso restano com'erano.

const ARTICOLI = [["il", "la"], ["lo", "la"], ["un", "una"], ["del", "della"], ["dello", "della"], ["dal", "dalla"], ["al", "alla"], ["nel", "nella"], ["sul", "sulla"]];

const maiuscolaCome = (modello, parola) => (modello[0] !== modello[0].toLowerCase() ? parola[0].toUpperCase() + parola.slice(1) : parola);

export function adattaSesso(testo, sesso) {
  if (sesso !== "M" && sesso !== "F") return testo;
  return String(testo).replace(/(\p{L}+)\/(\p{L}+)/gu, (tutto, a, b) => {
    const A = a.toLowerCase(), B = b.toLowerCase();
    const coppia = ARTICOLI.find(([m, f]) => m === A && f === B);
    if (coppia) return maiuscolaCome(a, sesso === "M" ? coppia[0] : coppia[1]);   // il/la, del/della, al/alla…
    if (B === "a" && A.endsWith("o") && a.length > 2) return sesso === "M" ? a : a.slice(0, -1) + "a"; // visitato/a, sottoscritto/a, stato/a
    return tutto; // qualunque altra barra (e/o, mg/die…) resta com'è
  });
}

export const etichettaNascita = (sesso) => (sesso === "F" ? "Nata il" : sesso === "M" ? "Nato il" : "Data di nascita");
export const etichettaLuogo = (sesso) => (sesso === "F" ? "Nata a" : sesso === "M" ? "Nato a" : "Luogo di nascita");
