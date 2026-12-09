// Swipit API — one Netlify Function serving everything under /api/*.
//
// Environment variables (set in Netlify → Project configuration → Environment variables):
//   SUPABASE_URL, SUPABASE_ANON_KEY      accounts, cards, transactions (required for login)
//   ANTHROPIC_API_KEY                     AI chat (optional)
//   DUFFEL_ACCESS_TOKEN                   live flight search + ticketing (optional)
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET  real flight booking payments (optional; rzp_test_… keys = test mode)
//   VAPID_PUBLIC_KEY                      push notifications (optional; private key is used by push-reminders)
//   AI_DAILY_LIMIT                        AI messages per user per day (default 30)
import { createClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { CATALOG, CATEGORIES, OFFERS, catalogById } from "../lib/catalog.mjs";
import { rankCards } from "../lib/engine.mjs";
import { loadOffers, clearOffersCache, fromRow } from "../lib/offers.mjs";
import { loadCards, searchCards, cardMeta } from "../lib/cardstore.mjs";
import { HttpError, assertSameSiteWrite, cookie, json, parseCookies, readJson, str } from "../lib/http.mjs";

const env = (k) => ((typeof Netlify !== "undefined" ? Netlify.env.get(k) : process.env[k]) || "").replace(/\x1b\[20[01]~/g, "").trim();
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
      offerId: o.id,
      source: j.data?.live_mode === false ? "mock" : rate === 1 ? "duffel" : "duffel-converted", // "mock" makes the page label test-mode fares as samples
    };
  }).filter((o) => o.price);
  return json(200, { offers });
}

// ---------- real flight booking: Razorpay payment, then the airline ticket through Duffel ----------
// Flow: start (check the live price, save a pending booking, open a Razorpay order) -> the customer pays
// in Razorpay Checkout -> confirm (check Razorpay's signature, capture the payment, book the ticket with
// Duffel, paid from the Duffel balance). If the airline booking fails, the payment is refunded automatically.
// Needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and DUFFEL_ACCESS_TOKEN. Test keys = test bookings, no real money.
// Safety lock: payments and tickets must be in the same mode. Razorpay test keys start "rzp_test_", live ones "rzp_live_";
// Duffel test tokens start "duffel_test_", live ones "duffel_live_". Mixing them could take real money for a sample
// ticket (live Razorpay + test Duffel) or issue a real ticket for fake money (test Razorpay + live Duffel),
// so booking stays switched off unless both are test or both are live.
const keyMode = (v, test, live) => (v.startsWith(test) ? "test" : v.startsWith(live) ? "live" : "");
const rzpMode = () => keyMode(env("RAZORPAY_KEY_ID"), "rzp_test_", "rzp_live_");
const duffelMode = () => keyMode(env("DUFFEL_ACCESS_TOKEN"), "duffel_test_", "duffel_live_");
const modesMatch = () => !!rzpMode() && rzpMode() === duffelMode();
const bookingOn = () => !!(env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET") && env("DUFFEL_ACCESS_TOKEN") && accountsOn() && modesMatch());

async function rzp(path, method = "GET", body) {
  const auth = Buffer.from(`${env("RAZORPAY_KEY_ID")}:${env("RAZORPAY_KEY_SECRET")}`).toString("base64");
  const r = await fetch(`https://api.razorpay.com/v1/${path}`, {
    method, headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("razorpay", method, path.split("/")[0], r.status, j.error?.code || "", j.error?.description || ""); const e = new HttpError(502, "The payment service had a problem. Please try again."); e.rzp = j.error; throw e; }
  return j;
}

async function duffel(path, method = "GET", body) {
  const r = await fetch(`https://api.duffel.com/air/${path}`, {
    method, headers: { Authorization: `Bearer ${env("DUFFEL_ACCESS_TOKEN")}`, "Duffel-Version": "v2", "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify({ data: body }) : undefined, signal: AbortSignal.timeout(25000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const er = (j.errors || [])[0] || {};
    console.error("duffel", method, path.split("/")[0], r.status, er.code || "", er.message || "");
    const e = new HttpError(r.status === 404 || er.code === "offer_no_longer_available" ? 410 : 502,
      r.status === 404 || /expired|no_longer|not_available/i.test(er.code || "") ? "This fare is no longer available. Please search again." : "The airline could not confirm this booking.");
    e.duffel = er; throw e;
  }
  return j.data;
}

const TITLES = ["mr", "ms", "mrs", "miss", "dr"];
const NAME_RE = /^[A-Za-z][A-Za-z' -]{0,39}$/;
function readPassengers(list, today) {
  if (!Array.isArray(list) || list.length < 1 || list.length > 9) throw new HttpError(400, "Add the travellers' details.");
  return list.map((p, i) => {
    const n = `Traveller ${i + 1}`;
    const title = str(p?.title, 5).toLowerCase(), gender = str(p?.gender, 1).toLowerCase();
    const given = str(p?.givenName, 40), family = str(p?.familyName, 40), born = str(p?.bornOn, 10);
    if (!TITLES.includes(title)) throw new HttpError(400, `${n}: choose a title.`);
    if (!["m", "f"].includes(gender)) throw new HttpError(400, `${n}: choose a gender.`);
    if (!NAME_RE.test(given) || !NAME_RE.test(family)) throw new HttpError(400, `${n}: enter the first and last name exactly as on the ID, in English letters.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(born) || born >= today || born < "1900-01-01") throw new HttpError(400, `${n}: enter a valid date of birth.`);
    return { title, gender, given_name: given, family_name: family, born_on: born };
  });
}
function readContact(c) {
  const email = str(c?.email, 254).toLowerCase();
  let phone = str(c?.phone, 20).replace(/[\s()-]/g, "");
  if (/^[6-9]\d{9}$/.test(phone)) phone = "+91" + phone; // a 10-digit Indian mobile number
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "Enter a valid email for the ticket.");
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new HttpError(400, "Enter a valid mobile number, with the country code (for example +91…).");
  return { email, phone };
}
const routeOf = (offer) => (offer.slices || []).map((sl) => `${sl.origin?.iata_code} → ${sl.destination?.iata_code}`).join(", ");
const itineraryOf = (order) => ({
  airline: order.owner?.name || "",
  slices: (order.slices || []).map((sl) => ({
    from: sl.origin?.iata_code, to: sl.destination?.iata_code,
    segments: (sl.segments || []).map((g) => ({ flight: `${g.marketing_carrier?.iata_code || ""}${g.marketing_carrier_flight_number || ""}`, from: g.origin?.iata_code, to: g.destination?.iata_code, departs: g.departing_at, arrives: g.arriving_at })),
  })),
  passengers: (order.passengers || []).map((p) => `${p.given_name} ${p.family_name}`),
  documents: (order.documents || []).map((d) => ({ type: d.type, number: d.unique_identifier })),
});
const bookingView = (b) => ({
  id: b.id, status: b.status, route: b.route, amountInr: Number(b.amount_inr), pnr: b.pnr || null,
  itinerary: b.itinerary || null, error: b.status === "failed" || b.status === "refunded" ? b.error : null, createdAt: b.created_at,
});

async function bookingStart(req) {
  if (!bookingOn()) throw new HttpError(503, "Online booking is not switched on yet.");
  const { db, user, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const offerId = str(b.offerId, 80);
  if (!/^off_[A-Za-z0-9]{6,70}$/.test(offerId)) throw new HttpError(400, "Pick a flight first.");
  const today = new Date().toISOString().slice(0, 10);
  const pax = readPassengers(b.passengers, today), contact = readContact(b.contact);

  const offer = await duffel(`offers/${offerId}?return_available_services=false`);
  if (offer.expires_at && new Date(offer.expires_at) < new Date(Date.now() + 60_000)) throw new HttpError(410, "This fare has just expired. Please search again.");
  if ((offer.passengers || []).length !== pax.length) throw new HttpError(400, `This fare is for ${(offer.passengers || []).length} traveller(s).`);
  if ((offer.live_mode === false ? "test" : "live") !== rzpMode()) throw new HttpError(503, "Online booking is paused for a moment. Please try again later.");
  const rate = TO_INR[offer.total_currency];
  if (!rate) throw new HttpError(400, "This fare's currency can't be paid in rupees yet. Please pick another flight.");
  const amountInr = Math.ceil(Number(offer.total_amount) * rate);
  if (!(amountInr > 0) || amountInr > 5_000_000) throw new HttpError(400, "This fare can't be booked online.");

  const { data: row, error } = await db.from("flight_bookings").insert({
    offer_id: offerId, route: routeOf(offer), amount_inr: amountInr,
    offer_amount: Number(offer.total_amount), offer_currency: offer.total_currency, passengers: pax, contact,
  }).select("id").single();
  fail(error, "start the booking");

  const order = await rzp("orders", "POST", {
    amount: amountInr * 100, currency: "INR", receipt: row.id,
    notes: { booking_id: row.id, offer_id: offerId, user_id: user.id }, // read back on confirm; can't be changed by the browser
  });
  const { error: e2 } = await db.from("flight_bookings").update({ razorpay_order_id: order.id, updated_at: new Date().toISOString() }).eq("id", row.id);
  fail(e2, "start the booking");
  return json(200, {
    bookingId: row.id, keyId: env("RAZORPAY_KEY_ID"), orderId: order.id, amount: order.amount, currency: order.currency,
    amountInr, route: routeOf(offer), airline: offer.owner?.name || "", testMode: offer.live_mode === false || env("RAZORPAY_KEY_ID").startsWith("rzp_test_"),
  }, setCookies);
}

function signatureOk(orderId, paymentId, sig) {
  const want = createHmac("sha256", env("RAZORPAY_KEY_SECRET")).update(`${orderId}|${paymentId}`).digest("hex");
  const a = Buffer.from(want), b = Buffer.from(String(sig || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Takes a paid Razorpay payment through to a ticket (or a refund). Safe to call more than once.
async function finishBooking(db, row, paymentId) {
  if (row.status !== "pending") return row;
  const order = await rzp(`orders/${row.razorpay_order_id}`);
  const pay = await rzp(`payments/${paymentId}`);
  if (order.notes?.booking_id !== row.id || pay.order_id !== order.id || pay.amount !== order.amount || pay.currency !== "INR"
      || !["authorized", "captured"].includes(pay.status)) throw new HttpError(400, "This payment doesn't match the booking.");
  // claim the booking, so two requests can never book it twice
  const { data: claimed } = await db.from("flight_bookings")
    .update({ status: "paid", razorpay_payment_id: pay.id, updated_at: new Date().toISOString() })
    .eq("id", row.id).eq("status", "pending").select("*");
  if (!claimed?.length) { const { data: now } = await db.from("flight_bookings").select("*").eq("id", row.id).single(); return now || row; }
  if (pay.status === "authorized") await rzp(`payments/${pay.id}/capture`, "POST", { amount: pay.amount, currency: "INR" });

  const offerId = order.notes.offer_id; // from Razorpay, not from the browser
  const refund = async (why) => {
    let note = why;
    try { await rzp(`payments/${pay.id}/refund`, "POST", { speed: "normal", notes: { booking_id: row.id, reason: why.slice(0, 200) } }); note += " Your payment has been refunded in full (it usually reaches your account in 5–7 working days)."; }
    catch { note += " We could not refund automatically. Please contact support — your money is safe and will be refunded."; }
    const { data } = await db.from("flight_bookings").update({ status: note.includes("refunded in full") ? "refunded" : "failed", error: note.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", row.id).select("*").single();
    return data;
  };
  try {
    const offer = await duffel(`offers/${offerId}?return_available_services=false`);
    if (Number(offer.total_amount) !== Number(row.offer_amount) || offer.total_currency !== row.offer_currency)
      return await refund("The airline changed the fare while you were paying.");
    const contact = row.contact || {};
    const passengers = (offer.passengers || []).map((op, i) => ({ id: op.id, ...row.passengers[i], email: contact.email, phone_number: contact.phone }));
    const o = await duffel("orders", "POST", {
      type: "instant", selected_offers: [offerId], passengers,
      payments: [{ type: "balance", currency: offer.total_currency, amount: offer.total_amount }],
      metadata: { swipit_booking: row.id },
    });
    const { data } = await db.from("flight_bookings").update({
      status: "ticketed", duffel_order_id: o.id, pnr: o.booking_reference, itinerary: itineraryOf(o), error: null, updated_at: new Date().toISOString(),
    }).eq("id", row.id).select("*").single();
    return data;
  } catch (e) {
    console.error("booking failed", row.id, e.message);
    return await refund(e.status === 410 ? "This fare sold out while you were paying." : "The airline could not confirm this booking.");
  }
}

async function bookingConfirm(req) {
  if (!bookingOn()) throw new HttpError(503, "Online booking is not switched on yet.");
  const { db, setCookies } = await requireUser(req);
  const b = await readJson(req);
  const id = str(b.bookingId, 40), orderId = str(b.razorpay_order_id, 40), paymentId = str(b.razorpay_payment_id, 40);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^order_\w+$/.test(orderId) || !/^pay_\w+$/.test(paymentId)) throw new HttpError(400, "Missing payment details.");
  if (!signatureOk(orderId, paymentId, b.razorpay_signature)) throw new HttpError(400, "The payment could not be verified.");
  const { data: row, error } = await db.from("flight_bookings").select("*").eq("id", id).single();
  if (error || !row || row.razorpay_order_id !== orderId) throw new HttpError(404, "Booking not found.");
  return json(200, { booking: bookingView(await finishBooking(db, row, paymentId)) }, setCookies);
}

async function bookingList(req) {
  const { db, setCookies } = await requireUser(req);
  const { data, error } = await db.from("flight_bookings").select("*").order("created_at", { ascending: false }).limit(50);
  fail(error, "load your bookings");
  // If someone paid but closed the page before the ticket was booked, finish it now.
  if (bookingOn()) for (const row of data.filter((r) => r.status === "pending" && r.razorpay_order_id && Date.now() - new Date(r.created_at) < 6 * 3600e3).slice(0, 3)) {
    try {
      const pays = await rzp(`orders/${row.razorpay_order_id}/payments`);
      const p = (pays.items || []).find((x) => ["authorized", "captured"].includes(x.status));
      if (p) Object.assign(row, await finishBooking(db, row, p.id));
    } catch (e) { console.error("resume booking", row.id, e.message); }
  }
  return json(200, { bookings: data.filter((r) => r.status !== "pending" || r.razorpay_payment_id).map(bookingView) }, setCookies);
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
    accounts: accountsOn(), ai: !!env("ANTHROPIC_API_KEY"), flights: !!env("DUFFEL_ACCESS_TOKEN"), booking: bookingOn(), ...(bookingOn() ? {} : { bookingSetup: { payments: rzpMode() || "not recognised", tickets: duffelMode() || "not recognised" } }),
    vapidPublicKey: env("VAPID_PUBLIC_KEY") || null, categories: CATEGORIES,
  })],
  // Setup check for the booking keys: says only whether they look right and whether Razorpay accepts them, never the keys.
  ["GET", /^\/booking-check$/, async () => {
    const idOk = /^rzp_(test|live)_[A-Za-z0-9]{14}$/.test(env("RAZORPAY_KEY_ID"));
    let accepted = false;
    if (env("RAZORPAY_KEY_ID") && env("RAZORPAY_KEY_SECRET")) { try { await rzp("orders?count=1"); accepted = true; } catch {} }
    return json(200, { payments: rzpMode() || "not recognised", tickets: duffelMode() || "not recognised", keyIdLooksRight: idOk, razorpayAcceptsKeys: accepted });
  }],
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
  ["POST", /^\/bookings\/start$/, bookingStart],
  ["POST", /^\/bookings\/confirm$/, bookingConfirm],
  ["GET", /^\/bookings$/, bookingList],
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
