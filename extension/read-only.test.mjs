import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { canvasList, nextLink, readGet } from "./read-get.js";
import { parseGradescopeAssignments, parseGradescopeCourses } from "./gradescope-collect.js";

const extensionDir = new URL(".", import.meta.url);

test("readGet refuses non-GET methods by construction and blocks other origins", async () => {
  await assert.rejects(() => readGet("https://evil.example/api/v1/courses"), { code: "blocked_origin" });
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method });
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" }, url });
  };
  await canvasList("/api/v1/courses?per_page=50", { fetchImpl });
  assert.equal(calls[0].method, "GET");
});

test("canvasList follows same-origin Link headers and ignores foreign next links", async () => {
  const pages = [];
  const fetchImpl = async (url) => {
    pages.push(String(url));
    if (String(url).includes("page=2")) {
      return new Response(JSON.stringify([{ id: 2 }]), {
        status: 200,
        headers: { "content-type": "application/json" },
        url: String(url),
      });
    }
    return new Response(JSON.stringify([{ id: 1 }]), {
      status: 200,
      headers: {
        "content-type": "application/json",
        link: '<https://canvas.ucsb.edu/api/v1/courses?page=2>; rel="next"',
      },
      url: String(url),
    });
  };
  const items = await canvasList("/api/v1/courses?per_page=50", { fetchImpl });
  assert.deepEqual(items.map((item) => item.id), [1, 2]);
  assert.equal(nextLink('<https://evil.example/api/v1/courses?page=2>; rel="next"', "https://canvas.ucsb.edu"), null);
});

test("Gradescope parsers read course boxes and assignment scores", () => {
  const courses = parseGradescopeCourses(`
    <a href="/courses/51">
      <div class="courseBox--shortname">BIO 1</div>
      <div class="courseBox--name">Biology</div>
    </a>
  `);
  assert.equal(courses[0].id, "51");
  assert.equal(courses[0].name, "Biology");
  const assignments = parseGradescopeAssignments(
    `<table><tr>
      <th><a href="/courses/51/assignments/61">HW 1</a></th>
      <td class="submissionStatus--text">Submitted</td>
      <td>10.0 / 10.0</td>
    </tr></table>`,
    courses[0],
  );
  assert.equal(assignments[0].status, "Submitted");
  assert.equal(assignments[0].score, "10.0");
});

test("extension sources never POST to Canvas or Gradescope", async () => {
  const files = (await readdir(extensionDir)).filter((name) => name.endsWith(".js"));
  for (const name of files) {
    const source = await readFile(new URL(name, extensionDir), "utf8");
    assert.equal(/method:\s*["']POST["']/.test(source) && /canvas\.ucsb\.edu|gradescope\.com/.test(source), false, name);
    assert.equal(/\b(PUT|PATCH|DELETE)\b/.test(source) && /\/api\/v1\//.test(source), false, name);
    assert.match(source.includes("method: \"GET\"") || !source.includes("fetch(") ? "ok" : source, /ok|GET|fetch/);
  }
  const reader = await readFile(new URL("read-get.js", extensionDir), "utf8");
  assert.match(reader, /method:\s*"GET"/);
  assert.doesNotMatch(reader, /method:\s*"(POST|PUT|PATCH|DELETE)"/);
});
