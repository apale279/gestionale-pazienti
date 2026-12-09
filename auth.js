// Accesso a Microsoft (OneDrive) tramite MSAL, flusso "redirect" (adatto anche a iPhone).
import { CONFIG } from "./config.js";
import { timed } from "./perf.js";

const SCOPES = ["Files.ReadWrite"];
let pca = null;
let tok = null, inflight = null;

export function getClientId() {
  try { return CONFIG.clientId || localStorage.getItem("gp_clientId") || ""; } catch { return CONFIG.clientId || ""; }
}
export function saveClientId(id) {
  try { localStorage.setItem("gp_clientId", id.trim()); } catch {}
}

export async function initAuth() {
  const clientId = getClientId();
  if (!clientId) return { state: "noclient" };
  pca = new msal.PublicClientApplication({
    auth: {
      clientId,
      authority: "https://login.microsoftonline.com/common",
      redirectUri: location.origin + location.pathname.replace(/[^/]*$/, ""),
      navigateToLoginRequestUrl: false,
    },
    system: { iframeHashTimeout: 6000 }, // rinnovo silenzioso: se non risponde in 6 s si passa al login (prima 10 s)
    cache: { cacheLocation: "localStorage" },
  });
  await timed("accesso: inizializzazione", () => pca.initialize());
  let res = null;
  try {
    res = await timed("accesso: ritorno dal login", () => pca.handleRedirectPromise());
  } catch (e) {
    // Ritorno dal login già elaborato (pagina ricaricata) o memoria del browser svuotata: non è un errore grave.
    // Si toglie il codice dall'indirizzo e si prosegue con l'account eventualmente già presente; se non c'è, si chiede di accedere.
    try { history.replaceState(null, "", location.pathname + location.search); } catch {}
    try { Object.keys(sessionStorage).filter((k) => /interaction|request|state|nonce/i.test(k)).forEach((k) => sessionStorage.removeItem(k)); } catch {}
    try { Object.keys(localStorage).filter((k) => /^msal\..*(interaction|request)/i.test(k)).forEach((k) => localStorage.removeItem(k)); } catch {}
  }
  if (res && res.account) pca.setActiveAccount(res.account);
  if (!pca.getActiveAccount()) {
    const all = pca.getAllAccounts();
    if (all.length) pca.setActiveAccount(all[0]);
  }
  const acc = pca.getActiveAccount();
  return acc ? { state: "ok", account: acc } : { state: "loggedout" };
}

export function login() {
  return pca.loginRedirect({ scopes: SCOPES, prompt: "select_account" });
}

export async function logout() {
  const acc = pca.getActiveAccount();
  await pca.logoutRedirect({ account: acc, postLogoutRedirectUri: location.origin + location.pathname });
}

export async function getToken() {
  // Un solo rinnovo alla volta (più richieste contemporanee all'avvio condividono lo stesso) e token tenuto in memoria.
  if (tok && Date.now() < tok.exp - 120000) return tok.val;
  if (inflight) return inflight;
  inflight = (async () => {
    const account = pca.getActiveAccount();
    try {
      const r = await timed("accesso: token", () => pca.acquireTokenSilent({ scopes: SCOPES, account }));
      tok = { val: r.accessToken, exp: r.expiresOn ? new Date(r.expiresOn).getTime() : Date.now() + 600000 };
      return r.accessToken;
    } catch (e) {
      // Si va al login Microsoft solo se serve davvero un nuovo accesso (anche per il timeout del rinnovo silenzioso).
      // Senza rete NON si esce dall'app: il browser mostrerebbe una pagina d'errore.
      const text = String((e && (e.errorCode || e.message)) || "");
      const needsLogin = (window.msal && msal.InteractionRequiredAuthError && e instanceof msal.InteractionRequiredAuthError)
        || /interaction_required|login_required|consent_required|no_tokens_found|invalid_grant|monitor_window_timeout|timed_out|no_account/i.test(text);
      if (needsLogin && navigator.onLine !== false) {
        await pca.acquireTokenRedirect({ scopes: SCOPES, account });
        throw new Error("Rinnovo accesso in corso…");
      }
      throw new Error(navigator.onLine === false ? "Sei offline: nessuna connessione a OneDrive." : "Connessione a Microsoft non riuscita. Riprova tra poco.");
    }
  })().finally(() => { inflight = null; });
  return inflight;
}
