const form = document.getElementById("form");
const workerUrlInput = document.getElementById("workerUrl");
const tokenInput = document.getElementById("token");
const saved = document.getElementById("saved");

function originPattern(workerUrl) {
  const url = new URL(workerUrl);
  if (url.protocol !== "https:") throw new Error("https_required");
  return `${url.origin}/*`;
}

chrome.storage.local.get(["workerUrl", "token"]).then((stored) => {
  if (stored.workerUrl) workerUrlInput.value = stored.workerUrl;
  if (stored.token) tokenInput.value = stored.token;
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  saved.textContent = "";
  try {
    const workerUrl = workerUrlInput.value.trim().replace(/\/$/, "");
    const token = tokenInput.value.trim();
    const pattern = originPattern(workerUrl);
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      saved.textContent = "Chrome needs permission to reach that Worker origin.";
      return;
    }
    await chrome.storage.local.set({ workerUrl, token });
    saved.textContent = "Saved.";
  } catch {
    saved.textContent = "Use an https Worker URL.";
  }
});
