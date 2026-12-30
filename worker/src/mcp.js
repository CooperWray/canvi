import { listAnnouncements, listAssignments, listCourses, listFiles, listGrades, listGradescope } from "./query.js";
import { getFileRecord, readFileIndex, readLatestSnapshot, whatsNew } from "./store.js";

const PROTOCOL = "2025-03-26";
const SUPPORTED_PROTOCOLS = new Set(["2025-03-26", "2024-11-05"]);
const MAX_MCP_BYTES = 256_000;

export const TOOLS = [
  {
    name: "list_courses",
    description: "List Canvas courses from the latest snapshot.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_assignments",
    description: "List Canvas assignments. Set upcoming to true to keep only future due dates.",
    inputSchema: {
      type: "object",
      properties: {
        courseId: { type: "string" },
        upcoming: { type: "boolean" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_announcements",
    description: "List Canvas announcements from the latest snapshot.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "get_grades",
    description: "List Canvas course grades from the latest snapshot.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "get_gradescope",
    description: "List Gradescope courses, assignment submission status, and scores.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "whats_new",
    description: "Diff the latest snapshot against the snapshot at or before an ISO timestamp.",
    inputSchema: {
      type: "object",
      properties: { since: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "list_files",
    description: "List Canvas files from the snapshot and PDFs uploaded to storage.",
    inputSchema: {
      type: "object",
      properties: { courseId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "get_file",
    description: "Return metadata for one uploaded PDF. Bytes are served by GET /v1/files/:id.",
    inputSchema: {
      type: "object",
      properties: { fileId: { type: "string" } },
      required: ["fileId"],
      additionalProperties: false,
    },
  },
];

function rpcResult(id, result) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function rpcError(id, code, message) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function textResult(value) {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function argString(args, key) {
  return typeof args?.[key] === "string" ? args[key] : "";
}

export async function callTool(env, name, args = {}) {
  const kv = env.SNAPSHOTS;
  const snapshot = await readLatestSnapshot(kv);
  if (name === "list_courses") return listCourses(snapshot);
  if (name === "get_assignments") {
    return listAssignments(snapshot, { courseId: argString(args, "courseId"), upcoming: args?.upcoming === true });
  }
  if (name === "get_announcements") return listAnnouncements(snapshot, { courseId: argString(args, "courseId") });
  if (name === "get_grades") return listGrades(snapshot, { courseId: argString(args, "courseId") });
  if (name === "get_gradescope") return listGradescope(snapshot, { courseId: argString(args, "courseId") });
  if (name === "whats_new") return whatsNew(kv, argString(args, "since"));
  if (name === "list_files") return listFiles(snapshot, await readFileIndex(kv), { courseId: argString(args, "courseId") });
  if (name === "get_file") {
    const record = await getFileRecord(kv, argString(args, "fileId"));
    if (!record) {
      throw Object.assign(new Error("not_found"), { code: "not_found" });
    }
    return { ...record, downloadPath: `/v1/files/${record.id}` };
  }
  throw Object.assign(new Error("unknown_tool"), { code: "unknown_tool" });
}

export async function handleMcpMessage(env, message) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(message?.id, -32600, "Invalid Request");
  }
  const { id, method, params } = message;
  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
  if (method === "initialize") {
    const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : PROTOCOL;
    return rpcResult(id, {
      protocolVersion: SUPPORTED_PROTOCOLS.has(requested) ? requested : PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "canvi", version: "0.1.0" },
    });
  }
  if (method === "ping") return rpcResult(id, {});
  if (method === "tools/list") return rpcResult(id, { tools: TOOLS });
  if (method === "tools/call") {
    const name = typeof params?.name === "string" ? params.name : "";
    try {
      const value = await callTool(env, name, params?.arguments && typeof params.arguments === "object" ? params.arguments : {});
      return rpcResult(id, textResult(value));
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : "";
      if (code === "unknown_tool") return rpcError(id, -32601, "Unknown tool");
      if (code === "not_found") return rpcResult(id, { ...textResult({ error: "not_found" }), isError: true });
      return rpcError(id, -32000, "Tool failed");
    }
  }
  return rpcError(id, -32601, "Method not found");
}

export async function handleMcpHttp(request, env) {
  if (request.method === "GET") {
    return new Response("POST JSON-RPC to this streamable HTTP MCP endpoint.", {
      status: 405,
      headers: { Allow: "POST", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
  }
  const length = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(length) && length > MAX_MCP_BYTES) {
    return Response.json(rpcError(null, -32600, "Request too large"), { status: 413 });
  }
  let payload;
  try {
    const text = await request.text();
    if (text.length > MAX_MCP_BYTES) {
      return Response.json(rpcError(null, -32600, "Request too large"), { status: 413 });
    }
    payload = JSON.parse(text);
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  const messages = Array.isArray(payload) ? payload : [payload];
  const replies = [];
  for (const message of messages) {
    const reply = await handleMcpMessage(env, message);
    if (reply) replies.push(reply);
  }
  if (!replies.length) return new Response(null, { status: 202 });
  const body = Array.isArray(payload) ? replies : replies[0];
  return Response.json(body, {
    headers: {
      "Cache-Control": "no-store",
      "MCP-Protocol-Version": PROTOCOL,
    },
  });
}
