import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// Sessions are deliberately kept on the server and expire after 12 hours.
export function createAuth(email, password, secureCookie = false) {
  const configured = Boolean(email && password);
  const sessions = new Map();
  const attempts = new Map();
  const cookie = (token, maxAge) => `scode_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie ? "; Secure" : ""}`;
  const digest = (value) => createHash("sha256").update(value).digest();
  function authorized(req) {
    const token = (req.headers.cookie || "").split(";").map((v) => v.trim()).find((v) => v.startsWith("scode_session="))?.slice(14);
    const expires = sessions.get(token);
    if (!expires || expires <= Date.now()) { sessions.delete(token); return false; }
    return true;
  }
  function reply(res, status, body, extra = {}) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra });
    res.end(JSON.stringify(body));
  }
  async function handle(req, res, path) {
    if (path === "/api/auth/session" && req.method === "GET") return reply(res, 200, { configured, authenticated: authorized(req) });
    if (!["/api/auth/login", "/api/auth/logout"].includes(path) || req.method !== "POST") return false;
    if (!req.headers.origin || new URL(req.headers.origin).host !== req.headers.host || !req.headers["content-type"]?.startsWith("application/json")) return reply(res, 403, { error: "Invalid request." });
    if (path.endsWith("logout")) {
      const token = (req.headers.cookie || "").split(";").map((v) => v.trim()).find((v) => v.startsWith("scode_session="))?.slice(14);
      sessions.delete(token);
      return reply(res, 200, { ok: true }, { "Set-Cookie": cookie("", 0) });
    }
    if (!configured) return reply(res, 503, { error: "Sign-in is not configured on the server." });
    const key = req.socket.remoteAddress;
    const now = Date.now();
    const recent = (attempts.get(key) || []).filter((time) => time > now - 15 * 60 * 1000);
    if (recent.length >= 10) return reply(res, 429, { error: "Too many attempts. Try again later." });
    let body = "";
    for await (const chunk of req) { body += chunk; if (body.length > 4096) return reply(res, 413, { error: "Request too large." }); }
    let data;
    try { data = JSON.parse(body); } catch { return reply(res, 400, { error: "Invalid request." }); }
    const valid = timingSafeEqual(digest(String(data.email || "").trim().toLowerCase()), digest(email.trim().toLowerCase())) & timingSafeEqual(digest(String(data.password || "")), digest(password));
    if (!valid) { recent.push(now); attempts.set(key, recent); return reply(res, 401, { error: "Incorrect email or password." }); }
    attempts.delete(key);
    for (const [token, expiry] of sessions) if (expiry <= now) sessions.delete(token);
    const token = randomBytes(32).toString("hex");
    sessions.set(token, now + 12 * 60 * 60 * 1000);
    return reply(res, 200, { ok: true }, { "Set-Cookie": cookie(token, 12 * 60 * 60) });
  }
  return { authorized, handle };
}
