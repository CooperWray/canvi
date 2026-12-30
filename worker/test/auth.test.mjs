import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest } from "../src/index.js";
import { authorize, bearerToken, tokensMatch } from "../src/auth.js";
import { authed, TEST_TOKEN, testEnv } from "./helpers.mjs";

test("tokensMatch accepts equal secrets and rejects near misses", async () => {
  assert.equal(await tokensMatch(TEST_TOKEN, TEST_TOKEN), true);
  assert.equal(await tokensMatch(`${TEST_TOKEN}x`, TEST_TOKEN), false);
  assert.equal(await tokensMatch("", TEST_TOKEN), false);
  assert.equal(await tokensMatch(TEST_TOKEN, ""), false);
});

test("bearerToken reads the Authorization header", () => {
  const request = new Request("https://example.workers.dev/v1/health", {
    headers: { authorization: `Bearer ${TEST_TOKEN}` },
  });
  assert.equal(bearerToken(request), TEST_TOKEN);
  assert.equal(bearerToken(new Request("https://example.workers.dev/v1/health")), "");
});

test("authorize fails closed when the Worker secret is missing", async () => {
  const request = authed("/v1/health");
  assert.equal(await authorize(request, { CANVI_TOKEN: TEST_TOKEN }), true);
  assert.equal(await authorize(request, {}), false);
});

test("REST and MCP reject missing or wrong bearer tokens", async () => {
  const env = testEnv();
  const missing = await handleRequest(new Request("https://example.workers.dev/v1/courses"), env);
  assert.equal(missing.status, 401);
  const wrong = await handleRequest(authed("/v1/courses", { token: "wrong-token-placeholder" }), env);
  assert.equal(wrong.status, 401);
  const mcp = await handleRequest(
    new Request("https://example.workers.dev/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    }),
    env,
  );
  assert.equal(mcp.status, 401);
});

test("a matching bearer token can read health", async () => {
  const response = await handleRequest(authed("/v1/health"), testEnv());
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
});

test("file proxy rejects a missing bearer token", async () => {
  const response = await handleRequest(new Request("https://example.workers.dev/v1/files/41"), testEnv());
  assert.equal(response.status, 401);
});
