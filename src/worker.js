// Tablet return site + "last scanned location" prototype.
//
// This file handles four addresses. Everything else is a plain static file
// from the /public folder (the location pages, styles.css, found.js, 404 page).
//
//   GET  /found?id=SEW01   Public. Where the tablet belongs, plus a button to
//                          report where it was found.
//   POST /api/report       Public. Saves ONE location reading for a known tablet.
//                          Nobody can read reports back through this address.
//   GET  /admin            Password-protected. Latest report for each tablet.
//   GET  /admin/history    Password-protected. Every report (?tablet=SEW01 to filter).
//
// Privacy: nothing here stores or logs names, email addresses, IP addresses,
// cookies, browser details or device identifiers.

import { TABLETS } from "./tablets.js";

const MAX_BODY_BYTES = 1000;
const MAX_ACCURACY_METRES = 100000; // readings vaguer than 100 km are not stored
const REPORTS_PER_TABLET_PER_MINUTE = 5; // simple protection against flooding
const HISTORY_LIMIT = 500;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/found") return foundPage(url);
    if (path === "/api/report") return saveReport(request, env, url);
    if (path === "/admin" || path === "/admin/history") return adminPage(request, env, url, path);

    // Anything else: a static file, or the 404 page.
    return env.ASSETS.fetch(request);
  },
};

// ---------------------------------------------------------------------------
// Public page: /found?id=SEW01
// ---------------------------------------------------------------------------

function foundPage(url) {
  const id = knownTabletId(url.searchParams.get("id"));
  if (!id) return htmlResponse(notRecognisedHtml(), 404, PUBLIC_HEADERS);
  return htmlResponse(foundHtml(id, TABLETS[id]), 200, PUBLIC_HEADERS);
}

// Returns the tablet ID in capitals if it is on the list, otherwise null.
function knownTabletId(value) {
  const id = String(value ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{2,20}$/.test(id) && Object.hasOwn(TABLETS, id) ? id : null;
}

// ---------------------------------------------------------------------------
// Public API: POST /api/report
// Body: {"tablet_id":"SEW01","latitude":54.1,"longitude":-7.2,"accuracy":12}
// The server adds the home location and the time itself.
// ---------------------------------------------------------------------------

async function saveReport(request, env, url) {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405, { Allow: "POST" });
  }
  // Only accept reports sent by our own /found page.
  if (request.headers.get("Origin") !== url.origin) {
    return jsonResponse({ error: "The report couldn't be sent." }, 403);
  }
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) {
    return jsonResponse({ error: "The report couldn't be sent." }, 415);
  }

  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) {
    return jsonResponse({ error: "The report couldn't be sent." }, 413);
  }
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return jsonResponse({ error: "The report couldn't be sent." }, 400);
  }
  if (!body || typeof body !== "object") {
    return jsonResponse({ error: "The report couldn't be sent." }, 400);
  }

  const tabletId = knownTabletId(body.tablet_id);
  if (!tabletId) {
    return jsonResponse({ error: "This tablet isn't recognised." }, 400);
  }

  const { latitude, longitude, accuracy } = body;
  const validLocation =
    isNumber(latitude) && latitude >= -90 && latitude <= 90 &&
    isNumber(longitude) && longitude >= -180 && longitude <= 180 &&
    !(latitude === 0 && longitude === 0);
  if (!validLocation || !isNumber(accuracy) || accuracy <= 0) {
    return jsonResponse({ error: "The location reading wasn't valid." }, 400);
  }
  if (accuracy > MAX_ACCURACY_METRES) {
    return jsonResponse({ error: "Your phone's location was too imprecise to record." }, 422);
  }

  const oneMinuteAgo = new Date(Date.now() - 60_000).toISOString();
  const recent = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM scan_reports WHERE tablet_id = ? AND scanned_at > ?")
    .bind(tabletId, oneMinuteAgo)
    .first("n");
  if (recent >= REPORTS_PER_TABLET_PER_MINUTE) {
    return jsonResponse(
      { error: "This tablet was reported several times just now. Please wait a minute and try again." },
      429,
    );
  }

  const accuracyMetres = Math.round(accuracy * 10) / 10;
  await env.DB
    .prepare(
      `INSERT INTO scan_reports (tablet_id, home_location, latitude, longitude, accuracy_metres, scanned_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      tabletId,
      TABLETS[tabletId],
      round(latitude, 6),
      round(longitude, 6),
      accuracyMetres,
      new Date().toISOString(),
    )
    .run();

  return jsonResponse({ ok: true, accuracy_metres: accuracyMetres }, 201);
}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function round(value, places) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

// ---------------------------------------------------------------------------
// Admin pages: /admin and /admin/history (password-protected)
// ---------------------------------------------------------------------------

async function adminPage(request, env, url, path) {
  if (!env.ADMIN_PASSWORD) {
    return textResponse("The admin password has not been set yet. See README, step 5.", 503);
  }
  if (!(await passwordMatches(request, env.ADMIN_PASSWORD))) {
    return textResponse("Password required.", 401, {
      "WWW-Authenticate": 'Basic realm="Tablet scan reports", charset="UTF-8"',
    });
  }
  if (request.method !== "GET") {
    return textResponse("Method not allowed.", 405, { Allow: "GET" });
  }

  const html = path === "/admin" ? await latestHtml(env) : await historyHtml(env, url);
  return htmlResponse(html, 200, ADMIN_HEADERS);
}

// Checks the browser's username/password prompt (HTTP Basic auth).
// Any username works; only the password is checked.
async function passwordMatches(request, expected) {
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Basic ")) return false;
  let decoded;
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6)), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  const password = decoded.slice(decoded.indexOf(":") + 1);
  return sameText(password, expected);
}

// Compares two strings in constant time, so the check doesn't leak timing hints.
async function sameText(a, b) {
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(hashA);
  const y = new Uint8Array(hashB);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i] ^ y[i];
  return difference === 0;
}

async function latestHtml(env) {
  const { results } = await env.DB
    .prepare(
      `SELECT r.*
         FROM scan_reports r
         JOIN (SELECT tablet_id, MAX(id) AS latest_id FROM scan_reports GROUP BY tablet_id) latest
           ON r.id = latest.latest_id
        ORDER BY r.id DESC`,
    )
    .all();

  const scanned = new Set(results.map((r) => r.tablet_id));
  const rows = results.map(
    (r) => `<tr>
          <td><a href="/admin/history?tablet=${encodeURIComponent(r.tablet_id)}">${esc(r.tablet_id)}</a></td>
          <td>${esc(r.home_location)}</td>
          <td>${esc(formatTime(r.scanned_at))}</td>
          <td>${esc(formatAccuracy(r.accuracy_metres))}</td>
          <td>${mapLink(r)}</td>
        </tr>`,
  );
  for (const [id, home] of Object.entries(TABLETS)) {
    if (!scanned.has(id)) {
      rows.push(`<tr class="muted">
          <td>${esc(id)}</td>
          <td>${esc(home)}</td>
          <td>Not scanned yet</td>
          <td>&ndash;</td>
          <td>&ndash;</td>
        </tr>`);
    }
  }

  return adminHtml(
    "Last scanned location",
    table(["Tablet ID", "Home Location", "Last Scanned", "Accuracy", "Location"], rows),
  );
}

async function historyHtml(env, url) {
  const requested = (url.searchParams.get("tablet") || "").trim().toUpperCase();
  const filter = /^[A-Z0-9]{2,20}$/.test(requested) ? requested : "";
  const statement = filter
    ? env.DB.prepare("SELECT * FROM scan_reports WHERE tablet_id = ? ORDER BY id DESC LIMIT ?").bind(filter, HISTORY_LIMIT)
    : env.DB.prepare("SELECT * FROM scan_reports ORDER BY id DESC LIMIT ?").bind(HISTORY_LIMIT);
  const { results } = await statement.all();

  const rows = results.map(
    (r) => `<tr>
          <td>${esc(formatTime(r.scanned_at, true))}</td>
          <td><a href="/admin/history?tablet=${encodeURIComponent(r.tablet_id)}">${esc(r.tablet_id)}</a></td>
          <td>${esc(r.home_location)}</td>
          <td>${esc(formatAccuracy(r.accuracy_metres))}</td>
          <td>${esc(r.latitude.toFixed(6))}, ${esc(r.longitude.toFixed(6))}</td>
          <td>${mapLink(r)}</td>
        </tr>`,
  );
  if (rows.length === 0) {
    rows.push(`<tr class="muted"><td colspan="6">No reports yet.</td></tr>`);
  }

  const title = filter ? `All reports for ${filter}` : "All reports";
  return adminHtml(
    title,
    table(["Scanned", "Tablet ID", "Home Location", "Accuracy", "Coordinates", "Location"], rows),
  );
}

function adminHtml(title, content) {
  return page(
    title,
    `  <main class="admin">
    <h1>${esc(title)}</h1>
    <p class="admin-note">Each location is where the scanning phone said it was when the report was sent, within the accuracy shown. It is approximate: it does not identify a room or department, and the tablet may have moved since.</p>
    <p class="admin-links"><a href="/admin">Last scanned</a> &middot; <a href="/admin/history">All reports</a></p>
${content}
  </main>`,
    { bodyClass: "admin-page" },
  );
}

function table(headings, rows) {
  return `    <div class="table-wrap">
      <table>
        <thead><tr>${headings.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
        <tbody>
        ${rows.join("\n        ")}
        </tbody>
      </table>
    </div>`;
}

const TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const TIME_WITH_SECONDS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function formatTime(iso, withSeconds = false) {
  return (withSeconds ? TIME_WITH_SECONDS : TIME).format(new Date(iso)).replace(",", "");
}

function formatAccuracy(metres) {
  return `±${Math.max(1, Math.round(metres))}m`;
}

function mapLink(r) {
  const href = `https://www.google.com/maps/search/?api=1&query=${r.latitude},${r.longitude}`;
  return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">View map</a>`;
}

// ---------------------------------------------------------------------------
// HTML for the public pages. Same design and stylesheet as the location pages.
// ---------------------------------------------------------------------------

const PIN = `<div class="icon">
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path fill="currentColor" fill-rule="evenodd" d="M12 2a7.5 7.5 0 0 0-7.5 7.5c0 5.4 6.6 11.9 6.9 12.2a.85.85 0 0 0 1.2 0c.3-.3 6.9-6.8 6.9-12.2A7.5 7.5 0 0 0 12 2Zm0 10.5a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z"/>
      </svg>
    </div>`;

function foundHtml(id, home) {
  return page(
    `This device belongs in ${home}`,
    `  <main class="card" data-tablet-id="${esc(id)}" data-home="${esc(home)}">
    ${PIN}

    <h1>
      <span class="label">This device belongs in</span>
      <span class="location">${esc(home)}</span>
    </h1>
    <p class="tablet-id">Tablet ${esc(id)}</p>

    <p class="message">If you have found this device outside of this area, please return it to the location shown above.</p>

    <!-- Shown by found.js. Without JavaScript the page still says where the tablet belongs. -->
    <div class="report" id="report" hidden>
      <p class="question">Has this tablet been found somewhere it shouldn't be?</p>
      <button type="button" class="button" id="report-button">Report where I found it</button>
      <p class="note">Shares this phone's location once. We don't record who you are.</p>
    </div>
    <div class="status" id="status" role="status" aria-live="polite"></div>

    <p class="thanks">Thank you for helping us keep our equipment where it belongs.</p>
  </main>`,
    { script: "/found.js" },
  );
}

function notRecognisedHtml() {
  return page(
    "Tag not recognised",
    `  <main class="card">
    ${PIN}

    <h1>
      <span class="label">Tag not recognised</span>
    </h1>

    <p class="message">This tag doesn't match a tablet on our list. If you have found a company device, please hand it to a supervisor.</p>
    <p class="thanks">Thank you for helping us keep our equipment where it belongs.</p>
  </main>`,
  );
}

function page(title, body, { script = "", bodyClass = "" } = {}) {
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#166534">
  <link rel="stylesheet" href="/styles.css">${script ? `\n  <script src="${script}" defer></script>` : ""}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ""}>
${body}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const PUBLIC_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Permissions-Policy": "geolocation=(self)",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
};

const ADMIN_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
  "Cache-Control": "no-store",
};

function htmlResponse(html, status, headers) {
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });
}

function jsonResponse(data, status, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function textResponse(text, status, headers = {}) {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
