const CANVAS_ORIGIN = "https://canvas.ucsb.edu";
const GRADESCOPE_ORIGINS = new Set(["https://www.gradescope.com", "https://gradescope.com"]);

function allowedOrigin(url) {
  return url.origin === CANVAS_ORIGIN || GRADESCOPE_ORIGINS.has(url.origin);
}

export async function readGet(url, { accept = "*/*", fetchImpl = fetch } = {}) {
  const parsed = new URL(url, CANVAS_ORIGIN);
  if (!allowedOrigin(parsed)) {
    const error = new Error("blocked_origin");
    error.code = "blocked_origin";
    throw error;
  }
  const response = await fetchImpl(parsed.toString(), {
    method: "GET",
    credentials: "include",
    redirect: "follow",
    headers: { accept },
  });
  const finalUrl = new URL(response.url || parsed.toString());
  if (!allowedOrigin(finalUrl) && finalUrl.origin !== parsed.origin) {
    const error = new Error("blocked_redirect");
    error.code = "blocked_redirect";
    throw error;
  }
  return response;
}

export function nextLink(header, origin) {
  if (!header) return null;
  for (const part of String(header).split(",")) {
    const match = part.match(/<([^>]+)>;\s*rel="next"/);
    if (!match) continue;
    try {
      const url = new URL(match[1], origin);
      if (url.origin !== origin) return null;
      return url.toString();
    } catch {
      return null;
    }
  }
  return null;
}

export async function canvasList(path, { origin = CANVAS_ORIGIN, fetchImpl = fetch, maxPages = 20 } = {}) {
  const items = [];
  let url = new URL(path, origin);
  if (url.origin !== origin) return items;
  if (!url.searchParams.has("per_page")) url.searchParams.set("per_page", "50");
  for (let page = 0; page < maxPages; page += 1) {
    if (url.origin !== origin) break;
    const response = await readGet(url.toString(), { accept: "application/json", fetchImpl });
    if (response.status === 401 || response.status === 403) {
      const error = new Error("signed_out");
      error.code = "signed_out";
      throw error;
    }
    if (!response.ok) break;
    const body = await response.json();
    if (Array.isArray(body)) items.push(...body);
    const next = nextLink(response.headers.get("link") || response.headers.get("Link"), origin);
    if (!next) break;
    url = new URL(next);
  }
  return items;
}

export { CANVAS_ORIGIN, GRADESCOPE_ORIGINS };
