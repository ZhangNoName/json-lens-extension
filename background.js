import { pageDetectionEnabled } from "./scripts/page-detection.js";

const workspaceUrl = chrome.runtime.getURL("app.html");
const pending = new Map();

chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: workspaceUrl }));

async function openFromPage(sender) {
  if (!sender.documentId || !await pageDetectionEnabled()) return false;
  const tab = await chrome.tabs.create({ url: workspaceUrl, windowId: sender.tab.windowId });
  // Only routing metadata lives here. The new tab asks the original document for
  // its text directly, once, without embedding the data or source URL in history.
  pending.set(tab.id, { tabId: sender.tab.id, documentId: sender.documentId });
  setTimeout(() => pending.delete(tab.id), 30000);
  return true;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return;
  if (message?.type === "json-page-claim" && sender.url === workspaceUrl) {
    const request = pending.get(sender.tab.id);
    pending.delete(sender.tab.id);
    respond(request ?? null);
    return;
  }
  if (!/^https?:\/\//.test(sender.url)) return;
  if (message?.type === "json-page-open" || message?.type === "json-page-enabled") {
    const response = message.type === "json-page-open" ? openFromPage(sender) : pageDetectionEnabled();
    response.then(respond, () => respond(false));
    return true;
  }
});
