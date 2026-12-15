// Indirizzi pubblici delle richieste al paziente (nessun segreto qui: il segreto del medico sta solo nei suoi dati privati).
export const RICHIESTE_API = "https://richieste-paziente.apale279.workers.dev";
export const RICHIESTE_PAGINA = "https://apale279.github.io/gestionale-pazienti/richiesta/";

// Voci che si possono chiedere al paziente (stesse chiavi dei dati del paziente: anagrafica e sanitari).
export const CAMPI_RICHIESTA = [
  { k: "cognome", label: "Cognome", gruppo: "anagrafica" }, { k: "nome", label: "Nome", gruppo: "anagrafica" },
  { k: "nascita", label: "Data di nascita", tipo: "date", gruppo: "anagrafica" }, { k: "luogoNascita", label: "Luogo di nascita", gruppo: "anagrafica" },
  { k: "sesso", label: "Sesso", tipo: "sesso", gruppo: "anagrafica" }, { k: "cf", label: "Codice fiscale", gruppo: "anagrafica" },
  { k: "indirizzo", label: "Residenza", gruppo: "anagrafica" }, { k: "telefono", label: "Telefono", tipo: "tel", gruppo: "anagrafica" },
  { k: "email", label: "Email", tipo: "email", gruppo: "anagrafica" },
  { k: "fisiologica", label: "Anamnesi fisiologica", tipo: "textarea", gruppo: "sanitari" }, { k: "allergie", label: "Allergie", tipo: "textarea", gruppo: "sanitari" },
  { k: "apr", label: "Malattie e interventi passati", tipo: "textarea", gruppo: "sanitari" }, { k: "terapia", label: "Terapia in corso", tipo: "textarea", gruppo: "sanitari" },
];
