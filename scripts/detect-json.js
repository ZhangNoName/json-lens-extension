(() => {
  if (window.top !== window || !/^https?:$/.test(location.protocol)) return;
  const mime = document.contentType.split(";")[0].trim().toLowerCase();
  if (!/^(?:application\/json|[^\s/]+\/[^\s/]+\+json)$/.test(mime)) return;

  const pre = document.querySelector("body > pre");
  if (!pre) return;
  // Keep references to the original text nodes. Chromium can replace them when
  // its built-in pretty printer is toggled. Read the text only after a click.
  const original = Array.from(pre.childNodes);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = navigator.language.startsWith("zh") ? "在 JSON Lens 中打开" : "Open in JSON Lens";
  button.style.cssText = "display:block;margin:8px;padding:5px 10px;border:0;border-radius:6px;" +
    "background:#0f766e;color:white;font:13px system-ui;cursor:pointer;user-select:none";

  let requestedUntil = 0;
  let stopped = false;
  function stop() {
    stopped = true;
    requestedUntil = 0;
    original.length = 0;
    button.remove();
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", refresh);
    window.removeEventListener("focus", refresh);
  }

  async function ask(type) {
    try {
      return await chrome.runtime.sendMessage({ type });
    } catch {
      return false;
    }
  }

  async function refresh() {
    if (document.hidden) return;
    if (await ask("json-page-enabled")) {
      if (!stopped && !button.isConnected) pre.before(button);
    } else stop();
  }

  button.addEventListener("click", async (event) => {
    if (!event.isTrusted || button.disabled) return;
    button.disabled = true;
    requestedUntil = Date.now() + 30000;
    if (!await ask("json-page-open")) stop();
    button.disabled = false;
  });

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== "json-page-read" || Date.now() > requestedUntil ||
        sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("app.html")) return;
    requestedUntil = 0;
    respond({
      source: original.map((node) => node.textContent).join(""),
      sourceName: location.hostname + ".json"
    });
  });
  window.addEventListener("pagehide", () => { requestedUntil = 0; });
  window.addEventListener("pageshow", refresh);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  refresh();
})();
