import { authorize } from "./auth.js";
import { handleMcpHttp } from "./mcp.js";
import {
  listAnnouncements,
  listAssignments,
  listCourses,
  listFiles,
  listGrades,
  listGradescope,
} from "./query.js";
import {
  getFileObject,
  getFileRecord,
  readFileIndex,
  readLatestSnapshot,
  saveFile,
  saveSnapshot,
  validFileId,
  whatsNew,
} from "./store.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function corsHeaders(request) {
  const origin = request.headers.get("origin") || "";
  if (!origin.startsWith("chrome-extension://")) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "Authorization, Content-Type, MCP-Protocol-Version, X-Canvi-Course-Id, X-Canvi-Course-Name, X-Canvi-Display-Name, X-Canvi-Updated-At, X-Canvi-Kind",
    "Access-Control-Allow-Methods": "GET, PUT, POST, OPTIONS",
    Vary: "Origin",
  };
}

function withCors(request, response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders(request))) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

function query(url, key) {
  return url.searchParams.get(key) || "";
}

async function readJsonBody(request, maxBytes) {
  const length = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(length) && length > maxBytes) {
    throw Object.assign(new Error("too_large"), { code: "too_large" });
  }
  const text = await request.text();
  if (text.length > maxBytes) {
    throw Object.assign(new Error("too_large"), { code: "too_large" });
  }
  return JSON.parse(text);
}

async function handleRest(request, env, url) {
  const kv = env.SNAPSHOTS;
  if (!kv) return json({ error: "snapshots_unbound" }, 500);

  if (url.pathname === "/v1/health" && request.method === "GET") {
    const latest = await readLatestSnapshot(kv);
    return json({ ok: true, capturedAt: latest.capturedAt });
  }

  if (url.pathname === "/v1/snapshot" && request.method === "PUT") {
    try {
      const body = await readJsonBody(request, 1_500_000);
      const snapshot = await saveSnapshot(kv, body);
      return json({ ok: true, capturedAt: snapshot.capturedAt });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : "";
      if (code === "too_large" || code === "snapshot_too_large") return json({ error: "snapshot_too_large" }, 413);
      return json({ error: "invalid_snapshot" }, 400);
    }
  }

  if (url.pathname === "/v1/snapshot" && request.method === "GET") {
    return json(await readLatestSnapshot(kv));
  }

  if (url.pathname === "/v1/courses" && request.method === "GET") {
    return json({ courses: listCourses(await readLatestSnapshot(kv)) });
  }

  if ((url.pathname === "/v1/assignments" || url.pathname === "/v1/assignments/upcoming") && request.method === "GET") {
    const snapshot = await readLatestSnapshot(kv);
    const upcoming = url.pathname.endsWith("/upcoming") || query(url, "upcoming") === "1";
    return json({
      assignments: listAssignments(snapshot, { courseId: query(url, "courseId"), upcoming }),
    });
  }

  if (url.pathname === "/v1/announcements" && request.method === "GET") {
    return json({ announcements: listAnnouncements(await readLatestSnapshot(kv), { courseId: query(url, "courseId") }) });
  }

  if (url.pathname === "/v1/grades" && request.method === "GET") {
    return json({ grades: listGrades(await readLatestSnapshot(kv), { courseId: query(url, "courseId") }) });
  }

  if (url.pathname === "/v1/gradescope" && request.method === "GET") {
    return json(listGradescope(await readLatestSnapshot(kv), { courseId: query(url, "courseId") }));
  }

  if (url.pathname === "/v1/whats-new" && request.method === "GET") {
    const since = query(url, "since");
    if (since && !Number.isFinite(Date.parse(since))) return json({ error: "invalid_since" }, 400);
    return json(await whatsNew(kv, since));
  }

  if (url.pathname === "/v1/files" && request.method === "GET") {
    const snapshot = await readLatestSnapshot(kv);
    return json(listFiles(snapshot, await readFileIndex(kv), { courseId: query(url, "courseId") }));
  }

  const fileMatch = url.pathname.match(/^\/v1\/files\/([^/]+)$/);
  if (fileMatch && request.method === "PUT") {
    const fileId = decodeURIComponent(fileMatch[1]);
    if (!validFileId(fileId)) return json({ error: "invalid_file" }, 400);
    const length = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(length) && length > 20_000_000) return json({ error: "file_too_large" }, 413);
    const bytes = new Uint8Array(await request.arrayBuffer());
    try {
      const record = await saveFile(kv, env.FILES, fileId, bytes, {
        courseId: request.headers.get("x-canvi-course-id") || "",
        courseName: request.headers.get("x-canvi-course-name") || "",
        displayName: request.headers.get("x-canvi-display-name") || `${fileId}.pdf`,
        contentType: request.headers.get("content-type") || "application/pdf",
        updatedAt: request.headers.get("x-canvi-updated-at") || "",
        kind: request.headers.get("x-canvi-kind") || "lecture",
      });
      return json({ ok: true, file: record });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : "";
      if (code === "file_too_large") return json({ error: "file_too_large" }, 413);
      if (code === "files_unbound") return json({ error: "files_unbound" }, 500);
      return json({ error: "invalid_file" }, 400);
    }
  }

  if (fileMatch && request.method === "GET") {
    const fileId = decodeURIComponent(fileMatch[1]);
    if (!validFileId(fileId)) return json({ error: "invalid_file" }, 400);
    const record = await getFileRecord(kv, fileId);
    const object = await getFileObject(env.FILES, fileId);
    if (!record || !object) return json({ error: "not_found" }, 404);
    const filename = String(record.displayName || `${fileId}.pdf`).replace(/[\r\n"]+/g, "");
    const body = object.body ?? (await object.arrayBuffer());
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Canvi-Course-Id": record.courseId || "",
        "X-Canvi-Updated-At": record.updatedAt || "",
      },
    });
  }

  return json({ error: "not_found" }, 404);
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return withCors(request, new Response(null, { status: 204, headers: corsHeaders(request) }));
  }

  const allowed = await authorize(request, env);
  if (!allowed) return withCors(request, json({ error: "unauthorized" }, 401));

  if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
    return withCors(request, await handleMcpHttp(request, env));
  }

  return withCors(request, await handleRest(request, env, url));
}

export default {
  fetch: handleRequest,
};
