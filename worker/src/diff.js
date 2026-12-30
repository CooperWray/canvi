function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function keyOf(item, fields) {
  for (const field of fields) {
    const value = item?.[field];
    if (value != null && String(value)) return String(value);
  }
  return "";
}

function indexBy(items, fields) {
  const map = new Map();
  for (const item of asArray(items)) {
    const key = keyOf(item, fields);
    if (key) map.set(key, item);
  }
  return map;
}

function stable(value) {
  if (value == null) return "";
  if (typeof value !== "object") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function changedFields(before, after, fields) {
  const changed = [];
  for (const field of fields) {
    if (stable(before?.[field]) !== stable(after?.[field])) changed.push(field);
  }
  return changed;
}

function diffCollection(previous, next, fields, watch) {
  const before = indexBy(previous, fields);
  const after = indexBy(next, fields);
  const added = [];
  const changed = [];
  const removed = [];
  for (const [id, item] of after) {
    if (!before.has(id)) {
      added.push(item);
      continue;
    }
    const fieldsChanged = changedFields(before.get(id), item, watch);
    if (fieldsChanged.length) changed.push({ id, fields: fieldsChanged, before: before.get(id), after: item });
  }
  for (const [id, item] of before) {
    if (!after.has(id)) removed.push(item);
  }
  return { added, changed, removed };
}

export function emptySnapshot() {
  return {
    capturedAt: null,
    canvas: {
      origin: "https://canvas.ucsb.edu",
      courses: [],
      assignments: [],
      announcements: [],
      files: [],
      modules: [],
      grades: [],
    },
    gradescope: {
      courses: [],
      assignments: [],
    },
  };
}

export function diffSnapshots(previous, next) {
  const prev = previous && typeof previous === "object" ? previous : emptySnapshot();
  const curr = next && typeof next === "object" ? next : emptySnapshot();
  const prevCanvas = prev.canvas && typeof prev.canvas === "object" ? prev.canvas : {};
  const nextCanvas = curr.canvas && typeof curr.canvas === "object" ? curr.canvas : {};
  const prevGs = prev.gradescope && typeof prev.gradescope === "object" ? prev.gradescope : {};
  const nextGs = curr.gradescope && typeof curr.gradescope === "object" ? curr.gradescope : {};

  return {
    since: prev.capturedAt ?? null,
    until: curr.capturedAt ?? null,
    courses: diffCollection(prevCanvas.courses, nextCanvas.courses, ["id"], ["name", "courseCode", "workflowState"]),
    assignments: diffCollection(
      prevCanvas.assignments,
      nextCanvas.assignments,
      ["id"],
      ["name", "dueAt", "pointsPossible", "score", "workflowState", "submitted", "htmlUrl"],
    ),
    announcements: diffCollection(
      prevCanvas.announcements,
      nextCanvas.announcements,
      ["id"],
      ["title", "message", "postedAt"],
    ),
    grades: diffCollection(
      prevCanvas.grades,
      nextCanvas.grades,
      ["courseId", "id"],
      ["currentScore", "finalScore", "currentGrade", "finalGrade"],
    ),
    files: diffCollection(
      prevCanvas.files,
      nextCanvas.files,
      ["id"],
      ["displayName", "updatedAt", "size", "contentType"],
    ),
    gradescopeCourses: diffCollection(prevGs.courses, nextGs.courses, ["id"], ["name", "shortName"]),
    gradescopeAssignments: diffCollection(
      prevGs.assignments,
      nextGs.assignments,
      ["id"],
      ["name", "status", "score", "maxScore", "dueAt"],
    ),
  };
}

export function isEmptyDiff(diff) {
  const groups = [
    diff?.courses,
    diff?.assignments,
    diff?.announcements,
    diff?.grades,
    diff?.files,
    diff?.gradescopeCourses,
    diff?.gradescopeAssignments,
  ];
  return groups.every((group) => !group?.added?.length && !group?.changed?.length && !group?.removed?.length);
}
