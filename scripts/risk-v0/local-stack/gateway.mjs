#!/usr/bin/env node
// 로컬 시험 전용 「작은 Supabase」 게이트웨이 — 운영에 쓰지 않는다. 앱 코드에는 시험용 우회를 넣지 않고, 이 게이트웨이가
// Supabase 의 세 입구만 흉내 낸다:
//   /rest/v1/*     → PostgREST 로 그대로 넘긴다(JWT 는 PostgREST 가 검사, service_role·authenticated 역할 전환 + RLS)
//   /auth/v1/*     → 합성 사용자 비밀번호 로그인·토큰 확인(user)·로그아웃
//   /storage/v1/*  → 서명 업로드·다운로드 URL(storage-js 의 createSignedUploadUrl·createSignedUrl 과 같은 모양), 디스크 저장
// 환경: GATEWAY_PORT · POSTGREST_URL · JWT_SECRET · STORAGE_DIR · USERS_JSON(파일) · BUCKET
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

const PORT = Number(process.env.GATEWAY_PORT || 54331);
const POSTGREST = process.env.POSTGREST_URL || "http://127.0.0.1:54330";
const SECRET = process.env.JWT_SECRET;
const STORAGE_DIR = process.env.STORAGE_DIR;
const BUCKET = process.env.BUCKET || "ra-files";
const USERS = JSON.parse(readFileSync(process.env.USERS_JSON, "utf8"));
if (!SECRET || SECRET.length < 32 || !STORAGE_DIR) {
  console.error("JWT_SECRET(32자 이상)·STORAGE_DIR 필요");
  process.exit(2);
}

const b64 = (value) => Buffer.from(value).toString("base64url");
export function signJwt(payload, secret = SECRET) {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify(payload));
  const sig = createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
function verifyJwt(token) {
  const [head, body, sig] = String(token || "").split(".");
  if (!head || !body || !sig) return null;
  const want = createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  if (want.length !== sig.length || !timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}
const bearer = (req) => (req.headers.authorization || "").replace(/^Bearer\s+/iu, "");

function cors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD");
  res.setHeader("access-control-allow-headers", "authorization,apikey,content-type,x-client-info,x-upsert,prefer,range,accept-profile,content-profile,x-supabase-api-version");
  res.setHeader("access-control-expose-headers", "content-range,content-disposition");
}
function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function userToken(user) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + 3600 });
}
function session(user) {
  const access = userToken(user);
  const now = Math.floor(Date.now() / 1000);
  return { access_token: access, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: `refresh-${user.id}`, user: userJson(user) };
}
function userJson(user) {
  return { id: user.id, aud: "authenticated", role: "authenticated", email: user.email, app_metadata: { provider: "email" }, user_metadata: {}, created_at: "2026-11-23T00:00:00Z" };
}

// ── 저장소 ──
function objectFile(path) {
  const clean = normalize(path).replace(/^([/\\])+/u, "");
  if (clean.includes("..")) throw new Error("bad path");
  return join(STORAGE_DIR, clean);
}
function storageToken(kind, bucketPath, seconds) {
  return signJwt({ kind, path: bucketPath, exp: Math.floor(Date.now() / 1000) + seconds });
}
function isServiceRole(req) {
  const claims = verifyJwt(bearer(req));
  return claims?.role === "service_role";
}

async function handleStorage(req, res, url) {
  const rest = url.pathname.slice("/storage/v1".length);
  let m;
  if (req.method === "POST" && (m = /^\/object\/upload\/sign\/(.+)$/u.exec(rest))) {
    if (!isServiceRole(req)) return json(res, 403, { statusCode: "403", error: "Unauthorized", message: "service_role 필요" });
    const bucketPath = decodeURIComponent(m[1]);
    return json(res, 200, { url: `/object/upload/sign/${m[1]}?token=${storageToken("upload", bucketPath, 7200)}` });
  }
  if (req.method === "PUT" && (m = /^\/object\/upload\/sign\/(.+)$/u.exec(rest))) {
    const bucketPath = decodeURIComponent(m[1]);
    const claims = verifyJwt(url.searchParams.get("token"));
    if (!claims || claims.kind !== "upload" || claims.path !== bucketPath) return json(res, 400, { statusCode: "403", error: "InvalidSignature", message: "서명 불일치" });
    const file = objectFile(bucketPath);
    if (existsSync(file)) return json(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
    const body = await readBody(req);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
    return json(res, 200, { Key: bucketPath });
  }
  if (req.method === "POST" && (m = /^\/object\/sign\/(.+)$/u.exec(rest))) {
    if (!isServiceRole(req)) return json(res, 403, { statusCode: "403", error: "Unauthorized", message: "service_role 필요" });
    const bucketPath = decodeURIComponent(m[1]);
    const { expiresIn = 600 } = JSON.parse((await readBody(req)).toString("utf8") || "{}");
    return json(res, 200, { signedURL: `/object/sign/${m[1]}?token=${storageToken("download", bucketPath, Number(expiresIn))}` });
  }
  if ((req.method === "GET" || req.method === "HEAD") && (m = /^\/object\/sign\/(.+)$/u.exec(rest))) {
    const bucketPath = decodeURIComponent(m[1]);
    const claims = verifyJwt(url.searchParams.get("token"));
    if (!claims || claims.kind !== "download" || claims.path !== bucketPath) return json(res, 400, { statusCode: "403", error: "InvalidSignature", message: "서명 불일치" });
    const file = objectFile(bucketPath);
    if (!existsSync(file)) return json(res, 400, { statusCode: "404", error: "not_found", message: "Object not found" });
    const bytes = readFileSync(file);
    const headers = { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-length": bytes.length };
    const download = url.searchParams.get("download");
    if (download !== null) headers["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(download || bucketPath.split("/").pop())}`;
    res.writeHead(200, headers);
    return res.end(req.method === "HEAD" ? undefined : bytes);
  }
  return json(res, 404, { message: "로컬 게이트웨이가 모르는 저장소 경로" });
}

async function handleAuth(req, res, url) {
  const rest = url.pathname.slice("/auth/v1".length);
  if (rest === "/user" && req.method === "GET") {
    const claims = verifyJwt(bearer(req));
    const user = claims && USERS.find((u) => u.id === claims.sub);
    if (!user) return json(res, 401, { code: 401, msg: "invalid JWT" });
    return json(res, 200, userJson(user));
  }
  if (rest === "/token" && req.method === "POST") {
    const grant = url.searchParams.get("grant_type");
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
    let user = null;
    if (grant === "password") user = USERS.find((u) => u.email === body.email && u.password === body.password);
    if (grant === "refresh_token") user = USERS.find((u) => `refresh-${u.id}` === body.refresh_token);
    if (!user) return json(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
    return json(res, 200, session(user));
  }
  if (rest === "/logout") {
    res.writeHead(204);
    return res.end();
  }
  return json(res, 404, { msg: "로컬 게이트웨이가 모르는 인증 경로" });
}

async function proxyRest(req, res, url) {
  const target = `${POSTGREST}${url.pathname.slice("/rest/v1".length) || "/"}${url.search}`;
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (["host", "connection", "content-length", "apikey"].includes(key)) continue;
    headers[key] = Array.isArray(value) ? value.join(",") : value;
  }
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await readBody(req);
  const upstream = await fetch(target, { method: req.method, headers, body });
  const out = Buffer.from(await upstream.arrayBuffer());
  const pass = {};
  for (const [key, value] of upstream.headers) if (!["content-encoding", "transfer-encoding", "connection", "content-length"].includes(key)) pass[key] = value;
  res.writeHead(upstream.status, pass);
  res.end(out);
}

createServer(async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname === "/health") return json(res, 200, { ok: true });
    if (url.pathname.startsWith("/rest/v1")) return await proxyRest(req, res, url);
    if (url.pathname.startsWith("/auth/v1")) return await handleAuth(req, res, url);
    if (url.pathname.startsWith("/storage/v1")) return await handleStorage(req, res, url);
    return json(res, 404, { message: "없는 경로" });
  } catch (error) {
    console.error("gateway error", error?.message);
    return json(res, 500, { message: "gateway error" });
  }
}).listen(PORT, "127.0.0.1", () => console.log(JSON.stringify({ msg: "gateway listening", port: PORT, bucket: BUCKET })));
