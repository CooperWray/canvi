chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = typeof message === "string" ? message : message?.type;
  if (type === "canvi-collect-canvas") {
    import(chrome.runtime.getURL("canvas-collect.js"))
      .then((mod) => mod.collectCanvas())
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error?.code || "collect_failed" }));
    return true;
  }
  if (type === "canvi-download-pdf") {
    import(chrome.runtime.getURL("canvas-collect.js"))
      .then((mod) => mod.downloadCanvasPdf(message.file))
      .then((bytes) => sendResponse({ ok: true, data: { bytes: bytes ? Array.from(bytes) : null } }))
      .catch((error) => sendResponse({ ok: false, error: error?.code || "download_failed" }));
    return true;
  }
  return false;
});
