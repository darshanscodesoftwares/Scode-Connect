import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createAuth } from "../backend/auth.js";

test("login protects workspace and logout invalidates the session", async (t) => {
  const auth = createAuth("team@example.com", "a strong password", true);
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/api/auth/")) return auth.handle(req, res, req.url);
    res.writeHead(auth.authorized(req) ? 200 : 401).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (path, data, cookie) => fetch(base + path, { method: "POST", headers: { origin: base, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(data) });
  assert.equal((await fetch(base + "/api/workspace")).status, 401);
  assert.equal((await post("/api/auth/login", { email: "team@example.com", password: "wrong" })).status, 401);
  const login = await post("/api/auth/login", { email: "TEAM@example.com", password: "a strong password" });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly; SameSite=Strict/);
  assert.match(setCookie, /Secure/);
  const cookie = setCookie.split(";")[0];
  assert.equal((await fetch(base + "/api/workspace", { headers: { cookie } })).status, 200);
  assert.equal((await post("/api/auth/logout", {}, cookie)).status, 200);
  assert.equal((await fetch(base + "/api/workspace", { headers: { cookie } })).status, 401);
});
