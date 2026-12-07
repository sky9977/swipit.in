// Swipit API — one Netlify Function serving everything under /api/*.
//
// Environment variables (set in Netlify → Project configuration → Environment variables):
//   SUPABASE_URL, SUPABASE_ANON_KEY      accounts, cards, transactions (required for login)
//   ANTHROPIC_API_KEY                     AI chat (optional)
//   DUFFEL_ACCESS_TOKEN                   live flight search (optional)
//   VAPID_PUBLIC_KEY                      push notifications (optional; private key is used by push-reminders)
//   AI_DAILY_LIMIT                        AI messages per user per day (default 30)
import { createClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";
import { CATALOG, CATEGORIES, OFFERS, catalogById } from "../lib/catalog.mjs";
import { rankCards } from "../lib/engine.mjs";
import { loadOffers, clearOffersCache, fromRow } from "../lib/offers.mjs";
import { loadCards, searchCards, cardMeta } from "../lib/cardstore.mjs";
import { HttpError, assertSameSiteWrite, cookie, json, parseCookies, readJson, str } from "../lib/http.mjs";

const env = (k) => (typeof Netlify !== "undefined" ? Netlify.env.get(k) : process.env[k]) || "";
const accountsOn = () => !!(env("SUPABASE_URL") && env("SUPABASE_ANON_KEY"));
const AUTH_OPTS = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30;

function sb(accessToken) {
  if (!accountsOn()) throw new HttpError(503, "Accounts are not set up yet.");
  const opts = { auth: AUTH_OPTS };
  if (accessToken) opts.global = { headers: { Authorization: `Bearer ${accessToken}` } };
  return createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), opts);
}

// remember = true keeps the user signed in for 30 days; false signs them out when the browser closes.
function sessionCookies(session, remember) {
  return [
    ["Set-Cookie", cookie("sb_at", session.access_token, remember ? session.expires_in || 3600 : null)],
    ["Set-Cookie", cookie("sb_rt", session.refresh_token, remember ? REFRESH_MAX_AGE : null)],
    ["Set-Cookie", cookie("sb_rm", remember ? "1" : "0", remember ? REFRESH_MAX_AGE : null)],
  ];
}
const clearCookies = () => ["sb_at", "sb_rt", "sb_rm"].map((n) => ["Set-Cookie", cookie(n, null)]);

// Resolves the signed-in user from cookies, refreshing the session if needed.
// Returns { user, db, setCookies } or throws 401.
async function requireUser(req) {
  const c = parseCookies(req);
  let at = c.sb_at;
  let setCookies = [];
  if (at) {
    const { data, error } = await sb().auth.getUser(at);
    if (!error && data?.user) return { user: data.user, db: sb(at), setCookies };
  }
  if (c.sb_rt) {
    const { data, error } = await sb().auth.refreshSession({ refresh_token: c.sb_rt });
    if (!error && data?.session && data.user) {
      at = data.session.access_token;
      setCookies = sessionCookies(data.session, c.sb_rm !== "0");
      return { user: data.user, db: sb(at), setCookies };
    }
  }
  throw new HttpError(401, "Please log in.");
}

const fail = (error, what) => {
  if (error) {
    console.error(what, error.message || error);
    throw new HttpError(500, `Could not ${what}.`);
  }
};

// ---------- auth ----------
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

function readCredentials(b) {
  const email = str(b.email, 254).toLowerCase();
  const password = typeof b.password === "string" ? b.password : "";
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid email address.");
  if (password.length < 8) throw new HttpError(400, "Password must be at least 8 characters.");
  if (password.length > 72) throw new HttpError(400, "Password must be 72 characters or fewer.");
  return { email, password, remember: b.remember !== false };
}

async function authSignup(req) {
  const b = await readJson(req);
  const { email, password, remember } = readCredentials(b);
  const fullName = str(b.fullName, 80);
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) throw new HttpError(400, "Use at least one letter and one number in your password.");
  const { data, error } = await sb().auth.signUp({ email, password, options: { data: fullName ? { full_name: fullName } : {} } });
  if (error) {
    console.error("signup", error.status, error.code || "", error.message);
    if (error.status === 429) throw new HttpError(429, "Too many sign-ups right now. Try again in a minute.");
    if (error.code === "user_already_exists" || /already registered/i.test(error.message)) throw new HttpError(409, "An account with this email already exists. Log in instead.");
    if (error.code === "weak_password") throw new HttpError(400, "That password is too easy to guess. Try a longer one.");
    throw new HttpError(400, "Could not create the account.");
  }
  if (!data?.session) {
    // Email confirmation is switched on in Supabase, so there is no session yet.
    return json(202, { ok: true, needsConfirmation: true, message: "Account created. Check your email to confirm it, then log in." });
  }
  if (fullName) await sb(data.session.access_token).from("profiles").upsert({ id: data.user.id, full_name: fullName });
  return json(201, { ok: true, user: { id: data.user.id, email: data.user.email } }, sessionCookies(data.session, remember));
}

async function authLogin(req) {
  const { email, password, remember } = readCredentials(await readJson(req));
  const { data, error } = await sb().auth.signInWithPassword({ email, password });
  if (error || !data?.session) {
    if (error?.status === 429) throw new HttpError(429, "Too many attempts. Wait a minute and try again.");
    if (error?.code === "email_not_confirmed") throw new HttpError(403, "Please confirm your email first, then log in.");
    throw new HttpError(401, "Wrong email or password.");
  }
  return json(200, { ok: true, user: { id: data.user.id, email: data.user.email } }, sessionCookies(data.session, remember));
}

// Updates the password for whoever owns accessToken (Supabase Auth REST API).
async function setPassword(accessToken, password) {
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    method: "PUT",
    headers: { apikey: env("SUPABASE_ANON_KEY"), Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.ok) return;
  const code = j.error_code || j.code || "";
  if (code === "same_password") throw new HttpError(400, "Your new password must be different from the old one.");
  if (code === "weak_password") throw new HttpError(400, "That password is too easy to guess. Try a longer one.");
  if (r.status === 401 || r.status === 403) throw new HttpError(401, "This reset link has expired. Ask for a new one.");
  console.error("setPassword", r.status, code, j.msg || j.message);
  throw new HttpError(400, "Could not change the password.");
}

function checkNewPassword(pw) {
  if (typeof pw !== "string" || pw.length < 8) throw new HttpError(400, "Password must be at least 8 characters.");
  if (pw.length > 72) throw new HttpError(400, "Password must be 72 characters or fewer.");
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw new HttpError(400, "Use at least one letter and one number in your password.");
}

async function authChangePassword(req) {
  const { user, setCookies } = await requireUser(req);
  const b = await readJson(req);
  checkNewPassword(b.newPassword);
  const { data, error } = await sb().auth.signInWithPassword({ email: user.email, password: String(b.currentPassword || "") });
  if (error || !data?.session) throw new HttpError(400, "Your current password is wrong.");
  await setPassword(data.session.access_token, b.newPassword);
  return json(200, { ok: true }, setCookies);
}

async function authForgot(req) {
  const b = await readJson(req);
  const email = str(b.email, 254).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid email address.");
  const origin = new URL(req.url).origin.replace(/^http:/, "https:");
  const { error } = await sb().auth.resetPasswordForEmail(email, { redirectTo: `${origin}/` });
  if (error) {
    console.error("forgot", error.status, error.code || "", error.message);
    if (error.status === 429) throw new HttpError(429, "Too many requests. Wait a minute and try again.");
  }
  // Same answer whether or not the account exists, so emails can't be probed.
  return json(200, { ok: true, message: "If an account exists for that email, a reset link is on its way. Check your inbox and spam." });
}

async function authReset(req) {
  const b = await readJson(req);
  const token = str(b.accessToken, 4000);
  if (!token) throw new HttpError(400, "This reset link is incomplete. Ask for a new one.");
  checkNewPassword(b.password);
  await setPassword(token, b.password);
  return json(200, { ok: true });
}

// ---------- Google sign-in (Supabase OAuth with PKCE, finished on the server so the session stays in cookies) ----------
const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const siteOrigin = (req) => new URL(req.url).origin.replace(/^http:(?!\/\/(127\.0\.0\.1|localhost))/, "https:");
const redirect = (to, extraHeaders = []) => {
  const h = new Headers({ Location: to, "Cache-Control": "no-store" });
  for (const [k, v] of extraHeaders) h.append(k, v);
  return new Response(null, { status: 302, headers: h });
};

async function authGoogle(req) {
  if (!accountsOn()) throw new HttpError(503, "Accounts are not set up yet.");
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const u = new URL(`${env("SUPABASE_URL")}/auth/v1/authorize`);
  u.searchParams.set("provider", "google");
  u.searchParams.set("redirect_to", `${siteOrigin(req)}/api/auth/callback`);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "s256");
  return redirect(u.toString(), [["Set-Cookie", cookie("sb_pkce", verifier, 600)]]);
}

async function authCallback(req) {
  const url = new URL(req.url);
  const home = `${siteOrigin(req)}/`;
  const done = (hash, cookies = []) => redirect(home + hash, [["Set-Cookie", cookie("sb_pkce", null)], ...cookies]);
  const code = url.searchParams.get("code");
  const verifier = parseCookies(req).sb_pkce;
  if (url.searchParams.get("error") || !code || !verifier) {
    console.error("google callback", url.searchParams.get("error_description") || (code ? "missing verifier" : "missing code"));
    return done("#home&login=failed");
  }
  const r = await fetch(`${env("SUPABASE_URL")}/auth/v1/token?grant_type=pkce`, {
    method: "POST",
    headers: { apikey: env("SUPABASE_ANON_KEY"), "Content-Type": "application/json" },
    body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
  });
  const s = await r.json().catch(() => ({}));
  if (!r.ok || !s.access_token) {
    console.error("google token", r.status, s.error_code || s.error || "", s.msg || s.error_description || "");
    return done("#home&login=failed");
  }
  return done("#home&login=google", sessionCookies(s, true));
}

function authLogout() {
  return json(200, { ok: true }, clearCookies());
}

// ---------- profile + wallet ----------
const cardView = (row) => {
  const c = catalogById[row.catalog_id];
  return {
    id: row.id,
    catalogId: row.catalog_id,
    nickname: row.nickname,
    last4: row.last4,
    creditLimit: row.credit_limit,
    dueDay: row.due_day,
    card: c ? { issuer: c.issuer, name: c.name, network: c.network, skin: c.skin, rates: c.rates, merchant: c.merchant, perks: c.perks, fee: c.fee } : null,
  };
};

async function getMe(req) {
  const { user, db, setCookies } = await requireUser(req);
  const [p, cards, tx, adm] = await Promise.all([
    db.from("profiles").select("full_name, city").eq("id", user.id).maybeSingle(),
    db.from("user_cards").select("*").order("created_at"),
    db.from("transactions").select("amount, saved"),
    db.rpc("is_admin"),
  ]);
  fail(p.error, "load your profile");
  fail(cards.error, "load your cards");
  fail(tx.error, "load your transactions");
  const saved = tx.data.reduce((a, t) => a + Number(t.saved || 0), 0);
  const spent = tx.data.reduce((a, t) => a + (Number(t.amount) < 0 ? -Number(t.amount) : 0), 0);
  return json(200, {
    user: { id: user.id, email: user.email, isAdmin: adm.data === true },
    profile: { fullName: p.data?.full_name || "", city: p.data?.city || "" },
    cards: cards.data.map(cardView),
    summary: { saved: Math.round(saved), spent: Math.round(spent), transactions: tx.data.length },
  }, setCookies);
}

async function putMe(req) {
  const { user, db, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const row = { id: user.id, updated_at: new Date().toISOString() };
  if ("fullName" in b) row.full_name = str(b.fullName, 80) || null;
  if ("city" in b) row.city = str(b.city, 60) || null;
  const { error } = await db.from("profiles").upsert(row);
  fail(error, "save your profile");
  return json(200, { ok: true }, setCookies);
}

async function addCard(req) {
  const { db, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const catalogId = str(b.catalogId, 40);
  if (!catalogById[catalogId]) throw new HttpError(400, "Pick a card from the list.");
  const last4 = str(String(b.last4 ?? ""), 4);
  if (last4 && !/^\d{4}$/.test(last4)) throw new HttpError(400, "Last 4 digits must be 4 numbers, or leave it blank.");
  const limit = b.creditLimit === "" || b.creditLimit == null ? null : Number(b.creditLimit);
  if (limit != null && !(Number.isInteger(limit) && limit >= 0 && limit <= 100_000_000)) throw new HttpError(400, "Credit limit must be a whole number of rupees.");
  const due = b.dueDay === "" || b.dueDay == null ? null : Number(b.dueDay);
  if (due != null && !(Number.isInteger(due) && due >= 1 && due <= 31)) throw new HttpError(400, "Due day must be between 1 and 31.");
  const { count, error: ce } = await db.from("user_cards").select("id", { count: "exact", head: true });
  fail(ce, "check your cards");
  if (count >= 20) throw new HttpError(400, "You can add up to 20 cards.");
  const { data, error } = await db.from("user_cards")
    .insert({ catalog_id: catalogId, nickname: str(b.nickname, 40) || null, last4: last4 || null, credit_limit: limit, due_day: due })
    .select("*").single();
  fail(error, "add the card");
  return json(201, { card: cardView(data) }, setCookies);
}

async function deleteCard(req, id) {
  const { db, setCookies } = await requireUser(req);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Bad card id.");
  const { data, error } = await db.from("user_cards").delete().eq("id", id).select("id");
  fail(error, "remove the card");
  if (!data || !data.length) throw new HttpError(404, "Card not found.");
  return json(200, { ok: true }, setCookies);
}

// ---------- transactions ----------
async function listTx(req) {
  const { db, setCookies } = await requireUser(req);
  const { data, error } = await db.from("transactions").select("id, merchant, category, amount, saved, card_id, occurred_at")
    .order("occurred_at", { ascending: false }).limit(50);
  fail(error, "load your transactions");
  return json(200, { transactions: data }, setCookies);
}

async function addTx(req) {
  const { db, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const merchant = str(b.merchant, 80);
  const category = str(b.category, 30);
  const amount = Number(b.amount);
  const saved = b.saved == null ? 0 : Number(b.saved);
  if (!merchant || !category) throw new HttpError(400, "Merchant and category are required.");
  if (!Number.isFinite(amount) || Math.abs(amount) > 10_000_000 || amount === 0) throw new HttpError(400, "Amount is out of range.");
  if (!Number.isFinite(saved) || saved < 0 || saved > Math.abs(amount)) throw new HttpError(400, "Savings value is out of range.");
  const cardId = b.cardId && /^[0-9a-f-]{36}$/i.test(b.cardId) ? b.cardId : null;
  const { data, error } = await db.from("transactions")
    .insert({ merchant, category, amount: Math.round(amount * 100) / 100, saved: Math.round(saved * 100) / 100, card_id: cardId })
    .select("id").single();
  fail(error, "save the transaction");
  return json(201, { id: data.id }, setCookies);
}

// ---------- best card ----------
async function bestCard(req) {
  const b = await readJson(req);
  const category = str(b.category, 20);
  const amount = Number(b.amount);
  const merchant = str(b.merchant, 60) || null;
  let cards;
  let setCookies = [];
  if (Array.isArray(b.catalogIds)) {
    cards = b.catalogIds.slice(0, 20).map((id) => ({ catalogId: String(id) }));
  } else {
    const u = await requireUser(req);
    setCookies = u.setCookies;
    const { data, error } = await u.db.from("user_cards").select("id, catalog_id, nickname");
    fail(error, "load your cards");
    cards = data.map((r) => ({ catalogId: r.catalog_id, userCardId: r.id, nickname: r.nickname }));
  }
  try {
    return json(200, { ranking: rankCards(cards, { category, amount, merchant }, accountsOn() ? await loadOffers(sb()) : OFFERS) }, setCookies);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
}

// ---------- AI chat ----------
const AI_SYSTEM = `You are Swipit's card assistant for users in India. Help the user decide which of THEIR credit cards to use, how to maximise rewards, and how card offers work.
Rules:
- Base card advice only on the wallet and reward data provided. Reward rates are approximate estimates; say so when a number matters.
- Answer in plain language, at most about 120 words, using ₹ for money.
- If the user has no cards saved, suggest they add their cards in Swipit first.
- Do not give investment, loan or tax advice; suggest a qualified adviser for those.
- Never ask for or repeat full card numbers, CVVs, OTPs or passwords.`;

async function aiChat(req) {
  if (!env("ANTHROPIC_API_KEY")) throw new HttpError(503, "AI chat is not set up yet.");
  const u = await requireUser(req);
  const b = await readJson(req);
  const message = str(b.message, 1000);
  if (!message) throw new HttpError(400, "Type a message.");
  const limit = Number(env("AI_DAILY_LIMIT")) || 30;
  const { data: allowed, error: le } = await u.db.rpc("bump_ai_usage", { daily_limit: limit });
  fail(le, "check your AI usage");
  if (!allowed) throw new HttpError(429, `You've reached today's limit of ${limit} AI messages. Try again tomorrow.`);

  const { data: rows, error } = await u.db.from("user_cards").select("catalog_id, nickname, credit_limit, due_day");
  fail(error, "load your cards");
  const wallet = rows.map((r) => {
    const c = catalogById[r.catalog_id];
    return c && { card: `${c.issuer} ${c.name}`, nickname: r.nickname || undefined, network: c.network, ratesPct: c.rates, merchantRatesPct: c.merchant, perks: c.perks, creditLimit: r.credit_limit || undefined, dueDay: r.due_day || undefined };
  }).filter(Boolean);

  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  try {
    const res = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: [{ type: "text", text: AI_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: `My wallet (JSON):\n${JSON.stringify(wallet)}\n\nCurrent merchant offers (JSON):\n${JSON.stringify((await loadOffers(sb())).map(({ merchant, title, issuer }) => ({ merchant, title, issuer })))}\n\nMy question: ${message}` }],
    });
    if (res.stop_reason === "refusal") return json(200, { reply: "Sorry, I can't help with that one. Try asking about your cards, rewards or offers." }, u.setCookies);
    const reply = res.content.filter((x) => x.type === "text").map((x) => x.text).join("\n").trim();
    return json(200, { reply: reply || "Sorry, I couldn't come up with an answer. Please try rephrasing." }, u.setCookies);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "The assistant is busy. Try again in a moment.");
    if (e instanceof Anthropic.APIError) { console.error("anthropic", e.status, e.message); throw new HttpError(502, "The assistant is unavailable right now."); }
    throw e;
  }
}

// ---------- flights (Duffel) ----------
// Approximate conversion rates for showing prices in rupees (Duffel prices in the account currency).
const TO_INR = { INR: 1, USD: 84, GBP: 107, EUR: 91, AED: 23, SGD: 63, AUD: 55, CAD: 61, NZD: 50, CHF: 95, HKD: 10.8, JPY: 0.56, SAR: 22.4, QAR: 23, THB: 2.4, MYR: 19 };
const isoMin = (d) => { const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/.exec(d || ""); return m ? (+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };

async function flightSearch(req) {
  const b = await readJson(req);
  const from = str(b.from, 3).toUpperCase(), to = str(b.to, 3).toUpperCase();
  const date = str(b.date, 10), adults = Number(b.adults) || 1;
  const cabin = ["economy", "premium_economy", "business", "first"].includes(b.cabin) ? b.cabin : "economy";
  const errs = [];
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) errs.push("Pick two different airports");
  const today = new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) errs.push("Pick a travel date from today onwards");
  if (!Number.isInteger(adults) || adults < 1 || adults > 9) errs.push("Travellers must be between 1 and 9");
  if (errs.length) throw new HttpError(400, errs.join("; "));
  const token = env("DUFFEL_ACCESS_TOKEN");
  if (!token) throw new HttpError(503, "Live flight search is not set up yet.");

  const r = await fetch("https://api.duffel.com/air/offer_requests?return_offers=true&supplier_timeout=15000", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Duffel-Version": "v2", "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ data: { slices: [{ origin: from, destination: to, departure_date: date }], passengers: Array.from({ length: adults }, () => ({ type: "adult" })), cabin_class: cabin } }),
    signal: AbortSignal.timeout(22000),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 429) throw new HttpError(429, "Too many searches. Try again in a minute.");
  if (!r.ok) { console.error("duffel", r.status, JSON.stringify(j.errors || j).slice(0, 300)); throw new HttpError(502, "Flight search failed."); }
  const raw = j.data?.offers || [];
  const unknown = [...new Set(raw.map((o) => o.total_currency).filter((c) => !(c in TO_INR)))];
  if (unknown.length) console.warn("duffel: no INR rate for", unknown.join(","));
  const offers = raw.slice(0, 30).map((o) => {
    const s = o.slices?.[0] || {}, seg = s.segments?.[0] || {};
    const rate = TO_INR[o.total_currency];
    return {
      airline: o.owner?.name || seg.marketing_carrier?.name || "Airline",
      flightNo: `${seg.marketing_carrier?.iata_code || ""}${seg.marketing_carrier_flight_number || ""}`,
      departs: seg.departing_at,
      durationMin: isoMin(s.duration),
      stops: Math.max(0, (s.segments?.length || 1) - 1),
      price: rate ? Math.round(Number(o.total_amount) * rate) : null,
      currency: "INR",
      source: j.data?.live_mode === false ? "mock" : rate === 1 ? "duffel" : "duffel-converted", // "mock" makes the page label test-mode fares as samples
    };
  }).filter((o) => o.price);
  return json(200, { offers });
}

// ---------- hotel search (OpenStreetMap) ----------
// 1) Nominatim finds the place. 2) Nominatim searches "hotel" inside a box around it
// (fast and reliable). 3) Only if that finds too few, the public Overpass servers are
// tried as a backup. Results are cached for 6 hours. Nominatim's usage policy asks for
// at most ~1 request/second and an identifying User-Agent, which this follows.
const OSM_UA = "Swipit/1.0 (+https://swipit.in)";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const hotelCache = new Map();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function nominatim(params) {
  const r = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ format: "json", ...params }),
    { headers: { "User-Agent": OSM_UA, "Accept-Language": "en" }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error("nominatim " + r.status);
  return r.json();
}

async function overpassHotels(lat, lon) {
  const q = `[out:json][timeout:10];nwr["tourism"="hotel"]["name"](around:6000,${lat},${lon});out center 40;`;
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": OSM_UA },
        body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (Array.isArray(j.elements)) return j.elements.map((e) => ({ name: e.tags?.name, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon,
        street: e.tags?.["addr:street"], suburb: e.tags?.["addr:suburb"], stars: e.tags?.stars }));
    } catch {}
  }
  return [];
}

async function hotelSearch(req) {
  const q = str(new URL(req.url).searchParams.get("q"), 100);
  if (q.length < 2) throw new HttpError(400, "Type a city name.");
  const key = q.toLowerCase();
  const hit = hotelCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return json(200, hit.data);

  let g;
  try { g = (await nominatim({ q, limit: "1", addressdetails: "1" }))[0]; }
  catch (e) { console.warn(e.message); throw new HttpError(503, "The map service is busy. Please try again in a minute."); }
  if (!g) throw new HttpError(404, 'City not found. Try "City, Country".');

  const lat = +g.lat, lon = +g.lon, ad = g.address || {};
  // Search box: the place's own bounds (so a state like "Goa" covers its towns), kept between ~9 km and ~110 km.
  const bb = (g.boundingbox || []).map(Number); // [south, north, west, east]
  const half = (lo, hi) => Math.min(0.5, Math.max(0.08, Number.isFinite(lo) && Number.isFinite(hi) ? (hi - lo) / 2 : 0.08));
  const dLat = half(bb[0], bb[1]), dLon = half(bb[2], bb[3]);
  let raw = [];
  try {
    await pause(1000); // be polite to Nominatim (max ~1 request per second)
    const r = await nominatim({ q: "hotel", limit: "40", bounded: "1", addressdetails: "1", extratags: "1",
      viewbox: `${lon - dLon},${lat + dLat},${lon + dLon},${lat - dLat}` });
    raw = r.filter((x) => x.class === "tourism" || x.type === "hotel").map((x) => ({
      name: x.name, lat: +x.lat, lon: +x.lon, street: x.address?.road, suburb: x.address?.suburb || x.address?.neighbourhood, stars: x.extratags?.stars }));
  } catch (e) { console.warn("nominatim hotels", e.message); }
  if (raw.length < 5) raw = raw.concat(await overpassHotels(lat, lon));
  if (!raw.length) throw new HttpError(503, "Couldn't load hotels for this place right now. Please try again in a minute.");

  const seen = new Set();
  const hotels = raw
    .filter((h) => h.name && !/^(hotel|hôtel|motel|lodge|guest ?house)$/i.test(h.name.trim()) && Number.isFinite(h.lat) && Number.isFinite(h.lon) && !seen.has(h.name.toLowerCase()) && seen.add(h.name.toLowerCase()))
    .slice(0, 40)
    .map((h) => ({ n: h.name, la: h.lat, lo: h.lon, a: [h.street, h.suburb].filter(Boolean).join(", ") || "Near city centre", stars: Number(h.stars) || null }));

  const data = { place: { name: ad.city || ad.town || ad.village || ad.state_district || q, state: ad.state || "", country: ad.country || "", lat, lon }, hotels };
  if (hotelCache.size > 500) hotelCache.clear();
  hotelCache.set(key, { at: Date.now(), data });
  return json(200, data);
}

// ---------- push subscriptions ----------
async function pushSubscribe(req) {
  const { db, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const endpoint = str(b.endpoint, 1000);
  const p256dh = str(b.keys?.p256dh, 200), auth = str(b.keys?.auth, 100);
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) throw new HttpError(400, "Invalid push subscription.");
  const { error } = await db.from("push_subscriptions").upsert({ endpoint, p256dh, auth }, { onConflict: "endpoint" });
  fail(error, "save push settings");
  return json(201, { ok: true }, setCookies);
}

// ---------- admin ----------
async function requireAdmin(req) {
  const u = await requireUser(req);
  const { data, error } = await u.db.rpc("is_admin");
  if (error || data !== true) throw new HttpError(403, "Admins only.");
  return u;
}

async function adminStats(req) {
  const { db, setCookies } = await requireAdmin(req);
  const { data, error } = await db.rpc("admin_stats");
  fail(error, "load stats");
  return json(200, { stats: data }, setCookies);
}

async function adminListOffers(req) {
  const { db, setCookies } = await requireAdmin(req);
  const { data, error } = await db.from("offers").select("*").order("merchant");
  fail(error, "load offers");
  return json(200, { offers: data.map(fromRow) }, setCookies);
}

function offerRow(b) {
  const merchant = str(b.merchant, 60), title = str(b.title, 120);
  if (!merchant || !title) throw new HttpError(400, "Merchant and title are required.");
  const num = (v, max, label) => {
    if (v === "" || v == null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `${label} must be a number between 0 and ${max}.`);
    return n;
  };
  const pct = num(b.pct, 100, "Discount %"), flat = num(b.flat, 1000000, "Flat discount");
  if (pct == null && flat == null) throw new HttpError(400, "Give either a discount % or a flat amount.");
  const network = b.network ? str(b.network, 10).toLowerCase() : null;
  if (network && !["visa", "mc", "amex", "rupay"].includes(network)) throw new HttpError(400, "Network must be visa, mc, amex or rupay.");
  const validUntil = b.validUntil ? str(b.validUntil, 10) : null;
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) throw new HttpError(400, "Valid-until must be a date.");
  return {
    merchant, title, code: str(b.code, 30) || null, issuer: str(b.issuer, 60) || null, network,
    pct, flat, max_discount: num(b.max, 1000000, "Max discount"), min_spend: num(b.minSpend, 10000000, "Minimum spend") || 0,
    valid_until: validUntil, active: b.active !== false, updated_at: new Date().toISOString(),
  };
}

async function adminCreateOffer(req) {
  const { db, setCookies } = await requireAdmin(req);
  const row = offerRow(await readJson(req));
  row.id = `${row.merchant.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
  const { data, error } = await db.from("offers").insert(row).select("*").single();
  fail(error, "save the offer");
  clearOffersCache();
  return json(201, { offer: fromRow(data) }, setCookies);
}

async function adminUpdateOffer(req, id) {
  const { db, setCookies } = await requireAdmin(req);
  const row = offerRow(await readJson(req));
  const { data, error } = await db.from("offers").update(row).eq("id", decodeURIComponent(id)).select("*");
  fail(error, "update the offer");
  if (!data.length) throw new HttpError(404, "Offer not found.");
  clearOffersCache();
  return json(200, { offer: fromRow(data[0]) }, setCookies);
}

async function adminDeleteOffer(req, id) {
  const { db, setCookies } = await requireAdmin(req);
  const { data, error } = await db.from("offers").delete().eq("id", decodeURIComponent(id)).select("id");
  fail(error, "delete the offer");
  if (!data.length) throw new HttpError(404, "Offer not found.");
  clearOffersCache();
  return json(200, { ok: true }, setCookies);
}

// ---------- router ----------
const routes = [
  ["GET", /^\/health$/, () => json(200, { ok: true })],
  ["GET", /^\/config$/, () => json(200, {
    accounts: accountsOn(), ai: !!env("ANTHROPIC_API_KEY"), flights: !!env("DUFFEL_ACCESS_TOKEN"),
    vapidPublicKey: env("VAPID_PUBLIC_KEY") || null, categories: CATEGORIES,
  })],
  ["GET", /^\/catalog$/, () => json(200, { cards: CATALOG })],
  ["GET", /^\/offers$/, async (req) => {
    const m = new URL(req.url).searchParams.get("merchant");
    const all = accountsOn() ? await loadOffers(sb()) : OFFERS;
    return json(200, { offers: m ? all.filter((o) => o.merchant.toLowerCase() === m.toLowerCase()) : all });
  }],
  // Card database for Compare Your Cards. Public, read-only, no personal data.
  ["GET", /^\/card-db$/, async (req) => {
    const sp = new URL(req.url).searchParams;
    const f = { q: str(sp.get("q"), 80), issuer: str(sp.get("issuer"), 40), network: str(sp.get("network"), 20), tag: str(sp.get("tag"), 30) };
    const { cards, source } = await loadCards(accountsOn() ? sb() : null);
    return json(200, { meta: cardMeta(source), cards: searchCards(cards, f) }, [["Cache-Control", "public, max-age=300"]]);
  }],
  ["GET", /^\/card-db\/([a-z0-9-]{3,40})$/, async (req, id) => {
    const { cards, source } = await loadCards(accountsOn() ? sb() : null);
    const card = cards.find((c) => c.id === id);
    if (!card) throw new HttpError(404, "Card not found.");
    return json(200, { meta: cardMeta(source), card });
  }],
  ["POST", /^\/auth\/signup$/, authSignup],
  ["POST", /^\/auth\/login$/, authLogin],
  ["POST", /^\/auth\/logout$/, authLogout],
  ["POST", /^\/auth\/password$/, authChangePassword],
  ["POST", /^\/auth\/forgot$/, authForgot],
  ["POST", /^\/auth\/reset$/, authReset],
  ["GET", /^\/auth\/google$/, authGoogle],
  ["GET", /^\/auth\/callback$/, authCallback],
  ["GET", /^\/admin\/stats$/, adminStats],
  ["GET", /^\/admin\/offers$/, adminListOffers],
  ["POST", /^\/admin\/offers$/, adminCreateOffer],
  ["PUT", /^\/admin\/offers\/([^/]+)$/, adminUpdateOffer],
  ["DELETE", /^\/admin\/offers\/([^/]+)$/, adminDeleteOffer],
  ["GET", /^\/me$/, getMe],
  ["PUT", /^\/me$/, putMe],
  ["POST", /^\/cards$/, addCard],
  ["DELETE", /^\/cards\/([^/]+)$/, deleteCard],
  ["GET", /^\/transactions$/, listTx],
  ["POST", /^\/transactions$/, addTx],
  ["POST", /^\/best-card$/, bestCard],
  ["POST", /^\/ai\/chat$/, aiChat],
  ["POST", /^\/flights\/search$/, flightSearch],
  ["GET", /^\/hotels\/search$/, hotelSearch],
  ["POST", /^\/push\/subscribe$/, pushSubscribe],
];

export default async (req) => {
  const path = new URL(req.url).pathname.replace(/^\/api/, "").replace(/\/$/, "") || "/";
  try {
    const match = routes.filter(([, re]) => re.test(path));
    if (!match.length) throw new HttpError(404, "Not found");
    const route = match.find(([m]) => m === req.method);
    if (!route) throw new HttpError(405, "Method not allowed");
    assertSameSiteWrite(req);
    const params = path.match(route[1]).slice(1);
    return await route[2](req, ...params);
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, { error: e.message }, e.status === 401 ? clearCookies() : undefined);
    console.error("api error", e);
    return json(500, { error: "Something went wrong." });
  }
};

export const config = { path: "/api/*" };
