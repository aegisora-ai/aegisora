"use strict";
// Minimal Gmail REST client for the live demo. No dependencies, Node 18+.
// Argument shapes (to/cc/subject/body, query/maxResults) match gmailConnector.
const fs = require("node:fs");
const path = require("node:path");

const TOKEN_FILE = path.join(__dirname, ".gmail-token.json");
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const SUMMARY_HEADERS =
  "metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date";
const MESSAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;

function rec(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function loadTokens(tokenFile) {
  if (process.env.GMAIL_ACCESS_TOKEN) {
    return { access_token: process.env.GMAIL_ACCESS_TOKEN };
  }
  return JSON.parse(fs.readFileSync(tokenFile, "utf8"));
}

async function defaultAccessToken(doFetch, tokenFile) {
  const t = rec(loadTokens(tokenFile));
  if (
    typeof t.access_token === "string" &&
    t.access_token.length > 0 &&
    (!t.expires_at || t.expires_at > Date.now() + 60000)
  ) {
    return t.access_token;
  }
  if (!t.refresh_token) {
    throw new Error("Gmail token expired. Run gmail-oauth.cjs again.");
  }
  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    refresh_token: String(t.refresh_token),
    grant_type: "refresh_token",
  });
  if (process.env.GOOGLE_CLIENT_SECRET) {
    body.set("client_secret", process.env.GOOGLE_CLIENT_SECRET);
  }
  const res = await doFetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const j = rec(await res.json().catch(() => ({})));
  if (!res.ok) {
    throw new Error("Token refresh failed: " + (j.error || res.status));
  }
  if (typeof j.access_token !== "string" || j.access_token.length === 0) {
    throw new Error("Token refresh returned no access_token.");
  }
  const expiresInSec =
    typeof j.expires_in === "number" && Number.isFinite(j.expires_in) && j.expires_in > 0
      ? j.expires_in
      : 3600;
  const next = {
    ...t,
    access_token: j.access_token,
    expires_at: Date.now() + expiresInSec * 1000,
  };
  fs.writeFileSync(tokenFile, JSON.stringify(next), { mode: 0o600 });
  return next.access_token;
}

function headerValue(v) {
  const s = String(v);
  if (/[\r\n]/.test(s)) throw new Error("Invalid header value.");
  return s;
}

function list(x) {
  if (x === undefined || x === null) return [];
  return (Array.isArray(x) ? x : [x]).map(headerValue);
}

function wrap76(s) {
  return s.replace(/(.{76})/g, "$1\r\n");
}

function fromBase64Url(data) {
  return Buffer.from(
    String(data).replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
}

function splitAddressList(raw) {
  const out = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && inQuotes) {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === "," && !inQuotes) {
      const trimmed = current.trim();
      if (trimmed) out.push(trimmed);
      current = "";
      continue;
    }
    current += ch;
  }
  const tail = current.trim();
  if (tail) out.push(tail);
  return out;
}

function headerMap(headers) {
  const map = new Map();
  if (!Array.isArray(headers)) return map;
  for (const h of headers) {
    const r = rec(h);
    if (typeof r.name === "string" && typeof r.value === "string") {
      map.set(r.name.toLowerCase(), r.value);
    }
  }
  return map;
}

function toSummary(raw) {
  const r = rec(raw);
  if (typeof r.id !== "string" || !r.id.trim()) {
    throw new Error("Unexpected Gmail API response.");
  }
  const h = headerMap(rec(r.payload).headers);
  const from = h.get("from");
  const to = h.get("to");
  const subject = h.get("subject");
  const date = h.get("date");
  return {
    id: r.id,
    ...(typeof r.threadId === "string" ? { threadId: r.threadId } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to: splitAddressList(to) } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(typeof r.snippet === "string" ? { snippet: r.snippet } : {}),
    ...(date !== undefined ? { date } : {}),
  };
}

function normalizeMimeType(value) {
  if (typeof value !== "string") return "";
  return value.split(";")[0].trim().toLowerCase();
}

function isAttachmentPart(part) {
  if (typeof part.filename === "string" && part.filename.trim().length > 0) {
    return true;
  }
  const disposition = headerMap(part.headers).get("content-disposition");
  return typeof disposition === "string" && /^attachment\b/i.test(disposition.trim());
}

function findPlainText(part, depth) {
  if (depth > 8) return undefined;
  const p = rec(part);
  if (isAttachmentPart(p)) return undefined;
  const body = rec(p.body);
  if (normalizeMimeType(p.mimeType) === "text/plain" && typeof body.data === "string") {
    return fromBase64Url(body.data);
  }
  if (Array.isArray(p.parts)) {
    for (const child of p.parts) {
      const found = findPlainText(child, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function resolveMaxResults(rawMax) {
  if (rawMax === undefined) return 10;
  if (typeof rawMax !== "number" || !Number.isInteger(rawMax) || rawMax < 1 || rawMax > 50) {
    throw new Error("maxResults must be an integer between 1 and 50.");
  }
  return rawMax;
}

function createGmailRest(options) {
  const opts = rec(options);
  const doFetch = typeof opts.fetch === "function" ? opts.fetch : fetch;
  const tokenFile = typeof opts.tokenFile === "string" ? opts.tokenFile : TOKEN_FILE;
  const getToken =
    typeof opts.getAccessToken === "function"
      ? opts.getAccessToken
      : () => defaultAccessToken(doFetch, tokenFile);

  async function call(pathname, init) {
    const token = await getToken();
    if (typeof token !== "string" || token.length === 0 || /\s/.test(token)) {
      throw new Error("Invalid Gmail access token.");
    }
    const res = await doFetch(API + pathname, {
      ...(init || {}),
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json",
        ...((init && init.body !== undefined) ? { "Content-Type": "application/json" } : {}),
      },
    });
    const j = rec(await res.json().catch(() => ({})));
    if (!res.ok) {
      throw new Error("Gmail API request failed with status " + res.status + ".");
    }
    return j;
  }

  return {
    async searchMessages(args) {
      const isStringArg = typeof args === "string";
      if (!isStringArg && args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) {
        throw new Error("searchMessages query must be a string or object.");
      }
      const q = isStringArg ? args.trim() : typeof (args && args.query) === "string" ? args.query.trim() : "";
      const max = resolveMaxResults(isStringArg ? undefined : args && args.maxResults);
      const qs = "maxResults=" + max + (q ? "&q=" + encodeURIComponent(q) : "");
      const j = await call("/messages?" + qs);
      const ids = (Array.isArray(j.messages) ? j.messages : [])
        .map((m) => rec(m).id)
        .filter((id) => typeof id === "string" && MESSAGE_ID.test(id))
        .slice(0, max);
      return Promise.all(
        ids.map(async (id) =>
          toSummary(await call("/messages/" + encodeURIComponent(id) + "?format=metadata&" + SUMMARY_HEADERS)),
        ),
      );
    },
    async getMessage(id) {
      if (typeof id !== "string" || !MESSAGE_ID.test(id)) {
        throw new Error("Invalid message id.");
      }
      const raw = await call("/messages/" + encodeURIComponent(id) + "?format=full");
      const body = findPlainText(rec(raw).payload, 0);
      return {
        ...toSummary(raw),
        ...(body !== undefined ? { body } : {}),
      };
    },
    async sendMessage(msg) {
      const to = list(msg && msg.to).map((s) => s.trim()).filter(Boolean);
      if (to.length === 0) throw new Error("At least one recipient is required.");
      const cc = list(msg && msg.cc).map((s) => s.trim()).filter(Boolean);
      const subject = headerValue((msg && msg.subject) || "");
      const body = String((msg && msg.body) || "");
      const lines = [
        "To: " + to.join(", "),
        ...(cc.length ? ["Cc: " + cc.join(", ")] : []),
        "Subject: =?UTF-8?B?" + Buffer.from(subject, "utf8").toString("base64") + "?=",
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        wrap76(Buffer.from(body, "utf8").toString("base64")),
      ];
      const raw = Buffer.from(lines.join("\r\n"), "utf8").toString("base64url");
      const j = await call("/messages/send", { method: "POST", body: JSON.stringify({ raw }) });
      if (typeof j.id !== "string" || !j.id.trim()) {
        throw new Error("Unexpected Gmail API response.");
      }
      return {
        id: j.id,
        ...(typeof j.threadId === "string" ? { threadId: j.threadId } : {}),
      };
    },
  };
}

module.exports = { createGmailRest };
