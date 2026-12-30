import { diffSnapshots, emptySnapshot } from "./diff.js";

export const LATEST_KEY = "snapshot:latest";
export const INDEX_KEY = "snapshot:index";
export const FILE_INDEX_KEY = "files:index";
export const MAX_SNAPSHOTS = 30;
export const MAX_SNAPSHOT_BYTES = 1_500_000;
export const MAX_FILE_BYTES = 20_000_000;

function isoOrNull(value) {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function snapshotKey(capturedAt) {
  return `snapshot:${capturedAt}`;
}

export function fileObjectKey(fileId) {
  return `pdf:${fileId}`;
}

export function validFileId(value) {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(value);
}

export function normalizeSnapshot(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw Object.assign(new Error("invalid_snapshot"), { code: "invalid_snapshot" });
  }
  const capturedAt = isoOrNull(input.capturedAt) || new Date().toISOString();
  const canvas = input.canvas && typeof input.canvas === "object" ? input.canvas : {};
  const gradescope = input.gradescope && typeof input.gradescope === "object" ? input.gradescope : {};
  return {
    capturedAt,
    source: "canvi-extension",
    canvas: {
      origin: "https://canvas.ucsb.edu",
      courses: Array.isArray(canvas.courses) ? canvas.courses : [],
      assignments: Array.isArray(canvas.assignments) ? canvas.assignments : [],
      announcements: Array.isArray(canvas.announcements) ? canvas.announcements : [],
      files: Array.isArray(canvas.files) ? canvas.files : [],
      modules: Array.isArray(canvas.modules) ? canvas.modules : [],
      grades: Array.isArray(canvas.grades) ? canvas.grades : [],
    },
    gradescope: {
      courses: Array.isArray(gradescope.courses) ? gradescope.courses : [],
      assignments: Array.isArray(gradescope.assignments) ? gradescope.assignments : [],
    },
  };
}

async function readJson(kv, key, fallback) {
  const value = await kv.get(key, "json");
  return value == null ? fallback : value;
}

export async function readLatestSnapshot(kv) {
  const snapshot = await readJson(kv, LATEST_KEY, null);
  return snapshot && typeof snapshot === "object" ? snapshot : emptySnapshot();
}

export async function readSnapshotIndex(kv) {
  const index = await readJson(kv, INDEX_KEY, []);
  return Array.isArray(index) ? index.filter((entry) => isoOrNull(entry?.capturedAt) && typeof entry?.key === "string") : [];
}

export async function snapshotAtOrBefore(kv, since) {
  const stamp = isoOrNull(since);
  const index = await readSnapshotIndex(kv);
  if (!stamp) {
    if (!index.length) return emptySnapshot();
    const oldest = index[0];
    return (await readJson(kv, oldest.key, null)) || emptySnapshot();
  }
  let chosen = null;
  for (const entry of index) {
    if (entry.capturedAt <= stamp) chosen = entry;
  }
  if (!chosen) return emptySnapshot();
  return (await readJson(kv, chosen.key, null)) || emptySnapshot();
}

export async function saveSnapshot(kv, input) {
  const snapshot = normalizeSnapshot(input);
  const encoded = JSON.stringify(snapshot);
  if (encoded.length > MAX_SNAPSHOT_BYTES) {
    throw Object.assign(new Error("snapshot_too_large"), { code: "snapshot_too_large" });
  }
  const key = snapshotKey(snapshot.capturedAt);
  await kv.put(key, encoded);
  await kv.put(LATEST_KEY, encoded);
  const index = await readSnapshotIndex(kv);
  const nextIndex = index.filter((entry) => entry.capturedAt !== snapshot.capturedAt);
  nextIndex.push({ capturedAt: snapshot.capturedAt, key });
  nextIndex.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  while (nextIndex.length > MAX_SNAPSHOTS) {
    const dropped = nextIndex.shift();
    if (dropped?.key && dropped.key !== LATEST_KEY) await kv.delete(dropped.key);
  }
  await kv.put(INDEX_KEY, JSON.stringify(nextIndex));
  return snapshot;
}

export async function whatsNew(kv, since) {
  const latest = await readLatestSnapshot(kv);
  const previous = await snapshotAtOrBefore(kv, since);
  return {
    since: isoOrNull(since),
    previousCapturedAt: previous.capturedAt,
    latestCapturedAt: latest.capturedAt,
    diff: diffSnapshots(previous, latest),
  };
}

export async function readFileIndex(kv) {
  const index = await readJson(kv, FILE_INDEX_KEY, []);
  return Array.isArray(index) ? index.filter((entry) => validFileId(entry?.id)) : [];
}

export async function saveFile(kv, bucket, fileId, bytes, meta = {}) {
  if (!validFileId(fileId)) {
    throw Object.assign(new Error("invalid_file"), { code: "invalid_file" });
  }
  if (!bucket) {
    throw Object.assign(new Error("files_unbound"), { code: "files_unbound" });
  }
  const body = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (body.byteLength > MAX_FILE_BYTES) {
    throw Object.assign(new Error("file_too_large"), { code: "file_too_large" });
  }
  const record = {
    id: fileId,
    courseId: typeof meta.courseId === "string" ? meta.courseId : "",
    courseName: typeof meta.courseName === "string" ? meta.courseName.slice(0, 180) : "",
    displayName: typeof meta.displayName === "string" ? meta.displayName.slice(0, 240) : `${fileId}.pdf`,
    contentType: typeof meta.contentType === "string" ? meta.contentType.slice(0, 120) : "application/pdf",
    size: body.byteLength,
    updatedAt: isoOrNull(meta.updatedAt) || new Date().toISOString(),
    kind: meta.kind === "homework" ? "homework" : "lecture",
    uploadedAt: new Date().toISOString(),
  };
  await bucket.put(fileObjectKey(fileId), body, {
    httpMetadata: { contentType: record.contentType },
    customMetadata: {
      courseId: record.courseId,
      displayName: record.displayName,
      kind: record.kind,
    },
  });
  const index = await readFileIndex(kv);
  const next = index.filter((entry) => entry.id !== fileId);
  next.push(record);
  next.sort((a, b) => String(a.displayName).localeCompare(String(b.displayName)));
  await kv.put(FILE_INDEX_KEY, JSON.stringify(next));
  return record;
}

export async function getFileRecord(kv, fileId) {
  if (!validFileId(fileId)) return null;
  const index = await readFileIndex(kv);
  return index.find((entry) => entry.id === fileId) || null;
}

export async function getFileBytes(bucket, fileId) {
  if (!bucket || !validFileId(fileId)) return null;
  const object = await bucket.get(fileObjectKey(fileId));
  if (!object) return null;
  const buffer = await object.arrayBuffer();
  return new Uint8Array(buffer);
}
