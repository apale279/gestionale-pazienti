// Cifratura per le richieste al paziente (WebCrypto: funziona nel browser e in Node).
// Il medico crea una coppia di chiavi per ogni richiesta: la pubblica va nella richiesta, la privata resta solo al medico.
// Il telefono del paziente cifra con la pubblica (AES-GCM a 256 bit, chiave avvolta con RSA-OAEP): chi sta in mezzo non puo' leggere.
const subtle = globalThis.crypto.subtle;
const RSA = { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };

export const b64u = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64u = (t) => { const s = atob(t.replace(/-/g, "+").replace(/_/g, "/")); const o = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i); return o; };
export const idCasuale = () => [...globalThis.crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

// -> { pub, priv } come oggetti JWK
export async function generaChiavi() {
  const k = await subtle.generateKey(RSA, true, ["encrypt", "decrypt"]);
  return { pub: await subtle.exportKey("jwk", k.publicKey), priv: await subtle.exportKey("jwk", k.privateKey) };
}

// dati: stringa o Uint8Array -> testo "chiaveAvvolta.iv.dati" (base64url)
export async function cifra(pub, dati) {
  const bytes = typeof dati === "string" ? new TextEncoder().encode(dati) : dati;
  const aes = await subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, aes, bytes));
  const pk = await subtle.importKey("jwk", pub, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const wrapped = new Uint8Array(await subtle.encrypt({ name: "RSA-OAEP" }, pk, new Uint8Array(await subtle.exportKey("raw", aes))));
  return [wrapped, iv, ct].map(b64u).join(".");
}

// testo -> Uint8Array (lancia errore se la chiave non e' quella giusta o il testo e' stato alterato)
export async function decifra(priv, testo) {
  const parti = String(testo).trim().split(".");
  if (parti.length !== 3) throw new Error("formato non valido");
  const [wrapped, iv, ct] = parti.map(unb64u);
  const sk = await subtle.importKey("jwk", priv, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
  const raw = await subtle.decrypt({ name: "RSA-OAEP" }, sk, wrapped);
  const aes = await subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv }, aes, ct));
}
export const decifraTesto = async (priv, testo) => new TextDecoder().decode(await decifra(priv, testo));

// ---- cifratura con una chiave che sta SOLO nel link (dopo il "#", che il browser non invia ad alcun server) ----
// Serve a far arrivare al paziente anche dati suoi (intestazione del consenso) senza che la cassetta possa leggerli.
export const nuovaChiaveLink = () => b64u(globalThis.crypto.getRandomValues(new Uint8Array(32)));
export async function cifraConChiave(chiave, testo) {
  const k = await subtle.importKey("raw", unb64u(chiave), { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(testo)));
  return b64u(iv) + "." + b64u(ct);
}
export async function decifraConChiave(chiave, enc) {
  const [iv, ct] = String(enc).split(".");
  const k = await subtle.importKey("raw", unb64u(chiave), { name: "AES-GCM" }, false, ["decrypt"]);
  return new TextDecoder().decode(await subtle.decrypt({ name: "AES-GCM", iv: unb64u(iv) }, k, unb64u(ct)));
}
