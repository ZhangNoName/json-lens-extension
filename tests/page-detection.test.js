import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { bindPageDetection, readJsonPage } from "../scripts/page-detection.js";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url)));
const script = readFileSync(new URL("../scripts/detect-json.js", import.meta.url), "utf8");
const workspace = "chrome-extension://lens/app.html";
const appSender = { id: "lens", url: workspace, tab: { id: 21 }, frameId: 0 };
const sourceSender = {
  id: "lens", url: "https://example.test/orders", tab: { id: 10, windowId: 3 },
  frameId: 0, documentId: "source-document"
};

function useBrowser(t) {
  let enabled = false;
  let scripts = [];
  const chrome = {
    runtime: { id: "lens", getURL: () => workspace },
    permissions: {
      contains: async () => enabled,
      request: async () => (enabled = true),
      remove: async () => { enabled = false; return true; }
    },
    scripting: {
      getRegisteredContentScripts: async () => scripts,
      registerContentScripts: async (items) => { scripts = items; },
      unregisterContentScripts: async () => { scripts = []; }
    }
  };
  globalThis.chrome = chrome;
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.chrome; delete globalThis.window; });
  return chrome;
}

test("website access is optional, requested by the checkbox and removed on disable", async (t) => {
  const chrome = useBrowser(t);
  assert.deepEqual(manifest.host_permissions, ["https://api.github.com/*"]);
  assert.deepEqual(manifest.optional_permissions, ["scripting"]);
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  assert.equal(manifest.content_scripts, undefined);
  const access = { permissions: manifest.optional_permissions, origins: manifest.optional_host_permissions };
  const request = t.mock.method(chrome.permissions, "request");
  const remove = t.mock.method(chrome.permissions, "remove");
  let change;
  const checkbox = { addEventListener: (_, handler) => { change = handler; } };
  const label = { hidden: true };
  const note = { hidden: true };
  await bindPageDetection({ checkbox, label, note, onError: assert.fail });
  assert.equal(label.hidden || note.hidden || checkbox.checked, false);
  assert.equal(request.mock.callCount(), 0);

  checkbox.checked = true;
  await change();
  assert.deepEqual(request.mock.calls[0].arguments[0], access);
  const [registered] = await chrome.scripting.getRegisteredContentScripts();
  assert.equal(registered.allFrames, false);
  assert.deepEqual(registered.matches, access.origins);
  assert.deepEqual(registered.js, ["scripts/detect-json.js"]);

  checkbox.checked = false;
  await change();
  assert.deepEqual(await chrome.scripting.getRegisteredContentScripts(), []);
  assert.deepEqual(remove.mock.calls[0].arguments[0], access);
});

test("denied permission or script registration failure leaves detection off", async (t) => {
  const chrome = useBrowser(t);
  let change;
  const checkbox = { addEventListener: (_, handler) => { change = handler; } };
  const onError = t.mock.fn();
  await bindPageDetection({ checkbox, label: {}, note: {}, onError });
  const request = t.mock.method(chrome.permissions, "request", async () => false);
  checkbox.checked = true;
  await change();
  assert.equal(checkbox.checked, false);
  assert.deepEqual(await chrome.scripting.getRegisteredContentScripts(), []);
  request.mock.restore();
  chrome.scripting.registerContentScripts = async () => { throw new Error("Registration failed"); };
  checkbox.checked = true;
  await change();
  assert.equal(checkbox.checked, false);
  assert.equal(await chrome.permissions.contains(), false);
  assert.equal(onError.mock.callCount(), 1);
});

test("the content script never visits the body of ordinary pages or nested frames", () => {
  for (const [contentType, nested] of [["text/html", false], ["text/plain", false], ["application/json", true]]) {
    const window = {};
    window.top = nested ? {} : window;
    runInNewContext(script, {
      window, location: { protocol: "https:" }, document: { contentType, querySelector: assert.fail }
    });
  }
});

test("only a trusted click allows a single read of the original unrounded JSON", async () => {
  const window = new EventTarget();
  window.top = window;
  let click, read;
  const button = {
    style: {}, addEventListener: (_, handler) => { click = handler; },
    remove() { this.isConnected = false; }
  };
  let reads = 0;
  let enabled = true;
  const pre = {
    childNodes: [{ get textContent() { reads++; return '{"id":9007199254740993}'; } }],
    before(node) { node.isConnected = true; }
  };
  runInNewContext(script, {
    window, location: { protocol: "https:", hostname: "example.test" }, navigator: { language: "en" },
    document: {
      contentType: "application/problem+json; charset=utf-8", createElement: () => button,
      querySelector: () => pre, addEventListener() {}, removeEventListener() {}
    },
    chrome: { runtime: {
      id: "lens", getURL: () => workspace, sendMessage: () => enabled,
      onMessage: { addListener(handler) { read = handler; } }
    } }
  });
  await new Promise(setImmediate);
  assert.equal(button.isConnected, true);
  pre.childNodes = [{ textContent: '{"id":9007199254740992}' }];
  const message = { type: "json-page-read" };
  await click({ isTrusted: false });
  read(message, appSender, assert.fail);
  await click({ isTrusted: true });
  read(message, sourceSender, assert.fail);
  assert.equal(reads, 0);
  read(message, appSender, (page) => {
    assert.equal(page.source, '{"id":9007199254740993}');
    assert.equal(page.sourceName, "example.test.json");
  });
  read(message, appSender, assert.fail);
  assert.equal(reads, 1);
  enabled = false;
  window.dispatchEvent(new Event("focus"));
  await new Promise(setImmediate);
  assert.equal(button.isConnected, false);
});

test("the background routes one import to its new tab and pins the source document", async (t) => {
  const chrome = useBrowser(t);
  const nativeTimeout = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (...args) => nativeTimeout(...args).unref());
  let receive;
  chrome.runtime.onMessage = { addListener(handler) { receive = handler; } };
  chrome.action = { onClicked: { addListener() {} } };
  chrome.tabs = {
    create: async (options) => {
      assert.deepEqual(options, { url: workspace, windowId: 3 });
      return appSender.tab;
    },
    sendMessage: async (tabId, message, options) => {
      assert.equal(tabId, sourceSender.tab.id);
      assert.equal(message.type, "json-page-read");
      assert.deepEqual(options, { documentId: sourceSender.documentId });
      return { source: "9007199254740993", sourceName: "example.test.json" };
    }
  };
  await import("../background.js");
  const open = () => new Promise(resolve => receive({ type: "json-page-open" }, sourceSender, resolve));
  chrome.runtime.sendMessage = (message) => new Promise(resolve => receive(message, appSender, resolve));
  assert.equal(await open(), false);
  await chrome.permissions.request();
  await chrome.scripting.registerContentScripts([{}]);
  assert.equal(await open(), true);
  const anotherTab = { ...appSender, tab: { id: 99 } };
  receive({ type: "json-page-claim" }, anotherTab, (request) => assert.equal(request, null));
  assert.equal((await readJsonPage()).source, "9007199254740993");
  assert.equal(await readJsonPage(), null);
  assert.equal(await open(), true);
  await chrome.permissions.remove();
  await assert.rejects(readJsonPage(), /unavailable/);
});
