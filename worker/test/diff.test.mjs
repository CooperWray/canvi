import assert from "node:assert/strict";
import test from "node:test";
import { diffSnapshots, isEmptyDiff } from "../src/diff.js";
import { saveSnapshot, whatsNew } from "../src/store.js";
import { handleRequest } from "../src/index.js";
import { authed, sampleSnapshot, testEnv } from "./helpers.mjs";

test("diffSnapshots finds new, changed, and removed records", () => {
  const previous = sampleSnapshot();
  const next = sampleSnapshot({
    capturedAt: "2026-03-02T12:00:00.000Z",
    canvas: {
      ...previous.canvas,
      assignments: [
        {
          id: "11:21",
          courseId: "11",
          name: "Lab 1",
          dueAt: "2026-03-11T18:00:00.000Z",
          submitted: true,
        },
        {
          id: "11:22",
          courseId: "11",
          name: "Lab 2",
          dueAt: "2026-03-17T18:00:00.000Z",
          submitted: false,
        },
      ],
      announcements: previous.canvas.announcements,
      files: [
        ...previous.canvas.files,
        { id: "42", courseId: "11", displayName: "hw-1.pdf", updatedAt: "2026-03-02T08:00:00.000Z" },
      ],
      grades: [{ id: "11", courseId: "11", currentScore: 94, finalScore: 88 }],
    },
  });
  const diff = diffSnapshots(previous, next);
  assert.equal(diff.assignments.added[0].id, "11:22");
  assert.equal(diff.assignments.changed[0].id, "11:21");
  assert.ok(diff.assignments.changed[0].fields.includes("dueAt"));
  assert.equal(diff.files.added[0].id, "42");
  assert.equal(diff.grades.changed[0].id, "11");
  assert.equal(isEmptyDiff(diff), false);
  assert.equal(isEmptyDiff(diffSnapshots(previous, previous)), true);
});

test("GET /v1/whats-new diffs against the snapshot at or before since", async () => {
  const env = testEnv();
  await saveSnapshot(env.SNAPSHOTS, sampleSnapshot());
  const later = sampleSnapshot({
    capturedAt: "2026-03-03T12:00:00.000Z",
    canvas: {
      ...sampleSnapshot().canvas,
      announcements: [
        ...sampleSnapshot().canvas.announcements,
        { id: "32", courseId: "11", title: "Lab moved", message: "Friday", postedAt: "2026-03-03T09:00:00.000Z" },
      ],
    },
  });
  await saveSnapshot(env.SNAPSHOTS, later);
  const response = await handleRequest(authed("/v1/whats-new?since=2026-03-01T12:00:00.000Z"), env);
  const body = await response.json();
  assert.equal(body.diff.announcements.added[0].id, "32");
  const quiet = await whatsNew(env.SNAPSHOTS, "2026-03-03T12:00:00.000Z");
  assert.equal(quiet.diff.announcements.added.length, 0);
});
