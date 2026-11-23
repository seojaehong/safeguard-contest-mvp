#!/usr/bin/env node
// 로컬 시험 전용 anon·service_role 키(HS256)를 만들어 env 줄로 찍는다. 비밀값은 로컬 고정값이다(운영 무관).
import { createHmac } from "node:crypto";
const secret = process.argv[2];
const b64 = (v) => Buffer.from(v).toString("base64url");
const sign = (payload) => {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64(JSON.stringify(payload));
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
};
const exp = Math.floor(Date.now() / 1000) + 30 * 24 * 3600;
console.log(`LOCAL_ANON_KEY=${sign({ role: "anon", iss: "local", exp })}`);
console.log(`LOCAL_SERVICE_ROLE_KEY=${sign({ role: "service_role", iss: "local", exp })}`);
