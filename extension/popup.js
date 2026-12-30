const statusEl = document.getElementById("status");
const button = document.getElementById("sync");

function render(status) {
  if (status?.lastSyncError && status.lastSyncError !== "partial") {
    statusEl.textContent = `Last sync failed: ${status.lastSyncError}`;
    return;
  }
  if (status?.lastSyncError === "partial" && status?.lastSyncAt) {
    statusEl.textContent = `Last sync ${status.lastSyncAt} was partial. Open Canvas and Gradescope, then sync again.`;
    return;
  }
  if (status?.lastSyncAt) {
    const summary = status.lastSyncSummary;
    const extra = summary ? ` · ${summary.courses} courses · ${summary.filesUploaded} new PDFs` : "";
    statusEl.textContent = `Last sync ${status.lastSyncAt}${extra}`;
    return;
  }
  statusEl.textContent = "No sync yet. Open options, paste the Worker URL and token, then sync.";
}

async function refresh() {
  const status = await chrome.runtime.sendMessage({ type: "canvi-status" });
  render(status);
}

button.addEventListener("click", async () => {
  button.disabled = true;
  statusEl.textContent = "Syncing…";
  const result = await chrome.runtime.sendMessage({ type: "canvi-sync-now" });
  button.disabled = false;
  if (!result?.ok) {
    statusEl.textContent = `Sync failed: ${result?.error || "unknown"}`;
    return;
  }
  await refresh();
});

refresh();
