export const TEST_TOKEN = "test-token-placeholder-not-a-secret";

export function memoryKv() {
  const map = new Map();
  return {
    async get(key, type) {
      if (!map.has(key)) return null;
      const value = map.get(key);
      if (type === "json") return JSON.parse(value);
      return value;
    },
    async put(key, value) {
      map.set(key, typeof value === "string" ? value : JSON.stringify(value));
    },
    async delete(key) {
      map.delete(key);
    },
    _map: map,
  };
}

export function memoryR2() {
  const map = new Map();
  return {
    async put(key, value) {
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      map.set(key, bytes);
    },
    async get(key) {
      if (!map.has(key)) return null;
      const bytes = map.get(key);
      return {
        body: bytes,
        async arrayBuffer() {
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        },
      };
    },
    _map: map,
  };
}

export function testEnv() {
  return {
    CANVI_TOKEN: TEST_TOKEN,
    SNAPSHOTS: memoryKv(),
    FILES: memoryR2(),
  };
}

export function authed(path, { method = "GET", body, headers = {}, token = TEST_TOKEN } = {}) {
  const init = {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...headers,
    },
  };
  if (body !== undefined) init.body = body;
  return new Request(`https://canvi-bridge.example.workers.dev${path}`, init);
}

export function sampleSnapshot(overrides = {}) {
  return {
    capturedAt: "2026-03-01T12:00:00.000Z",
    canvas: {
      courses: [{ id: "11", name: "Biology", courseCode: "BIO 1", workflowState: "available" }],
      assignments: [
        {
          id: "11:21",
          courseId: "11",
          name: "Lab 1",
          dueAt: "2027-03-10T18:00:00.000Z",
          submitted: false,
        },
      ],
      announcements: [{ id: "31", courseId: "11", title: "Welcome", message: "Hello", postedAt: "2026-03-01T09:00:00.000Z" }],
      files: [{ id: "41", courseId: "11", displayName: "lecture-1.pdf", updatedAt: "2026-03-01T08:00:00.000Z", contentType: "application/pdf" }],
      modules: [],
      grades: [{ id: "11", courseId: "11", currentScore: 90, finalScore: 88 }],
    },
    gradescope: {
      courses: [{ id: "51", name: "Biology", shortName: "BIO 1" }],
      assignments: [{ id: "51:61", courseId: "51", name: "HW 1", status: "Submitted", score: "10", maxScore: "10" }],
    },
    ...overrides,
  };
}
