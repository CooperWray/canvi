import assert from "node:assert/strict";
import test from "node:test";
import { handleRequest } from "../src/index.js";
import { mergePartialSnapshot, readFileIndex, readLatestSnapshot, saveFile, saveSnapshot, whatsNew } from "../src/store.js";
import { authed, sampleSnapshot, testEnv } from "./helpers.mjs";

test("saving a snapshot stores latest and history", async () => {
  const env = testEnv();
  const saved = await saveSnapshot(env.SNAPSHOTS, sampleSnapshot());
  assert.equal(saved.capturedAt, "2026-03-01T12:00:00.000Z");
  const latest = await readLatestSnapshot(env.SNAPSHOTS);
  assert.equal(latest.canvas.courses[0].name, "Biology");
});

test("PUT /v1/snapshot then GET /v1/courses returns stored courses", async () => {
  const env = testEnv();
  const put = await handleRequest(
    authed("/v1/snapshot", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sampleSnapshot()),
    }),
    env,
  );
  assert.equal(put.status, 200);
  const courses = await handleRequest(authed("/v1/courses"), env);
  const body = await courses.json();
  assert.equal(body.courses[0].id, "11");
});

test("uploaded PDFs are listed and proxied", async () => {
  const env = testEnv();
  const pdf = new TextEncoder().encode("%PDF-1.1 placeholder");
  await saveFile(env.SNAPSHOTS, env.FILES, "41", pdf, {
    courseId: "11",
    displayName: "lecture-1.pdf",
    contentType: "application/pdf",
    kind: "lecture",
  });
  const index = await readFileIndex(env.SNAPSHOTS);
  assert.equal(index[0].id, "41");
  const listed = await handleRequest(authed("/v1/files"), env);
  const body = await listed.json();
  assert.equal(body.uploaded[0].displayName, "lecture-1.pdf");
  const download = await handleRequest(authed("/v1/files/41"), env);
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "%PDF-1.1 placeholder");
});

test("whatsNew reports a first snapshot as added records", async () => {
  const env = testEnv();
  await saveSnapshot(env.SNAPSHOTS, sampleSnapshot());
  const result = await whatsNew(env.SNAPSHOTS, "2026-02-01T00:00:00.000Z");
  assert.equal(result.diff.assignments.added.length, 1);
  assert.equal(result.diff.files.added[0].id, "41");
});

test("PUT /v1/files rejects a body that is not a PDF", async () => {
  const env = testEnv();
  const response = await handleRequest(
    authed("/v1/files/41", {
      method: "PUT",
      headers: { "content-type": "application/pdf" },
      body: "not-a-pdf",
    }),
    env,
  );
  assert.equal(response.status, 400);
});

test("PUT /v1/files rejects an oversized Content-Length", async () => {
  const env = testEnv();
  const response = await handleRequest(
    authed("/v1/files/41", {
      method: "PUT",
      headers: { "content-type": "application/pdf", "content-length": "20000001" },
      body: "%PDF-1.1",
    }),
    env,
  );
  assert.equal(response.status, 413);
});

test("GET /v1/whats-new rejects a since value that is not a timestamp", async () => {
  const response = await handleRequest(authed("/v1/whats-new?since=yesterday"), testEnv());
  assert.equal(response.status, 400);
});

test("a partial snapshot keeps earlier Gradescope rows and failed course assignments", async () => {
  const previous = sampleSnapshot();
  const incoming = sampleSnapshot({
    capturedAt: "2026-03-02T12:00:00.000Z",
    partial: true,
    canvas: {
      ...previous.canvas,
      assignments: [],
      failedCourseIds: ["11"],
      partial: true,
    },
    gradescope: { courses: [], assignments: [], unavailable: true },
  });
  const merged = mergePartialSnapshot(previous, incoming);
  assert.equal(merged.canvas.assignments[0].id, "11:21");
  assert.equal(merged.gradescope.assignments[0].id, "51:61");
});
