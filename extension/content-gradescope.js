chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const type = typeof message === "string" ? message : message?.type;
  if (type !== "canvi-collect-gradescope") return false;
  import(chrome.runtime.getURL("gradescope-collect.js"))
    .then((mod) => mod.collectGradescope())
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error?.code || "collect_failed" }));
  return true;
});
