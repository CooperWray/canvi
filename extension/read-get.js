const CANVAS_ORIGIN = "https://canvas.ucsb.edu";
const GRADESCOPE_ORIGINS = new Set(["https://www.gradescope.com", "https://gradescope.com"]);

function allowedOrigin(url) {
  return url.origin === CANVAS_ORIGIN || GRADESCOPE_ORIGINS.has(url.origin);
}

function fail(code) {
  return Object.assign(new Error(code), { code });
}

function classifyStatus(status) {
  if (status === 401) throw fail("signed_out");
  if (status === 403) throw fail("forbidden");
  if (status === 429) throw fail("rate_limited");
  if (status >= 500) throw fail("canvas_error");
}

export async function readGet(url, { accept = "*/*", fetchImpl = fetch, allowOffOriginBody = false } = {}) {
  const parsed = new URL(url, CANVAS_ORIGIN);
  if (!allowedOrigin(parsed)) throw fail("blocked_origin");
  const response = await fetchImpl(parsed.toString(), {
    method: "GET",
    credentials: "include",
    redirect: "follow",
    headers: { accept },
  });
  const finalUrl = new URL(response.url || parsed.toString());
  if (!allowOffOriginBody && !allowedOrigin(finalUrl) && finalUrl.origin !== parsed.origin) {
    throw fail("blocked_redirect");
  }
  classifyStatus(response.status);
  return response;
}

export async function readCanvasFile(url, { fetchImpl = fetch } = {}) {
  const parsed = new URL(url, CANVAS_ORIGIN);
  if (parsed.origin !== CANVAS_ORIGIN) throw fail("blocked_origin");
  return readGet(parsed.toString(), {
    accept: "application/pdf,*/*",
    fetchImpl,
    allowOffOriginBody: true,
  });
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
  let truncated = false;
  for (let page = 0; page < maxPages; page += 1) {
    if (url.origin !== origin) break;
    const response = await readGet(url.toString(), { accept: "application/json", fetchImpl });
    if (!response.ok) break;
    const body = await response.json();
    if (Array.isArray(body)) items.push(...body);
    const next = nextLink(response.headers.get("link") || response.headers.get("Link"), origin);
    if (!next) break;
    if (page === maxPages - 1) {
      truncated = true;
      break;
    }
    url = new URL(next);
  }
  items.truncated = truncated;
  return items;
}

export { CANVAS_ORIGIN, GRADESCOPE_ORIGINS };
