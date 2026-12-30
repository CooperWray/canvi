import { CANVAS_ORIGIN, canvasList, readCanvasFile } from "./read-get.js";

function text(value, max = 240) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function idOf(value) {
  const id = value == null ? "" : String(value);
  return /^[0-9]+$/.test(id) ? id : "";
}

function iso(value) {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function submitted(assignment) {
  const submission = assignment?.submission;
  if (!submission || typeof submission !== "object") return false;
  if (typeof submission.submitted_at === "string" && submission.submitted_at) return true;
  return ["submitted", "graded", "pending_review"].includes(submission.workflow_state);
}

function courseName(course) {
  return text(course?.name || course?.course_code || `Course ${course?.id}`);
}

function looksLikePdf(file) {
  const name = String(file?.display_name || file?.filename || file?.displayName || "").toLowerCase();
  const type = String(file?.content_type || file?.contentType || file?.["content-type"] || "").toLowerCase();
  return type.includes("pdf") || name.endsWith(".pdf");
}

function fileKind(name) {
  const lower = String(name || "").toLowerCase();
  if (/(^|[^a-z])(hw|homework|assignment|pset|problem.?set)([^a-z]|$)/.test(lower)) return "homework";
  return "lecture";
}

function isAuthFailure(error) {
  return error?.code === "signed_out" || error?.code === "rate_limited" || error?.code === "canvas_error";
}

async function moduleItems(courseId, module, fetchImpl) {
  if (Array.isArray(module.items) && module.items.length) return module.items;
  const moduleId = idOf(module?.id);
  if (!moduleId) return [];
  return canvasList(`/api/v1/courses/${courseId}/modules/${moduleId}/items?per_page=50`, { fetchImpl });
}

export async function collectCanvas({ fetchImpl = fetch } = {}) {
  let coursesRaw;
  try {
    coursesRaw = await canvasList(
      "/api/v1/courses?enrollment_state=active&state[]=available&include[]=total_scores&include[]=term&per_page=50",
      { fetchImpl },
    );
  } catch (error) {
    if (error?.code === "forbidden") {
      throw Object.assign(new Error("signed_out"), { code: "signed_out" });
    }
    throw error;
  }
  const courses = [];
  const grades = [];
  const failedCourseIds = [];
  let partial = Boolean(coursesRaw.truncated);
  for (const course of coursesRaw) {
    const id = idOf(course?.id);
    if (!id) continue;
    if (course.workflow_state && course.workflow_state !== "available") continue;
    courses.push({
      id,
      name: courseName(course),
      courseCode: text(course.course_code, 80),
      workflowState: course.workflow_state || "available",
      htmlUrl: `${CANVAS_ORIGIN}/courses/${id}`,
      term: text(course?.term?.name, 80),
    });
    const enrollment = Array.isArray(course.enrollments) ? course.enrollments[0] : null;
    grades.push({
      id,
      courseId: id,
      courseName: courseName(course),
      currentScore: enrollment?.computed_current_score ?? course?.computed_current_score ?? null,
      finalScore: enrollment?.computed_final_score ?? course?.computed_final_score ?? null,
      currentGrade: enrollment?.computed_current_grade ?? null,
      finalGrade: enrollment?.computed_final_grade ?? null,
    });
  }

  const assignments = [];
  const files = [];
  const modules = [];
  const announcements = [];
  const contextCodes = [];

  for (const course of courses) {
    contextCodes.push(`course_${course.id}`);
    try {
      const assignmentRows = await canvasList(
        `/api/v1/courses/${course.id}/assignments?include[]=submission&order_by=due_at&per_page=50`,
        { fetchImpl },
      );
      if (assignmentRows.truncated) partial = true;
      for (const assignment of assignmentRows) {
        const assignmentId = idOf(assignment?.id);
        if (!assignmentId) continue;
        if (assignment.published === false || assignment.workflow_state === "unpublished") continue;
        assignments.push({
          id: `${course.id}:${assignmentId}`,
          assignmentId,
          courseId: course.id,
          courseName: course.name,
          name: text(assignment.name),
          dueAt: iso(assignment.due_at),
          pointsPossible: assignment.points_possible ?? null,
          score: assignment?.submission?.score ?? null,
          workflowState: assignment?.submission?.workflow_state || assignment.workflow_state || "",
          submitted: submitted(assignment),
          htmlUrl:
            typeof assignment.html_url === "string"
              ? assignment.html_url
              : `${CANVAS_ORIGIN}/courses/${course.id}/assignments/${assignmentId}`,
        });
      }
    } catch (error) {
      if (isAuthFailure(error) || error?.code === "signed_out") throw error;
      failedCourseIds.push(course.id);
      partial = true;
      continue;
    }

    try {
      const fileRows = await canvasList(`/api/v1/courses/${course.id}/files?per_page=50`, { fetchImpl });
      if (fileRows.truncated) partial = true;
      for (const file of fileRows) {
        const fileId = idOf(file?.id);
        if (!fileId) continue;
        files.push({
          id: fileId,
          courseId: course.id,
          courseName: course.name,
          displayName: text(file.display_name || file.filename, 240),
          contentType: text(file["content-type"] || file.content_type, 120),
          size: Number(file.size) || 0,
          updatedAt: iso(file.updated_at || file.modified_at),
          url: typeof file.url === "string" ? file.url : `${CANVAS_ORIGIN}/files/${fileId}/download?download_frd=1`,
          pdf: looksLikePdf(file),
          kind: fileKind(file.display_name || file.filename),
        });
      }
    } catch (error) {
      if (isAuthFailure(error)) throw error;
      partial = true;
    }

    try {
      const moduleRows = await canvasList(`/api/v1/courses/${course.id}/modules?include[]=items&per_page=50`, { fetchImpl });
      if (moduleRows.truncated) partial = true;
      for (const module of moduleRows) {
        const moduleId = idOf(module?.id);
        if (!moduleId) continue;
        const items = [];
        const rawItems = await moduleItems(course.id, module, fetchImpl);
        for (const item of Array.isArray(rawItems) ? rawItems : []) {
          items.push({
            id: idOf(item?.id) || text(item?.id, 40),
            title: text(item?.title),
            type: text(item?.type, 40),
            contentId: item?.content_id == null ? "" : String(item.content_id),
            htmlUrl: typeof item?.html_url === "string" ? item.html_url : "",
          });
          if (item?.type === "File" && item?.content_id && !files.some((file) => file.id === String(item.content_id))) {
            const title = text(item.title, 240);
            files.push({
              id: String(item.content_id),
              courseId: course.id,
              courseName: course.name,
              displayName: title,
              contentType: title.toLowerCase().endsWith(".pdf") ? "application/pdf" : "",
              size: 0,
              updatedAt: null,
              url: `${CANVAS_ORIGIN}/files/${item.content_id}/download?download_frd=1`,
              pdf: title.toLowerCase().endsWith(".pdf") || !title.includes("."),
              kind: fileKind(item.title),
            });
          }
        }
        modules.push({
          id: `${course.id}:${moduleId}`,
          courseId: course.id,
          name: text(module.name),
          items,
        });
      }
    } catch (error) {
      if (isAuthFailure(error)) throw error;
      partial = true;
    }
  }

  if (contextCodes.length) {
    const start = new Date();
    start.setUTCDate(start.getUTCDate() - 60);
    for (let i = 0; i < contextCodes.length; i += 10) {
      const params = new URLSearchParams({
        per_page: "50",
        start_date: start.toISOString().slice(0, 10),
        active_only: "true",
      });
      for (const code of contextCodes.slice(i, i + 10)) params.append("context_codes[]", code);
      try {
        const rows = await canvasList(`/api/v1/announcements?${params}`, { fetchImpl });
        if (rows.truncated) partial = true;
        for (const row of rows) {
          const announcementId = idOf(row?.id);
          if (!announcementId) continue;
          const context = String(row.context_code || "").replace(/^course_/, "");
          announcements.push({
            id: announcementId,
            courseId: idOf(context),
            title: text(row.title),
            message: text(row.message, 2000),
            postedAt: iso(row.posted_at || row.created_at),
            htmlUrl: typeof row.html_url === "string" ? row.html_url : "",
          });
        }
      } catch (error) {
        if (isAuthFailure(error)) throw error;
        partial = true;
      }
    }
  }

  return {
    origin: CANVAS_ORIGIN,
    courses,
    assignments,
    announcements,
    files,
    modules,
    grades,
    partial,
    failedCourseIds: [...new Set(failedCourseIds)],
  };
}

export async function downloadCanvasPdf(file, { fetchImpl = fetch, maxBytes = 15_000_000 } = {}) {
  const fileId = idOf(file?.id);
  if (!fileId) return null;
  const candidates = [];
  if (typeof file.url === "string") candidates.push(file.url);
  candidates.push(`${CANVAS_ORIGIN}/files/${fileId}/download?download_frd=1`);
  for (const candidate of candidates) {
    let url;
    try {
      url = new URL(candidate, CANVAS_ORIGIN);
    } catch {
      continue;
    }
    if (url.origin !== CANVAS_ORIGIN) continue;
    let response;
    try {
      response = await readCanvasFile(url.toString(), { fetchImpl });
    } catch (error) {
      if (error?.code === "signed_out" || error?.code === "rate_limited") throw error;
      continue;
    }
    if (!response.ok) continue;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > maxBytes) continue;
    const bytes = new Uint8Array(buffer);
    const header = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0, bytes[4] ?? 0);
    if (header !== "%PDF-") continue;
    return bytes;
  }
  return null;
}
