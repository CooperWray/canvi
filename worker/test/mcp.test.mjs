import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest } from "../src/index.js";
import { handleMcpMessage, TOOLS } from "../src/mcp.js";
import { saveSnapshot } from "../src/store.js";
import { authed, sampleSnapshot, testEnv } from "./helpers.mjs";

test("tools/list exposes the course, assignment, and file tools", async () => {
  const names = TOOLS.map((tool) => tool.name);
  for (const name of [
    "list_courses",
    "get_assignments",
    "get_announcements",
    "get_grades",
    "get_gradescope",
    "whats_new",
    "list_files",
    "get_file",
  ]) {
    assert.ok(names.includes(name), name);
  }
});

test("MCP initialize, list, and list_courses work over JSON-RPC", async () => {
  const env = testEnv();
  await saveSnapshot(env.SNAPSHOTS, sampleSnapshot());
  const init = await handleMcpMessage(env, { jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(init.result.serverInfo.name, "canvi");
  const listed = await handleMcpMessage(env, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.ok(listed.result.tools.length >= 8);
  const courses = await handleMcpMessage(env, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "list_courses", arguments: {} },
  });
  const payload = JSON.parse(courses.result.content[0].text);
  assert.equal(payload[0].name, "Biology");
});

test("POST /mcp upcoming assignments and whats_new", async () => {
  const env = testEnv();
  await saveSnapshot(env.SNAPSHOTS, sampleSnapshot());
  const upcoming = await handleRequest(
    authed("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_assignments", arguments: { upcoming: true } },
      }),
    }),
    env,
  );
  const upcomingBody = await upcoming.json();
  const assignments = JSON.parse(upcomingBody.result.content[0].text);
  assert.equal(assignments[0].name, "Lab 1");

  const news = await handleMcpMessage(env, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "whats_new", arguments: { since: "2026-02-01T00:00:00.000Z" } },
  });
  const diff = JSON.parse(news.result.content[0].text);
  assert.equal(diff.diff.assignments.added.length, 1);
});

test("unknown MCP tools return an error", async () => {
  const reply = await handleMcpMessage(testEnv(), {
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: { name: "drop_course", arguments: {} },
  });
  assert.equal(reply.error.code, -32601);
});

test("MCP initialize accepts a supported client protocol version", async () => {
  const reply = await handleMcpMessage(testEnv(), {
    jsonrpc: "2.0",
    id: 7,
    method: "initialize",
    params: { protocolVersion: "2024-11-05" },
  });
  assert.equal(reply.result.protocolVersion, "2024-11-05");
});

test("MCP initialized notification returns 202 with an empty body", async () => {
  const response = await handleRequest(
    authed("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    }),
    testEnv(),
  );
  assert.equal(response.status, 202);
});
