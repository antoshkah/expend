// the cloud (Supabase). everything lives in your account: months, categories, spendings and settings. the device
// keeps nothing but the login (and the last colour theme, so the page doesn't flash). talks to Supabase's REST API
// with plain fetch (no library), so nothing extra loads.
//
// tables (supabase/schema.sql): categories, periods (the months), expenses, settings. row-level security: you only
// ever see and change your own rows.

// ── fill these in (Supabase → Project Settings → API keys). the publishable key is meant to be public: what protects
//    the data is row-level security ──
const SB_URL = "https://cejcnjehlafhoflcimlo.supabase.co";
const SB_KEY = "sb_publishable_u2mxhBM-0oedCeh09hhapg_ccGiETUQ";

const SESSION_KEY = "expend.session";
const cloudConfigured = () => !SB_URL.includes("YOUR-") && !SB_KEY.includes("YOUR-");

// { access_token, refresh_token, expires_at (s), user: { id, email } }
let session = (() => {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY)) || null;
  } catch {
    return null;
  }
})();
function storeSession(s) {
  session = s;
  try {
    if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else localStorage.removeItem(SESSION_KEY);
  } catch {}
}

// ── auth ──
async function authCall(params, body) {
  const res = await fetch(`${SB_URL}/auth/v1/token?${params}`, {
    method: "POST",
    headers: { apikey: SB_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error_description || json.msg || json.message || `error ${res.status}`);
  return {
    access_token: json.access_token,
    refresh_token: json.refresh_token,
    expires_at: json.expires_at || Math.floor(Date.now() / 1000) + (json.expires_in || 3600),
    user: { id: json.user.id, email: json.user.email },
  };
}

async function cloudLogin(email, password) {
  storeSession(await authCall("grant_type=password", { email, password }));
}

// a new account. Supabase emails a confirmation link (if that's switched on) which comes back to this page.
// returns "confirm" (check your email), "in" (no confirmation needed: logged in) or "exists"
async function cloudRegister(email, password) {
  const back = encodeURIComponent(location.origin + location.pathname);
  const res = await fetch(`${SB_URL}/auth/v1/signup?redirect_to=${back}`, {
    method: "POST",
    headers: { apikey: SB_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const m = json.error_description || json.msg || json.message || `error ${res.status}`;
    if (/already registered/i.test(m)) return "exists";
    throw new Error(m);
  }
  // with email confirmation on, an email that already has an account gets a user with no identities (and no email)
  const user = json.user || json;
  if (Array.isArray(user.identities) && user.identities.length === 0) return "exists";
  if (json.access_token) {
    storeSession({
      access_token: json.access_token,
      refresh_token: json.refresh_token,
      expires_at: json.expires_at || Math.floor(Date.now() / 1000) + (json.expires_in || 3600),
      user: { id: json.user.id, email: json.user.email },
    });
    return "in";
  }
  return "confirm";
}

function cloudLogout() {
  const token = session && session.access_token;
  storeSession(null);
  if (token) fetch(`${SB_URL}/auth/v1/logout`, { method: "POST", headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } }).catch(() => {});
}

// a valid access token, refreshed first if it's (nearly) expired. null = logged out
let refreshing = null;
async function accessToken() {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  if (!refreshing) {
    refreshing = authCall("grant_type=refresh_token", { refresh_token: session.refresh_token })
      .then((s) => storeSession(s))
      .catch((e) => {
        if (e instanceof TypeError) throw e; // offline: keep the session, try again later
        storeSession(null); // the login is over
        onSessionLost();
      })
      .finally(() => (refreshing = null));
  }
  await refreshing;
  return session ? session.access_token : null;
}
// set by app.js: what happens when the login runs out
let onSessionLost = () => {};

// back from the confirmation email: Supabase sends you here with the result after a # in the address
function confirmReturn() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (!h.has("access_token") && !h.has("error")) return null;
  history.replaceState(null, "", location.pathname + location.search);
  if (h.has("error")) {
    return {
      bad: true,
      text: h.get("error_code") === "otp_expired" ? "that link has expired. register again for a new one." : `that link didn't work: ${(h.get("error_description") || h.get("error")).replace(/\+/g, " ")}`,
    };
  }
  // the link logs you in straight away: keep that login
  const token = h.get("access_token");
  const exp = Number(h.get("expires_at")) || Math.floor(Date.now() / 1000) + Number(h.get("expires_in") || 3600);
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    storeSession({ access_token: token, refresh_token: h.get("refresh_token"), expires_at: exp, user: { id: payload.sub, email: payload.email } });
    return { bad: false, text: "email confirmed." };
  } catch {
    return { bad: false, text: "email confirmed. log in." };
  }
}

// ── data ──
async function rest(path, { method = "GET", body, prefer } = {}) {
  const token = await accessToken();
  if (!token) throw new Error("logged out");
  const headers = { apikey: SB_KEY, Authorization: `Bearer ${token}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    const err = new Error(json.message || `error ${res.status}`);
    err.code = json.code; // e.g. "23505" = already exists (a unique column)
    throw err;
  }
  return res.status === 204 ? null : res.json().catch(() => null);
}

const db = {
  async loadAll() {
    const [categories, periods, expenses, settings, balances] = await Promise.all([
      rest("categories?select=id,name,created_at&order=created_at"),
      rest("periods?select=id,start_date,month,income,saved&order=start_date"),
      rest("expenses?select=id,name,amount,date,end_date,category_id,location,created_at&order=date.desc,created_at.desc"),
      rest("settings?select=data"),
      rest("balances?select=to_spend,savings"),
    ]);
    return { categories, periods, expenses, settings: settings[0] ? settings[0].data : {}, balances: balances[0] || null };
  },
  // add to "to spend" / savings on the server (spendAmount: a spending, taken from "to spend" then savings). returns
  // the balances as they now stand
  async nudge(dSpend, dSavings, spendAmount = 0) {
    return rest("rpc/nudge_balances", { method: "POST", body: { d_spend: dSpend, d_savings: dSavings, spend_amount: spendAmount } });
  },
  // set them outright (typing a new value in)
  async setBalances(toSpend, savings) {
    const rows = await rest("balances?on_conflict=user_id", {
      method: "POST",
      body: { user_id: session.user.id, to_spend: toSpend, savings, updated_at: new Date().toISOString() },
      prefer: "resolution=merge-duplicates,return=representation",
    });
    return rows[0];
  },
  async insert(table, row) {
    const rows = await rest(table, { method: "POST", body: row, prefer: "return=representation" });
    return rows[0];
  },
  async update(table, id, patch) {
    const rows = await rest(`${table}?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: patch, prefer: "return=representation" });
    return rows[0];
  },
  remove(table, id) {
    return rest(`${table}?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
  },
  saveSettings(data) {
    return rest("settings?on_conflict=user_id", {
      method: "POST",
      body: { user_id: session.user.id, data, updated_at: new Date().toISOString() },
      prefer: "resolution=merge-duplicates,return=minimal",
    });
  },
};
