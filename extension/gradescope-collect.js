import { readGet } from "./read-get.js";

const ORIGIN = "https://www.gradescope.com";

function text(value, max = 240) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function decode(html) {
  return String(html ?? "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function parseGradescopeCourses(html) {
  const courses = [];
  const seen = new Set();
  const source = String(html ?? "");
  const links = [...source.matchAll(/href="\/courses\/(\d+)"/gi)];
  for (let i = 0; i < links.length; i += 1) {
    const id = links[i][1];
    if (seen.has(id)) continue;
    seen.add(id);
    const start = links[i].index ?? 0;
    const end = i + 1 < links.length ? (links[i + 1].index ?? source.length) : Math.min(source.length, start + 1200);
    const window = source.slice(start, end);
    const shortName = text(decode((window.match(/courseBox--shortname[^>]*>([\s\S]*?)<\//i) || [])[1] || ""));
    const boxedName = text(decode((window.match(/courseBox--name[^>]*>([\s\S]*?)<\//i) || [])[1] || ""));
    const name = boxedName || shortName || `Course ${id}`;
    courses.push({
      id,
      shortName,
      name,
      htmlUrl: `${ORIGIN}/courses/${id}`,
    });
  }
  return courses;
}

export function parseGradescopeAssignments(html, course) {
  const assignments = [];
  const seen = new Set();
  const source = String(html ?? "");
  const rows = /<tr[\s\S]*?<\/tr>/gi;
  let rowMatch;
  while ((rowMatch = rows.exec(source))) {
    const row = rowMatch[0];
    const link = row.match(/href="\/courses\/(\d+)\/assignments\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const assignmentId = link[2];
    if (seen.has(assignmentId)) continue;
    seen.add(assignmentId);
    const statusMatch = row.match(/submissionStatus[^>]*>([\s\S]*?)<\/[^>]+>/i) || row.match(/(No Submission|Submitted|Graded|Missing)/i);
    const scoreMatch = row.match(/([0-9]+(?:\.[0-9]+)?)\s*\/\s*([0-9]+(?:\.[0-9]+)?)/);
    const dueMatch = row.match(/due(?:Date)?[^>]*>([\s\S]*?)<\//i);
    assignments.push({
      id: `${course.id}:${assignmentId}`,
      assignmentId,
      courseId: course.id,
      courseName: course.name,
      name: text(decode(link[3])),
      status: text(decode(statusMatch ? statusMatch[1] : ""), 80),
      score: scoreMatch ? scoreMatch[1] : null,
      maxScore: scoreMatch ? scoreMatch[2] : null,
      dueAt: dueMatch ? text(decode(dueMatch[1]), 80) : null,
      htmlUrl: `${ORIGIN}/courses/${course.id}/assignments/${assignmentId}`,
    });
  }
  if (!assignments.length) {
    const links = source.matchAll(/href="\/courses\/(\d+)\/assignments\/(\d+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi);
    for (const link of links) {
      const assignmentId = link[2];
      if (seen.has(assignmentId)) continue;
      seen.add(assignmentId);
      assignments.push({
        id: `${course.id}:${assignmentId}`,
        assignmentId,
        courseId: course.id,
        courseName: course.name,
        name: text(decode(link[3])),
        status: "",
        score: null,
        maxScore: null,
        dueAt: null,
        htmlUrl: `${ORIGIN}/courses/${course.id}/assignments/${assignmentId}`,
      });
    }
  }
  return assignments;
}

export async function collectGradescope({ fetchImpl = fetch } = {}) {
  let home;
  try {
    home = await readGet(`${ORIGIN}/`, { accept: "text/html", fetchImpl });
  } catch (error) {
    if (error?.code === "forbidden") {
      const signedOut = new Error("signed_out");
      signedOut.code = "signed_out";
      throw signedOut;
    }
    throw error;
  }
  if (/sign[_ ]?in|log[_ ]?in/i.test(home.url || "")) {
    const error = new Error("signed_out");
    error.code = "signed_out";
    throw error;
  }
  const html = await home.text();
  if (/name="session\[email\]"|\/login/i.test(html) && !/\/courses\/\d+/.test(html)) {
    const error = new Error("signed_out");
    error.code = "signed_out";
    throw error;
  }
  const courses = parseGradescopeCourses(html);
  const assignments = [];
  for (const course of courses.slice(0, 30)) {
    let page;
    try {
      page = await readGet(`${ORIGIN}/courses/${course.id}`, { accept: "text/html", fetchImpl });
    } catch (error) {
      if (error?.code === "rate_limited" || error?.code === "signed_out") throw error;
      continue;
    }
    if (!page.ok) continue;
    assignments.push(...parseGradescopeAssignments(await page.text(), course));
  }
  return { courses, assignments };
}
