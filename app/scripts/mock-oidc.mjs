// W1 test double: a tiny OpenID Connect provider on http://127.0.0.1:4455, for the smoke run only.
// POST /_as {"email": "...", "amr": ["mfa"], "tid": "..."} chooses who the next sign-in is.
// Run: node scripts/mock-oidc.mjs. Configure eSEND with SSO_ALLOW_HTTP_ISSUER=1 and
// SSO_PROVIDERS='[{"id":"mock","label":"Sign in with Mock","issuer":"http://127.0.0.1:4455","clientId":"esend-smoke","organisationIds":["<school id>"],"trustIdpMfa":true}]'
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

const PORT = Number(process.env.MOCK_OIDC_PORT || 4455);
const ISS = `http://127.0.0.1:${PORT}`;
const { publicKey, privateKey } = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(publicKey)), kid: "mock1", alg: "RS256", use: "sig" };
let as = { email: "senco@school.test", amr: ["pwd", "mfa"] };
const codes = new Map();

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });

createServer(async (req, res) => {
  const url = new URL(req.url, ISS);
  if (url.pathname === "/.well-known/openid-configuration") {
    return send(res, 200, { issuer: ISS, authorization_endpoint: `${ISS}/authorize`, token_endpoint: `${ISS}/token`, jwks_uri: `${ISS}/keys` });
  }
  if (url.pathname === "/keys") return send(res, 200, { keys: [jwk] });
  if (url.pathname === "/_as" && req.method === "POST") {
    as = JSON.parse(await readBody(req));
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/authorize") {
    const code = randomBytes(16).toString("hex");
    codes.set(code, { nonce: url.searchParams.get("nonce"), clientId: url.searchParams.get("client_id"), who: as });
    const back = new URL(url.searchParams.get("redirect_uri"));
    back.searchParams.set("code", code);
    back.searchParams.set("state", url.searchParams.get("state"));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }
  if (url.pathname === "/token" && req.method === "POST") {
    const form = new URLSearchParams(await readBody(req));
    const c = codes.get(form.get("code"));
    codes.delete(form.get("code"));
    if (!c || !form.get("code_verifier")) return send(res, 400, { error: "invalid_grant" });
    const { email, ...rest } = c.who;
    const id_token = await new SignJWT({ email, nonce: c.nonce, ...rest })
      .setProtectedHeader({ alg: "RS256", kid: "mock1" })
      .setIssuer(ISS).setAudience(c.clientId).setSubject(email).setIssuedAt().setExpirationTime("5m")
      .sign(privateKey);
    return send(res, 200, { id_token, token_type: "Bearer", access_token: "unused" });
  }
  send(res, 404, { error: "not_found" });
}).listen(PORT, "127.0.0.1", () => console.log(`mock OIDC on ${ISS}`));
