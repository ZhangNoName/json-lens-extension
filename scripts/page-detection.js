const access = { permissions: ["scripting"], origins: ["http://*/*", "https://*/*"] };
const detectionScript = {
  id: "json-lens-page",
  matches: access.origins,
  js: ["scripts/detect-json.js"],
  allFrames: false,
  runAt: "document_idle",
  persistAcrossSessions: true
};
const filter = { ids: [detectionScript.id] };

async function registered() {
  return (await chrome.scripting.getRegisteredContentScripts(filter)).length > 0;
}

export async function pageDetectionEnabled() {
  return await chrome.permissions.contains(access) && await registered();
}

async function enableDetection() {
  // Keep the permission request in the user's checkbox event, before any await.
  if (!await chrome.permissions.request(access)) return false;
  try {
    if (!await registered()) await chrome.scripting.registerContentScripts([detectionScript]);
    return true;
  } catch (error) {
    await chrome.permissions.remove(access);
    throw error;
  }
}

async function disableDetection() {
  try {
    if (await registered()) await chrome.scripting.unregisterContentScripts(filter);
  } finally {
    // Request and remove only the optional origins. GitHub API access is independent.
    if (!await chrome.permissions.remove(access) && await chrome.permissions.contains(access)) {
      throw new Error("Could not remove optional page access");
    }
  }
}

export function bindPageDetection({ checkbox, label, note, onError }) {
  if (!globalThis.chrome?.permissions?.request || !chrome.runtime?.id) return;
  label.hidden = note.hidden = false;

  async function refresh() {
    if (checkbox.disabled) return;
    checkbox.disabled = true;
    try {
      checkbox.checked = await pageDetectionEnabled();
    } catch {
      checkbox.checked = false;
      onError();
    } finally {
      checkbox.disabled = false;
    }
  }

  checkbox.addEventListener("change", async () => {
    checkbox.disabled = true;
    try {
      if (checkbox.checked) {
        checkbox.checked = await enableDetection();
      } else {
        await disableDetection();
      }
    } catch {
      checkbox.checked = false;
      onError();
    } finally {
      checkbox.disabled = false;
    }
  });
  window.addEventListener("focus", refresh);
  return refresh();
}

export async function readJsonPage() {
  if (!globalThis.chrome?.runtime?.id) return null;
  const request = await chrome.runtime.sendMessage({ type: "json-page-claim" });
  if (!request) return null;
  if (!request.documentId || !await pageDetectionEnabled()) throw new Error("Page unavailable");

  const page = await chrome.tabs.sendMessage(
    request.tabId,
    { type: "json-page-read" },
    { documentId: request.documentId }
  );
  if (typeof page?.source !== "string" || typeof page.sourceName !== "string") {
    throw new Error("JSON page has changed");
  }
  return { source: page.source, sourceName: page.sourceName };
}
