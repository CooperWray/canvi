function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function courseFilter(items, courseId) {
  if (!courseId) return items;
  return items.filter((item) => String(item?.courseId ?? item?.id ?? "") === String(courseId));
}

export function listCourses(snapshot) {
  return asArray(snapshot?.canvas?.courses);
}

export function listAssignments(snapshot, { courseId = "", upcoming = false, now = Date.now() } = {}) {
  let items = courseFilter(asArray(snapshot?.canvas?.assignments), courseId);
  if (upcoming) {
    items = items.filter((item) => {
      const due = Date.parse(item?.dueAt ?? "");
      return Number.isFinite(due) && due >= now;
    });
    items.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  }
  return items;
}

export function listAnnouncements(snapshot, { courseId = "" } = {}) {
  return courseFilter(asArray(snapshot?.canvas?.announcements), courseId);
}

export function listGrades(snapshot, { courseId = "" } = {}) {
  return courseFilter(asArray(snapshot?.canvas?.grades), courseId);
}

export function listGradescope(snapshot, { courseId = "" } = {}) {
  const courses = asArray(snapshot?.gradescope?.courses);
  const assignments = courseFilter(asArray(snapshot?.gradescope?.assignments), courseId);
  return {
    courses: courseId ? courses.filter((course) => String(course?.id ?? "") === String(courseId)) : courses,
    assignments,
  };
}

export function listFiles(snapshot, fileIndex, { courseId = "" } = {}) {
  const uploaded = courseFilter(asArray(fileIndex), courseId);
  const listed = courseFilter(asArray(snapshot?.canvas?.files), courseId);
  return { uploaded, listed };
}
