import { collectCanvas, downloadCanvasPdf } from "./canvas-collect.js";
import { collectGradescope } from "./gradescope-collect.js";
import { alreadyUploaded, headerValue } from "./upload-state.js";

const ALARM = "canvi-sync";
const CANVAS_ORIGIN = "https://canvas.ucsb.edu";
const GRADESCOPE_ORIGIN = "https://www.gradescope.com";

async function settings() {
  const stored = await chrome.storage.local.get(["workerUrl", "token", "lastSyncAt", "lastSyncError", "lastSyncSummary"]);
  return {
    workerUrl: typeof stored.workerUrl === "string" ? stored.workerUrl.replace(/\/$/, "") : "",
    token: typeof stored.token === "string" ? stored.token : "",
    lastSyncAt: stored.lastSyncAt || null,
    lastSyncError: stored.lastSyncError || null,
    lastSyncSummary: stored.lastSyncSummary || null,
  };
}

async function setStatus(patch) {
  await chrome.storage.local.set(patch);
}

function workerHeaders(token, extra = {}) {
  return { authorization: `Bearer ${token}`, ...extra };
}

function assertWorkerUrl(workerUrl) {
  const url = new URL(workerUrl);
  if (url.protocol !== "https:") {
    const error = new Error("invalid_worker");
    error.code = "invalid_worker";
    throw error;
  }
  return url.origin;
}

async function ensureTab(origin) {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  const existing = tabs.find((tab) => tab.id != null);
  if (existing) return { tabId: existing.id, created: false };
  const tab = await chrome.tabs.create({ url: `${origin}/`, active: false });
  await waitForTab(tab.id);
  return { tabId: tab.id, created: true };
}

function waitForTab(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("tab_timeout"));
    }, 20000);
    function onUpdated(id, info) {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }).catch(reject);
  });
}

async function collectFromTab(origin, message) {
  const payload = typeof message === "string" ? { type: message } : message;
  const { tabId, created } = await ensureTab(origin);
  try {
    const response = await chrome.tabs.sendMessage(tabId, payload);
    if (!response?.ok) {
      const error = new Error(response?.error || "tab_collect_failed");
      error.code = response?.error || "tab_collect_failed";
      throw error;
    }
    return response.data;
  } finally {
    if (created && tabId != null) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // The tab may already be closed.
      }
    }
  }
}

async function collectCanvasData() {
  try {
    return await collectCanvas();
  } catch (error) {
    if (error?.code !== "signed_out") throw error;
    return collectFromTab(CANVAS_ORIGIN, "canvi-collect-canvas");
  }
}

async function collectGradescopeData() {
  try {
    return await collectGradescope();
  } catch (error) {
    if (error?.code !== "signed_out") throw error;
    return collectFromTab(GRADESCOPE_ORIGIN, "canvi-collect-gradescope");
  }
}

async function downloadPdf(file) {
  try {
    return await downloadCanvasPdf(file);
  } catch (error) {
    if (error?.code !== "signed_out") throw error;
    const data = await collectFromTab(CANVAS_ORIGIN, { type: "canvi-download-pdf", file });
    return data?.bytes ? new Uint8Array(data.bytes) : null;
  }
}

async function uploadedIndex(workerUrl, token) {
  const response = await fetch(`${workerUrl}/v1/files`, { headers: workerHeaders(token) });
  if (response.status === 401) {
    const error = new Error("worker_unauthorized");
    error.code = "worker_unauthorized";
    throw error;
  }
  if (!response.ok) return [];
  const body = await response.json();
  return Array.isArray(body?.uploaded) ? body.uploaded : [];
}

async function uploadSnapshot(workerUrl, token, snapshot) {
  const response = await fetch(`${workerUrl}/v1/snapshot`, {
    method: "PUT",
    headers: workerHeaders(token, { "content-type": "application/json" }),
    body: JSON.stringify(snapshot),
  });
  if (!response.ok) {
    const error = new Error(response.status === 401 ? "worker_unauthorized" : "worker_snapshot_failed");
    error.code = error.message;
    throw error;
  }
}

async function uploadPdf(workerUrl, token, file, bytes) {
  const response = await fetch(`${workerUrl}/v1/files/${encodeURIComponent(file.id)}`, {
    method: "PUT",
    headers: workerHeaders(token, {
      "content-type": "application/pdf",
      "x-canvi-course-id": headerValue(file.courseId, 40),
      "x-canvi-course-name": headerValue(file.courseName),
      "x-canvi-display-name": headerValue(file.displayName || `${file.id}.pdf`, 240),
      "x-canvi-updated-at": headerValue(file.updatedAt, 40),
      "x-canvi-kind": file.kind === "homework" ? "homework" : "lecture",
    }),
    body: bytes,
  });
  if (!response.ok) {
    const error = new Error("worker_file_failed");
    error.code = "worker_file_failed";
    throw error;
  }
}

export async function runSync() {
  const { workerUrl, token } = await settings();
  if (!workerUrl || !token) {
    await setStatus({ lastSyncError: "missing_settings", lastSyncAt: new Date().toISOString() });
    return { ok: false, error: "missing_settings" };
  }
  try {
    assertWorkerUrl(workerUrl);
    const canvas = await collectCanvasData();
    let gradescope = { courses: [], assignments: [], unavailable: true };
    try {
      gradescope = await collectGradescopeData();
    } catch (error) {
      if (error?.code === "rate_limited") throw error;
      gradescope = { courses: [], assignments: [], unavailable: true };
    }
    const snapshot = {
      capturedAt: new Date().toISOString(),
      canvas,
      gradescope,
      partial: canvas.partial === true || gradescope.unavailable === true,
    };
    await uploadSnapshot(workerUrl, token, snapshot);
    const uploaded = await uploadedIndex(workerUrl, token);
    const pdfs = (canvas.files || []).filter((file) => file.pdf).slice(0, 40);
    let uploadedCount = 0;
    for (const file of pdfs) {
      if (alreadyUploaded(file, uploaded)) continue;
      const bytes = await downloadPdf(file);
      if (!bytes) continue;
      await uploadPdf(workerUrl, token, file, bytes);
      uploadedCount += 1;
    }
    await setStatus({
      lastSyncAt: snapshot.capturedAt,
      lastSyncError: snapshot.partial ? "partial" : null,
      lastSyncSummary: {
        courses: canvas.courses.length,
        assignments: canvas.assignments.length,
        filesUploaded: uploadedCount,
      },
    });
    return { ok: true, summary: { courses: canvas.courses.length, filesUploaded: uploadedCount } };
  } catch (error) {
    const code = error?.code || "sync_failed";
    await setStatus({ lastSyncError: code, lastSyncAt: new Date().toISOString() });
    return { ok: false, error: code };
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(ALARM, { periodInMinutes: 30 });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(ALARM, { periodInMinutes: 30 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) runSync();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "canvi-sync-now") {
    runSync().then(sendResponse);
    return true;
  }
  if (message?.type === "canvi-status") {
    settings().then(sendResponse);
    return true;
  }
  return false;
});
