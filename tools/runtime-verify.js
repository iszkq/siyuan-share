// 端到端运行时验证：在 jsdom 里真实执行生成的静态页脚本，
// 验证限时/密码软校验三条关键路径。零外部服务依赖。
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(ROOT, "index.js"), "utf8");
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("  PASS  " + name + (detail ? "  " + detail : "")); }
  else { fail++; console.log("  FAIL  " + name + (detail ? "  " + detail : "")); }
}

// 在沙箱里加载插件源码，拿到 gate/渲染函数
const stubPlugin = class {};
const sandbox = {
  exports: {}, module: { exports: {} }, console, setTimeout, clearTimeout,
  TextEncoder, TextDecoder, Uint8Array, Uint8ClampedArray, FormData: class {}, Blob: class {},
  Headers, fetch: function () {}, btoa, atob, navigator: {},
  window: { addEventListener: function () {}, removeEventListener: function () {} },
  document: {},
  require: function (name) {
    if (name !== "siyuan") throw new Error("unexpected require " + name);
    return { Plugin: stubPlugin, Dialog: class {}, showMessage: function () {}, fetchPost: function () {},
      getActiveEditor: function () {}, getAllEditor: function () { return []; },
      platformUtils: {}, Constants: { SIYUAN_APPID: "verify" } };
  }
};
vm.createContext(sandbox);
vm.runInContext(source + "\n;globalThis.__api={PAGE_CSS,PAGE_SKELETON,renderPage,pageResources,makeGate,gateHash,normalizeContent,qrMatrix,formatPageUrl};", sandbox);
const api = sandbox.__api;

const settings = { domain: "https://note.imask.cc", pathPrefix: "public", theme: "auto", staticDir: "_static",
  math: "off", highlight: "off", singleFile: false, imageMode: "folder", imageLazy: false };
const content = '<p class="sy-doc__block">这是受保护的正文内容 SECRET_MARKER。</p>';

function buildHtml(gate, gated) {
  const res = api.pageResources(settings, {}, "https://note.imask.cc/public/demo/", gate, "demo");
  return api.renderPage({ title: "受保护文档", summary: "", author: "", pageUrl: "https://note.imask.cc/public/demo/",
    notebook: "", updatedAt: "2026-11-16", words: 10, head: res.head, scripts: res.scripts,
    content: content, gated: !!gated, theme: "auto" });
}

function runScripts(html, setup) {
  const dom = new JSDOM(html, { runScripts: "outside-only", url: "https://note.imask.cc/public/demo/" });
  if (setup) setup(dom.window);
  const scripts = Array.from(dom.window.document.querySelectorAll("script"));
  let session = {};
  Object.defineProperty(dom.window, "sessionStorage", { value: {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(session, k) ? session[k] : null; },
    setItem: function (k, v) { session[k] = String(v); },
    removeItem: function (k) { delete session[k]; }
  }, configurable: true });
  for (const s of scripts) {
    if (!s.textContent || !s.textContent.trim()) continue;
    try { dom.window.eval(s.textContent); } catch (e) { /* 部分为外链脚本占位 */ }
  }
  // 触发 DOMContentLoaded（脚本用 ready 包装）
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded", { bubbles: true }));
  return { dom: dom, session: function () { return session; } };
}

console.log("\n[A] 密码保护页：错误密码不解锁，正确密码解锁");
const pin = "1357";
const gate = api.makeGate({ expireMode: "off", password: pin }, {});
const html = buildHtml(gate, true);
let env = runScripts(html);
let doc = env.dom.window.document;
check("初始出现密码遮罩", !!doc.querySelector(".sy-gate"));
check("初始正文仍在 template 未进 DOM", !doc.body.textContent.includes("SECRET_MARKER"));
check("初始 body 带 sy-locked", doc.body.classList.contains("sy-locked"));
// 输错密码
const input = doc.querySelector(".sy-gate__input");
const submit = doc.querySelector(".sy-gate__submit");
input.value = "0000";
submit.click();
check("错误密码：遮罩仍在", !!doc.querySelector(".sy-gate"));
check("错误密码：显示错误提示", (doc.querySelector(".sy-gate__error") || {}).textContent !== "");
// 输对密码
input.value = pin;
submit.click();
check("正确密码：遮罩移除", !doc.querySelector(".sy-gate"));
check("正确密码：正文搬入 DOM", doc.body.textContent.includes("SECRET_MARKER"));
check("正确密码：body 解除 sy-locked", !doc.body.classList.contains("sy-locked"));
check("正确密码：sessionStorage 记录通过态", Object.values(env.session()).length === 1);

console.log("\n[B] 密码保护页：sessionStorage 命中自动解锁");
let env2 = runScripts(html);
// 预置会话后重新执行
let session2 = {};
{
  const dom = new JSDOM(html, { runScripts: "outside-only", url: "https://note.imask.cc/public/demo/" });
  session2 = {};
  Object.defineProperty(dom.window, "sessionStorage", { value: {
    getItem: function (k) { return session2[k] != null ? session2[k] : null; },
    setItem: function (k, v) { session2[k] = String(v); },
    removeItem: function (k) { delete session2[k]; }
  }, configurable: true });
  session2["ss_pass_demo"] = gate.passHash;
  for (const s of Array.from(dom.window.document.querySelectorAll("script"))) {
    if (s.textContent && s.textContent.trim()) { try { dom.window.eval(s.textContent); } catch (e) {} }
  }
  dom.window.document.dispatchEvent(new dom.window.Event("DOMContentLoaded", { bubbles: true }));
  check("会话已解锁：无遮罩", !dom.window.document.querySelector(".sy-gate"));
  check("会话已解锁：正文可见", dom.window.document.body.textContent.includes("SECRET_MARKER"));
}

console.log("\n[C] 无密码 gate：正文直接可见（限时分享已移除，暂停页由插件侧整体替换）");
const okGate = null;
const okHtml = buildHtml(okGate, false);
const env4 = runScripts(okHtml);
check("无密码页正文可见", env4.dom.window.document.body.textContent.includes("SECRET_MARKER"));
check("无密码页无遮罩", !env4.dom.window.document.querySelector(".sy-gate"));

console.log("\n[D] Custom password and width controls");
const customPassword = " \u8d44\u6599 Plan-27! ";
const customGate = api.makeGate({ password: customPassword }, {});
const customPage = buildHtml(customGate, true);
const customView = runScripts(customPage).dom.window;
const customDoc = customView.document;
const customInput = customDoc.querySelector(".sy-gate__input");
const customToggle = customDoc.querySelector(".sy-gate__toggle");
const customSubmit = customDoc.querySelector(".sy-gate__submit");
check("Visitor defaults to a masked input without a numeric keypad restriction", customInput.type === "password" && !customInput.hasAttribute("inputmode"));
customSubmit.click();
check("Blank password shows a visible error", customDoc.querySelector(".sy-gate__error").dataset.show === "true");
customInput.value = customPassword;
customToggle.click();
check("Visitor reveal preserves the exact value", customInput.type === "text" && customInput.value === customPassword &&
  customToggle.getAttribute("aria-pressed") === "true");
customToggle.click();
check("Visitor can hide the password again", customInput.type === "password" && customInput.value === customPassword);
customInput.dispatchEvent(new customView.KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
check("Confirming IME input does not prematurely submit the password", !!customDoc.querySelector(".sy-gate"));
customInput.dispatchEvent(new customView.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
check("A mixed password with Unicode, symbols and spaces unlocks without appearing in source", !customDoc.querySelector(".sy-gate") &&
  customDoc.body.textContent.includes("SECRET_MARKER") && !customPage.includes(customPassword));
const layoutDoc = env4.dom.window.document;
const cycle = layoutDoc.querySelector('[data-action="cycle-width"]');
check("New pages default to the middle width with no directory or directory button", layoutDoc.documentElement.dataset.width === "wide" &&
  !layoutDoc.querySelector("#sy-toc, .sy-toc-toggle, .sy-scrim"));
const widths = [];
for (let i = 0; i < 3; i++) { cycle.click(); widths.push(layoutDoc.documentElement.dataset.width); }
check("Width control cycles from wide to full, standard, then wide", widths.join() === "full,standard,wide");

console.log("\n[E] 二维码可被标准解码器识别（jsQR 交叉验证）");
let jsQR = null;
try { jsQR = require("jsqr"); } catch (e) { /* 可选依赖：未安装则跳过 */ }
if (jsQR) {
  function toImage(text) {
    const m = api.qrMatrix(text), q = 4, S = 8, dim = (m.size + q * 2) * S;
    const data = new Uint8ClampedArray(dim * dim * 4);
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const mx = Math.floor(x / S) - q, my = Math.floor(y / S) - q;
        const dark = mx >= 0 && mx < m.size && my >= 0 && my < m.size && m.modules[my][mx];
        const i = (y * dim + x) * 4, v = dark ? 0 : 255;
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
      }
    }
    return { data: data, w: dim, h: dim };
  }
  const urls = [
    "https://note.imask.cc/public/abc123/",
    "https://note.imask.cc/public/my-weekly-note-2026/",
    "https://example.com/s/中文路径/"
  ];
  urls.forEach(function (u) {
    const img = toImage(u);
    const decoded = jsQR(img.data, img.w, img.h);
    check("二维码解码一致: " + u, !!decoded && decoded.data === u, decoded ? decoded.data : "no decode");
  });
} else {
  console.log("  SKIP  jsQR 未安装（npm install jsqr --no-save 后可重跑）");
}

console.log("\n[F] 就地应用分享权限：正文保留 / 链接不变 / 状态正确");
{
  let src2 = source.replace(/async function putBytes\(path, content, isDir\) \{[\s\S]*?\n\}/,
    "async function putBytes(path, content, isDir) { if (!isDir) globalThis.__written[path]=content; return true; }\n");
  const written = {};
  const fixture = new JSDOM('<div id="editor-title">A: B<style>.protyle-content::highlight(search-mark-test) { color: red; }</style></div>');
  const editor = { protyle: { block: { rootID: "d1", boxID: "box1" },
    title: { element: fixture.window.document.querySelector("#editor-title") } } };
  const i18n = JSON.parse(fs.readFileSync(path.join(ROOT, "i18n", "en_US.json"), "utf8"));
  let folderApi = null;
  let docInfoAvailable = true;
  let exportCount = 0;
  let failRemote = false;
  let revision = "20261224121500";
  let exportName = "A: B";
  let exportFolder = "html-d1-demo";
  let notebookLocked = false;
  let exportContent = "<h1>A: B</h1><p>Example body</p>";
  const exportedFiles = new Map();
  const readPaths = [];
  const removed = [];
  const vpsWrites = new Map();
  const sb2 = {
    exports: {}, module: { exports: {} }, console, setTimeout, clearTimeout,
    TextEncoder, TextDecoder, Uint8Array, Uint8ClampedArray, FormData, Blob,
    Headers, fetch: async function (url, options) {
      if (url === "/api/file/getFile") {
        const path = JSON.parse(options.body).path;
        readPaths.push(path);
        const file = exportedFiles.get(path);
        if (!file) return new Response(JSON.stringify({ code: 404, msg: "missing", data: null }),
          { headers: { "Content-Type": "application/json" } });
        return new Response(file.bytes, { headers: { "Content-Type": file.type, "Content-Disposition": "attachment" } });
      }
      if (url === "http://example.test:6806/api/file/putFile") {
        const file = options.body.get("file");
        if (file) vpsWrites.set(options.body.get("path"), { bytes: new Uint8Array(await file.arrayBuffer()), type: file.type });
        return new Response(JSON.stringify({ code: 0 }));
      }
      if (url.startsWith("http://example.test:6806/public/")) {
        const path = "/data" + decodeURIComponent(new URL(url).pathname) + "index.html";
        const file = vpsWrites.get(path);
        return file ? new Response(file.bytes) : new Response(null, { status: 404 });
      }
      if (url !== "http://example.test:6806/api/file/removeFile") throw new Error("Unexpected remote request: " + url);
      if (failRemote) return new Response(JSON.stringify({ code: -1, msg: "Remote failure" }));
      removed.push(["vps", JSON.parse(options.body).path]);
      return new Response(JSON.stringify({ code: 0 }));
    }, btoa, atob, navigator: {}, __written: written,
    window: { crypto: fixture.window.crypto, addEventListener: function () {}, removeEventListener: function () {} }, document: { createElement: fixture.window.document.createElement.bind(fixture.window.document) },
    DOMParser: fixture.window.DOMParser,
    require: function (name) {
      if (name !== "siyuan") throw new Error(name);
      return { Plugin: class { constructor() { this.i18n = i18n; } }, Dialog: class {}, showMessage: function () {},
        fetchPost: function (url, data, success, _headers, failure) {
          if (folderApi && folderApi(url, data, success, failure)) return;
          if (url === "/api/block/getDocInfo") {
            if (docInfoAvailable && data.id === "d1") success({ code: 0, data: { name: exportName, ial: { updated: revision } } });
            else failure({ code: -1, msg: "Unavailable" });
          } else if (url === "/api/export/exportHTML") {
            exportCount++;
            if (notebookLocked) failure({ code: -1, msg: "Notebook is locked" });
            else success({ code: 0, data: { name: "A_ B", folder: exportFolder, content: exportContent } });
          } else if (url === "/api/file/removeFile") {
            removed.push(["local", data.path]);
            for (const path of Object.keys(written)) if (path === data.path || path.startsWith(data.path + "/")) delete written[path];
            success({ code: 0 });
          }
          else throw new Error("unexpected request " + url);
        },
        getActiveEditor: function () { return editor; }, getAllEditor: function () { return []; },
        platformUtils: {}, Constants: { SIYUAN_APPID: "verify" } };
    }
  };
  vm.createContext(sb2);
  vm.runInContext(src2 + "\n;globalThis.__cls=StaticSharePlugin;", sb2);
  const inst = new sb2.__cls();
  inst.settings = { domain: "https://note.imask.cc", pathPrefix: "public", theme: "auto", presentation: "editorial",
    footerBrand: "署名", footerNote: "说明", password: "",
    singleFile: false, math: "off", highlight: "off", staticDir: "_static" };
  inst.state = { pages: { abc: { docId: "d1", docName: "测试", protected: false, updatedAt: 1 } }, slugs: { d1: "abc" } };
  inst.sharedAssets = {}; inst.log = function () {}; inst.saveState = function () { return Promise.resolve(); };
  const result = { ok: true, slug: "abc", url: "https://note.imask.cc/public/abc/", title: "测试", doc: { id: "d1", name: "测试" },
    renderArgs: { title: "测试", summary: "", notebook: "", updatedAt: "2026-11-16", words: 10,
      content: "<p>正文标记 SECRET</p>", pageUrl: "https://note.imask.cc/public/abc/", theme: "auto",
      footerBrand: "署名", footerNote: "说明", slug: "abc", pageDir: "/data/public/abc" } };
  (async function () {
    const ok1 = await inst.applyShareProtection(result, { password: "1357" });
    const html = written["/data/public/abc/index.html"] || "";
    const pg = inst.state.pages.abc;
    check("应用权限返回成功", ok1 === true);
    check("正文保留（未重新导出）", html.indexOf("SECRET") >= 0);
    check("受保护正文进单层 template（无双包裹）",
      html.indexOf("sy-gated-content") >= 0 && (html.match(/<template id="sy-gated-content">/g) || []).length === 1);
    check("页脚字段随就地重渲染保留", html.indexOf("署名") >= 0 && html.indexOf("说明") >= 0);
    check("state 标记已设密码", pg.protected === true);
    check("state 保存哈希与盐", !!(pg.passHash && pg.passSalt));
    const resultView = runScripts(html).dom.window.document;
    const resultInput = resultView.querySelector(".sy-gate__input");
    if (resultInput) {
      resultInput.value = "1357";
      resultView.querySelector(".sy-gate__submit").click();
    }
    check("Applying a password in the result panel writes a usable visitor prompt", resultInput &&
      !resultView.querySelector(".sy-gate") && resultView.body.textContent.includes("SECRET"));
    check("链接 slug 不变", result.url === "https://note.imask.cc/public/abc/");
    const ok2 = await inst.applyShareProtection(result, { password: "" });
    const html2 = written["/data/public/abc/index.html"] || "";
    check("清除保护后正文直接可见", ok2 && html2.indexOf("sy-gated-content") < 0 && html2.indexOf("SECRET") >= 0);
    check("清除后 state 标记复位", inst.state.pages.abc.protected === false);
    console.log("\n[G] Share title and existing-link dialog");
    inst.cancelled = false;
    inst.state.pages.abc.url = "https://example.test/share/already-published/";
    inst.state.pages.abc.publishedAt = Date.now();
    const current = inst.currentDoc();
    check("Toolbar target does not contain editor CSS", current.id === "d1" && !current.name);
    const refreshed = await inst.publishOne(current, 0, { quiet: true });
    const published = new JSDOM(refreshed.html).window.document;
    check("Share title preserves punctuation from document info", refreshed.title === "A: B" &&
      published.querySelector("h1").textContent.trim() === "A: B" && !published.title.includes("search-mark"));
    check("Sharing again keeps the existing link", refreshed.slug === "abc" &&
      refreshed.url === "https://example.test/share/already-published/");
    docInfoAvailable = false;
    inst.settings.password = "2468";
    const fallback = await inst.publishOne({ id: "d1", name: "stale .protyle-content::highlight(...)" }, 0, { quiet: true });
    check("Unavailable document info falls back to the clean export name", fallback.title === "A_ B");
    check("Changing the default password does not lock an existing public link", !inst.state.pages.abc.protected);
    const savedPage = inst.state.pages.abc;
    savedPage.protected = true;
    savedPage.passHash = "existing-hash";
    savedPage.passSalt = "existing-salt";
    await inst.publishOne(current, 0, { quiet: true });
    check("Overwriting preserves the existing password even when the default changes", inst.state.pages.abc.protected &&
      inst.state.pages.abc.passHash === "existing-hash" && inst.state.pages.abc.passSalt === "existing-salt");

    const page = inst.state.pages.abc;
    page.url = "https://example.test/share/already-published/";
    page.docName = "Stale editor CSS .protyle-content::highlight(...)";
    let dialog;
    let closed;
    inst.openDialog = function (_title, content) {
      dialog = new JSDOM(content).window.document;
      closed = false;
      return { element: dialog, destroy: function () { closed = true; } };
    };
    const menu = [];
    inst.buildTopbarMenu({ addItem: function (item) { menu.push(item); } });
    check("Published document offers close, view and settings", menu[0].label === i18n["menu.closeShare"] &&
      menu[1].label === i18n["menu.viewShare"] && menu[2].label === i18n["menu.shareInfo"]);
    page.paused = true;
    menu.length = 0;
    inst.buildTopbarMenu({ addItem: function (item) { menu.push(item); } });
    check("Paused share offers to turn sharing back on", menu[0].label === i18n["menu.openShare"] && menu[1].disabled);
    page.paused = false;

    const before = exportCount;
    inst.shareDocument(current);
    const urlField = dialog.querySelector("input[readonly]");
    const button = (action) => dialog.querySelector('[data-ss-existing="' + action + '"]');
    check("Existing share opens with original URL and direct actions without exporting", urlField.value === page.url &&
      !!button("copy") && !!button("open") && before === exportCount);
    check("Existing settings do not offer overwrite or version choices", !dialog.querySelector('input[type="radio"]') &&
      dialog.body.textContent.includes(i18n["share.updatePage"]) && !dialog.body.textContent.includes(".protyle-content"));
    const input = () => dialog.querySelector("#ss-existing-password");
    check("Password field is masked and does not expose the currently stored code or hash", input().type === "password" &&
      input().value === "" && !dialog.body.innerHTML.includes("existing-hash") && dialog.body.textContent.includes(i18n["share.passwordSet"]));
    button("dismiss").click();
    check("Closing settings does not republish or turn sharing off", closed && before === exportCount && inst.state.pages.abc === page);
    inst.shareDocument(current);
    await button("save").onclick();
    check("Blank field leaves the password and existing URL unchanged", inst.state.pages.abc.passHash === "existing-hash" &&
      inst.state.pages.abc.url === page.url);
    inst.shareDocument(current);
    const reveal = dialog.querySelector('[data-ss-show-password="ss-existing-password"]');
    input().value = "New access!";
    reveal.click();
    check("Share settings can reveal a new password without exposing the old one", input().type === "text" && input().value === "New access!");
    reveal.click();
    check("Hiding a password in share settings does not change it", input().type === "password" && input().value === "New access!");
    const invalidCount = exportCount;
    input().value = " ";
    await button("save").onclick();
    check("Invalid password does not publish", !closed && exportCount === invalidCount);
    input().value = customPassword;
    await button("save").onclick();
    check("New password takes effect on the same share", closed && inst.state.pages.abc.url === page.url &&
      api.gateHash(customPassword, inst.state.pages.abc.passSalt) === inst.state.pages.abc.passHash);
    inst.shareDocument(current);
    const clear = dialog.querySelector("[data-ss-clear-password]");
    const hideOnClear = dialog.querySelector('[data-ss-show-password="ss-existing-password"]');
    hideOnClear.click();
    clear.checked = true;
    clear.onchange();
    check("Removing the password masks and disables the input and its toggle", input().type === "password" && input().disabled && hideOnClear.disabled);
    await button("save").onclick();
    check("Clear password removes protection even when a default password is configured", input().disabled &&
      !inst.state.pages.abc.protected && !inst.state.pages.abc.passHash);

    inst.settings.linkFormat = "{domain}/{prefix}/{slug}/";
    inst.saveSettings = () => Promise.resolve();
    inst.offerFooterApply = () => {};
    inst.showSettings();
    const defaultPassword = dialog.querySelector("#ss-default-password");
    const defaultReveal = dialog.querySelector('[data-ss-show-password="ss-default-password"]');
    check("Default password is not exposed when opening plugin settings", defaultPassword.value === "" && defaultPassword.type === "password");
    defaultPassword.value = customPassword;
    defaultReveal.click();
    check("Plugin settings can reveal the newly typed default password", defaultPassword.type === "text" && defaultPassword.value === customPassword);
    dialog.querySelector('[data-ss-action="save"]').click();
    await Promise.resolve();
    check("Plugin settings support a custom default password", inst.settings.password === customPassword);
    inst.showSettings();
    dialog.querySelector('[data-ss-action="save"]').click();
    await Promise.resolve();
    check("Leaving the default field blank keeps its current password", inst.settings.password === customPassword);
    inst.showSettings();
    dialog.querySelector('[data-ss-default-clear-password]').click();
    dialog.querySelector('[data-ss-action="save"]').click();
    await Promise.resolve();
    check("An explicit clear action removes the default password", inst.settings.password === "");

    console.log("\n[H] Turning sharing off and back on");
    const oldLink = inst.state.pages.abc.url;
    await inst.closeShare("abc");
    check("Turning off deletes the original page folder and retires the slug", inst.state.retired.abc && !inst.state.pages.abc &&
      !inst.state.slugs.d1 && !written["/data/public/abc/index.html"] &&
      removed.some((item) => item[0] === "local" && item[1] === "/data/public/abc"));
    check("A retired slug cannot be reused, even by another document", inst.uniqueSlug("abc") !== "abc");
    check("A stale settings dialog cannot publish a retired URL", await inst.publishOne(current, 0, { quiet: true, slug: "abc" })
      .then(() => false, () => true) && !written["/data/public/abc/index.html"]);
    const reopened = await inst.publishOne(current, 0, { quiet: true });
    check("Opening sharing again creates a different link and leaves the old link retired", reopened.url !== oldLink &&
      reopened.slug !== "abc" && /-[a-f0-9]{16}$/.test(reopened.slug) && !written["/data/public/abc/index.html"]);
    inst.state.pages[reopened.slug].target = "vps:http://example.test:6806";
    check("A share cannot be turned off against the wrong publishing destination", await inst.closeShare(reopened.slug)
      .then(() => false, () => true) && !!inst.state.pages[reopened.slug]);
    inst.settings.storageMode = "vps";
    inst.settings.remoteBase = "http://example.test:6806";
    inst.settings.remoteToken = "test-only";
    failRemote = true;
    check("A failed VPS deletion retains the active link for retry", await inst.closeShare(reopened.slug)
      .then(() => false, () => true) && inst.state.slugs.d1 === reopened.slug && !inst.state.retired[reopened.slug]);
    failRemote = false;
    await inst.closeShare(reopened.slug);
    const folder = "/data/public/" + reopened.slug;
    check("VPS mode removes the whole shared folder in both locations", removed.some((item) => item[0] === "vps" && item[1] === folder) &&
      removed.some((item) => item[0] === "local" && item[1] === folder) && inst.state.retired[reopened.slug]);
    console.log("\n[I] Exported media and uploaded files");
    inst.settings.storageMode = "local";
    inst.settings.password = "";
    inst.settings.imageMode = "folder";
    docInfoAvailable = true;
    const exportRoot = "/temp/export/html-d1-demo/assets/";
    const officeName = "\u9879\u76ee \u9644\u4ef6.docx";
    const files = [
      ["one.png", [137, 80, 78, 71], "image/png"], ["two.png", [137, 80, 78, 71, 2], "image/png"],
      [officeName, [80, 75, 3, 4, 7], "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["nested/other%20files.zip", [80, 75, 3, 4, 8], "application/zip"],
      ["status.json", new TextEncoder().encode('{"code":42,"msg":"example","data":null}'), "application/json"],
      ["manual.pdf", [37, 80, 68, 70], "application/pdf"],
      ["report.xls", [208, 207, 17, 224], "application/vnd.ms-excel"]
    ];
    for (const [name, bytes, type] of files) exportedFiles.set(exportRoot + name, { bytes: new Uint8Array(bytes), type });
    exportContent = '<p>Before automatic refresh</p><p><img src="assets/one.png" alt="image">' +
      '<img src="assets/two.png" alt="A useful description"></p><figure><img src="assets/one.png" alt="image">' +
      '<figcaption>Actual caption</figcaption></figure><p><a href="assets/one.png"><img src="assets/one.png"></a></p>' +
      '<div data-type="NodeSuperBlock" data-sb-layout="col"><p><img src="assets/one.png"></p>' +
      '<p><img src="assets/two.png"></p></div>' +
      '<p><a id="office" href="/assets/' + encodeURIComponent(officeName) + '">Office</a> ' +
      '<a id="zip" href="assets/nested/other%20files.zip">ZIP</a> <a id="json" href="assets/status.json">JSON</a> ' +
      '<a href="assets/report.xls">Excel</a> <a id="pdf" href="assets/manual.pdf#page=2">PDF</a> <a id="active" href="assets/unsafe.html">Blocked</a> ' +
      '<a id="invalid" href="assets/nested/%2Finvalid.zip">Invalid</a></p>';
    let persisted;
    inst.loadData = (key) => Promise.resolve(key === "state" && JSON.parse(JSON.stringify(persisted)));
    inst.saveData = async (key, value) => { if (key === "state") persisted = JSON.parse(JSON.stringify(value)); };
    inst.saveState = () => inst.saveData("state", inst.state);
    const media = await inst.publishOne(current, 0, { quiet: true });
    const mediaDir = "/data/public/" + media.slug;
    const mp = new JSDOM(media.html).window.document;
    check("Only actual captions are displayed, and alt text is retained", mp.querySelectorAll("figcaption").length === 1 &&
      mp.querySelector("figcaption").textContent === "Actual caption" && mp.querySelector('[alt="image"]'));
    check("Images in the same paragraph stay in one row and linked images stay links", mp.querySelectorAll(".sy-image-row > img").length === 2 &&
      !mp.querySelector("a img").hasAttribute("data-ss-image"));
    check("Horizontal image superblocks preserve their columns", mp.querySelectorAll(".sy-image-columns > figure").length === 2);
    check("Office links use public relative URLs and download the unchanged bytes", mp.querySelector("#office").getAttribute("href") ===
      "assets/" + encodeURIComponent(officeName) && mp.querySelector("#office").download === officeName &&
      written[mediaDir + "/assets/" + officeName].join() === "80,75,3,4,7");
    check("Encoded filenames in the export cache are resolved and served with a canonical URL",
      written[mediaDir + "/assets/nested/other files.zip"].join() === "80,75,3,4,8" &&
      readPaths.includes(exportRoot + "nested/other%20files.zip") && mp.querySelector("#zip").hasAttribute("download"));
    check("JSON attachments with an application code are copied as files, while PDF retains page anchors",
      new TextDecoder().decode(written[mediaDir + "/assets/status.json"]) === '{"code":42,"msg":"example","data":null}' &&
      mp.querySelector("#pdf").getAttribute("href") === "assets/manual.pdf#page=2" && !mp.querySelector("#pdf").hasAttribute("download"));
    check("Only supported references are copied", media.missing === 0 && media.writtenImages === files.length &&
      !mp.querySelector("#active").hasAttribute("href") && !mp.querySelector("#invalid").hasAttribute("href"));
    const view = runScripts(media.html, (window) => {
      window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
      window.HTMLDialogElement.prototype.close = function () {
        this.removeAttribute("open"); this.dispatchEvent(new window.Event("close"));
      };
    });
    const viewDoc = view.dom.window.document;
    const thumb = viewDoc.querySelector(".sy-image-row img");
    Object.defineProperty(thumb, "naturalWidth", { value: 260 });
    thumb.click();
    const overlay = viewDoc.querySelector("dialog.sy-image-preview");
    check("Clicking a picture opens a larger preview", overlay.open && overlay.querySelector("img").src === thumb.src);
    overlay.querySelector(".sy-image-preview__tools button:last-child").click();
    check("Closing the preview restores keyboard focus", !overlay.open && viewDoc.activeElement === thumb);
    thumb.dispatchEvent(new view.dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    check("Standalone pictures can also be opened with the keyboard", overlay.open);
    inst.settings.imageMode = "inline";
    const inline = await inst.publishOne(current, 0, { quiet: true, slug: media.slug, autoUpdate: true, password: "3131" });
    const inlineDoc = new JSDOM(inline.html).window.document.querySelector("template").content;
    check("Inline mode embeds standalone images but retains linked images and attachments",
      inlineDoc.querySelector('img[alt="A useful description"]').src.startsWith("data:image/png;base64,") &&
      !!written[mediaDir + "/assets/" + officeName] && !!written[mediaDir + "/assets/one.png"] && !written[mediaDir + "/assets/two.png"]);

    console.log("\n[J] Automatic refresh of the original URL");
    const oldHash = inst.state.pages[media.slug].passHash;
    inst.autoUpdateStopped = false;
    const beforeRefresh = exportCount;
    await inst.checkAutoUpdates();
    check("An unchanged document does not trigger another export", exportCount === beforeRefresh);
    exportName = "Renamed document";
    revision = "20261224121501";
    exportContent = '<p>Automatically updated body</p><p><a href="assets/' + encodeURIComponent(officeName) + '">Office</a></p>';
    await inst.checkAutoUpdates();
    check("New saved content replaces the original page without changing its password or URL", exportCount === beforeRefresh + 1 &&
      written[mediaDir + "/index.html"].includes("Automatically updated body") && inst.state.pages[media.slug].url === media.url &&
      persisted.pages[media.slug].passHash === oldHash && persisted.pages[media.slug].docName === exportName);
    check("Removed attachments are cleaned up after a successful refresh", !written[mediaDir + "/assets/status.json"] &&
      !!written[mediaDir + "/assets/" + officeName]);
    const lastGoodPage = written[mediaDir + "/index.html"];
    revision = "20261224121502";
    exportContent += '<a href="assets/missing.pptx">Unavailable</a>';
    await inst.checkAutoUpdates();
    check("A missing attachment does not replace the last good automatic page and triggers retry backoff",
      written[mediaDir + "/index.html"] === lastGoodPage && inst.autoUpdateRetry.has(media.slug));
    inst.autoUpdateRetry.clear();
    const beforeClose = exportCount;
    delete persisted.pages[media.slug];
    delete persisted.slugs.d1;
    await inst.checkAutoUpdates();
    check("An automatic refresh on a stale client does not recreate a closed share", exportCount === beforeClose);

    console.log("\n[K] Publish attachments on the VPS SiYuan port");
    inst.state = { pages: {}, slugs: {}, retired: {} };
    inst.settings.storageMode = "vps";
    inst.settings.domain = "http://example.test:6806";
    inst.settings.remoteBase = "http://example.test:6806";
    inst.settings.imageMode = "folder";
    exportContent = '<p><a href="assets/report.xls">Excel</a></p><img src="assets/one.png" alt="image">';
    const vps = await inst.publishOne(current, 0, { quiet: true });
    const vpsDir = "/data/public/" + vps.slug;
    const vpsExcel = vpsWrites.get(vpsDir + "/assets/report.xls");
    check("VPS receives the Excel attachment bytes and publishes HTML on the same port", vps.remote.ok &&
      vps.url.startsWith("http://example.test:6806/public/") && vpsExcel.bytes.join() === "208,207,17,224" &&
      vpsExcel.type === "application/vnd.ms-excel" && [...vpsWrites.keys()].at(-1) === vpsDir + "/index.html");
    console.log("\n[L] Encrypted notebook export compatibility");
    inst.state = { pages: {}, slugs: {}, retired: {} };
    inst.settings.storageMode = "local";
    exportFolder = "20261224121501-boxdemo/html-d1-demo";
    exportedFiles.set("/temp/export/" + exportFolder + "/assets/report.xls", exportedFiles.get(exportRoot + "report.xls"));
    exportContent = '<p>Unlocked document</p><p><a href="assets/report.xls">Excel</a></p>';
    const encrypted = await inst.publishOne(current, 0, { quiet: true });
    const encryptedDir = "/data/public/" + encrypted.slug;
    const savedHTML = written[encryptedDir + "/index.html"];
    check("An unlocked notebook can share attachments from its nested export folder", encrypted.missing === 0 &&
      savedHTML.includes("Unlocked document") && written[encryptedDir + "/assets/report.xls"].join() === "208,207,17,224");
    notebookLocked = true;
    check("A kernel rejection when the notebook is locked does not overwrite its existing share",
      await inst.publishOne(current, 0, { quiet: true }).then(() => false, () => true) && written[encryptedDir + "/index.html"] === savedHTML);
    console.log("\n[M] Folder links and nested publication");
    const box = "20261224121501-boxdemo";
    const root = "20261224121501-rootdir";
    const sub = "20261224121502-subfold";
    const empty = "20261224121503-empty01";
    const note = "20261224121504-notefst";
    const second = "20261224121505-notesnd";
    const marker = "custom-encrypted-folders-directory";
    const defaultClock = "20261224121506";
    const records = new Map([
      [root, { name: "\u9879\u76ee\u8d44\u6599", marked: true, children: [sub, note, empty] }],
      [sub, { name: "\u4f1a\u8bae\u8bb0\u5f55", marked: true, icon: "1f4c1", tags: "Team,<review>,2026,Team", children: [second] }],
      [empty, { name: "\u5f85\u6574\u7406", marked: true, cover: "background-image:url(/assets/private-preview.png?box=private)", children: [] }],
      [note, { name: "\u9879\u76ee\u6982\u51b5", body: '<h2 id="overview">\u9879\u76ee\u8bf4\u660e</h2><p>NOTE_A <a href="#overview">Section</a> <a href="assets/report.xls">Excel</a></p>', children: [] }],
      [second, { name: "<\u4f1a\u8bae\u7eaa\u8981>", body: '<h2 id="overview">\u672c\u5468\u8bb0\u5f55</h2><p>NOTE_B <a href="assets/report.xls">Excel</a></p>', children: [] }]
    ]);
    const exportRequests = [];
    const treeRequests = [];
    const attrs = (entry) => Object.assign({ updated: entry.revision || defaultClock, icon: entry.icon, tags: entry.tags, "title-img": entry.cover }, entry.marked ? { [marker]: "1" } : {});
    records.get(note).cover = "background-image:linear-gradient(to right, #2e86db, #6eb4e2)";
    let mutateOnExport = false;
    let stalePagination = false;
    notebookLocked = false;
    folderApi = (url, args, success, failure) => {
      const known = args.id && records.get(args.id);
      if (url === "/api/block/getDocInfo" && known) {
        if (notebookLocked || args.notebook !== box) failure({ code: -1, msg: "Notebook is locked" });
        else success({ code: 0, data: { id: args.id, name: known.name, ial: attrs(known) } });
      } else if (url === "/api/filetree/listDocTreeRange") {
        treeRequests.push(args);
        const parent = records.get(args.parentID);
        if (notebookLocked || args.notebook !== box || !parent) failure({ code: -1, msg: "Unavailable" });
        else success({ code: 0, data: { box: box, parentID: args.parentID, offset: args.offset,
          revision: "fixture", total: parent.children.length, stale: stalePagination && args.offset > 0,
          files: parent.children.slice(args.offset, args.offset + args.limit).map((id) => {
            const entry = records.get(id);
            return { id: id, name: entry.name, mtime: 0, subFileCount: entry.children.length };
          }) } });
      } else if (url === "/api/attr/batchGetBlockAttrs") {
        success({ code: 0, data: Object.fromEntries(args.ids.map((id) => [id, attrs(records.get(id))])) });
      } else if (url === "/api/export/exportHTML" && known) {
        exportRequests.push(args);
        if (notebookLocked || !known.body) failure({ code: -1, msg: "Unexpected export" });
        else {
          success({ code: 0, data: { id: args.id, content: known.body, folder: box + "/html-" + args.id } });
          if (mutateOnExport) known.revision = "20261224121559";
        }
      } else {
        return false;
      }
      return true;
    };
    const fileType = "application/vnd.ms-excel";
    exportedFiles.set("/temp/export/" + box + "/html-" + note + "/assets/report.xls", { type: fileType, bytes: Uint8Array.of(11, 22) });
    exportedFiles.set("/temp/export/" + box + "/html-" + second + "/assets/report.xls", { type: fileType, bytes: Uint8Array.of(33, 44) });
    const folderDoc = { id: root, notebookId: box };
    inst.state = { slugs: { [root]: "legacy" }, retired: {}, pages: { legacy: {
      docId: root, notebookId: box, docName: "Old blank folder", publishedAt: 1,
      updatedAt: 1, url: "http://example.test:6806/public/legacy/", protected: false, kind: "document"
    } } };
    inst.settings.merge = true;
    const menuLabel = fixture.window.document.createElement("button");
    menuLabel.innerHTML = '<span class="b3-menu__label"></span>';
    let menuEntry, confirmed;
    const originalConfirm = inst.confirmation;
    const originalShowExisting = inst.showExistingShare;
    inst.confirmation = (title, body, danger, publish) => { confirmed = publish; };
    let legacySettings;
    inst.showExistingShare = (slug, target) => { legacySettings = { slug, target }; };
    inst.onDocTreeMenu({ detail: { type: "doc", items: [folderDoc], menu: {
      addItem: (options) => { menuEntry = options; options.bind(menuLabel); }
    } } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("The document-tree menu identifies a marked folder before publishing", menuLabel.textContent === "Share folder");
    menuEntry.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    check("Converting a legacy blank page explicitly confirms subtree publication", typeof confirmed === "function" && !legacySettings && exportRequests.length === 0);
    confirmed();
    check("Confirmation opens folder settings on the original link", legacySettings.slug === "legacy" && legacySettings.target.kind === "folder");
    inst.confirmation = originalConfirm;
    inst.showExistingShare = originalShowExisting;
    const first = await inst.publishOne(legacySettings.target, 0, { quiet: true, slug: "legacy", autoUpdate: true, password: "Example-123" });
    const folderDir = "/data/public/legacy";
    const folderPage = inst.state.pages.legacy;
    check("Folder upgrades keep URL, share password, and separate exports limited to selected documents", first.url === "http://example.test:6806/public/legacy/" &&
      folderPage.kind === "folder" && folderPage.protected && exportRequests.map((args) => args.id).join() === [note, second].join() &&
      exportRequests.every((args) => args.merge === false && args.addTitle === false));
    const viewer = runScripts(first.html).dom.window;
    const folderDOM = viewer.document;
    check("Before entering the share password, no folder or note panel is in the visible page", !folderDOM.querySelector(".sy-folder-share") &&
      !folderDOM.body.textContent.includes("NOTE_A"));
    folderDOM.querySelector(".sy-gate__input").value = "Example-123";
    folderDOM.querySelector(".sy-gate__submit").click();
    function open(id) {
      viewer.history.replaceState({}, "", "#sy-folder-" + id);
      viewer.dispatchEvent(new viewer.HashChangeEvent("hashchange"));
      return folderDOM.querySelector(".sy-folder-panel:not([hidden])");
    }
    const links = [...folderDOM.querySelectorAll(".sy-folder-panel:not([hidden]) .encrypted-folders__tile")].map((a) => a.hash);
    check("Folder index shows only the direct children in source order", links.join() === [sub, note, empty].map((id) => "#sy-folder-" + id).join());
    const customCard = open(root).querySelector(".encrypted-folders__tile[href='#sy-folder-" + sub + "']");
    check("The share reuses the folder grid, escaped tags, Unicode icons and safe gradient covers", customCard.closest(".encrypted-folders__grid") &&
      customCard.closest("[data-kind]").dataset.kind === "folder" && customCard.querySelector(".encrypted-folders__card-icon").textContent === "\u{1f4c1}" &&
      [...customCard.querySelectorAll(".encrypted-folders__tag")].map((el) => el.textContent).join() === "Team,<review>,+1" &&
      open(root).querySelector(".encrypted-folders__cover").getAttribute("style").includes("linear-gradient") &&
      !folderDOM.documentElement.innerHTML.includes("private-preview.png"));
    const subPanel = open(sub);
    const notePanel = open(second);
    check("Subfolders and notes open in the same share with clickable breadcrumbs", subPanel.id.endsWith(sub) &&
      subPanel.querySelector(".encrypted-folders__tile").hash.endsWith(second) && notePanel.querySelector(".sy-folder-body").textContent.includes("NOTE_B") &&
      notePanel.querySelectorAll(".encrypted-folders__header a").length === 2 && !notePanel.querySelector("h2").firstElementChild);
    check("An empty folder explicitly shows an empty-state message", open(empty).querySelector(".encrypted-folders__empty").textContent === "This folder is empty.");
    const anchor = open(note).querySelector(".sy-folder-body a[href^='#']");
    check("Internal document anchors do not collide across folders", !!folderDOM.getElementById(anchor.hash.slice(1)) &&
      folderDOM.querySelectorAll('[id^="sy-note-"]').length === 2 && new Set([...folderDOM.querySelectorAll('[id^="sy-note-"]')].map((el) => el.id)).size === 2);
    const officeA = open(note).querySelector("a[download]");
    const officeB = open(second).querySelector("a[download]");
    check("Same-named files in different notes have separate URLs and unchanged bytes", officeA.href !== officeB.href &&
      officeA.download === "report.xls" && officeB.download === "report.xls" &&
      written[folderDir + "/" + officeA.getAttribute("href")].join() === "11,22" &&
      written[folderDir + "/" + officeB.getAttribute("href")].join() === "33,44");
    inst.autoUpdateStopped = false;
    inst.loadData = async () => JSON.parse(JSON.stringify(inst.state));
    inst.saveData = async () => {};
    const beforeAuto = exportRequests.length;
    await inst.checkAutoUpdates();
    check("Unchanged folders do not re-export documents", exportRequests.length === beforeAuto);
    records.get(second).body = '<p>UPDATED_NOTE</p>';
    records.get(second).revision = "20261224121507";
    await inst.checkAutoUpdates();
    const autoHTML = written[folderDir + "/index.html"];
    check("A descendant-only change updates the same folder link and retains its password", autoHTML.includes("UPDATED_NOTE") &&
      inst.state.pages.legacy.url === first.url && inst.state.pages.legacy.passHash === folderPage.passHash);
    mutateOnExport = true;
    const changedRejected = await inst.publishOne(folderDoc, 0, { quiet: true, slug: "legacy" }).then(() => false, () => true);
    mutateOnExport = false;
    notebookLocked = true;
    const lockedRejected = await inst.publishOne(folderDoc, 0, { quiet: true, slug: "legacy" }).then(() => false, () => true);
    check("A changing folder or locked notebook does not replace an existing share", changedRejected && lockedRejected &&
      written[folderDir + "/index.html"] === autoHTML);
    notebookLocked = false;
    const originalChildren = records.get(root).children.slice();
    for (let i = 0; i < 101; i++) {
      const id = "20261224121508-" + i.toString(36).padStart(7, "0");
      records.set(id, { name: "Test note " + i, children: [] });
      records.get(root).children.push(id);
    }
    treeRequests.length = 0;
    const paged = await inst.readFolderTree(folderDoc);
    stalePagination = true;
    const staleRejected = await inst.readFolderTree(folderDoc).then(() => false, () => true);
    check("Folder enumeration honors pagination revisions and rejects stale pages", paged.entries.size === 106 &&
      treeRequests.some((args) => args.parentID === root && args.offset === 100 && args.revision === "fixture") && staleRejected);
    records.get(root).children = originalChildren;
    stalePagination = false;
    if (process.env.LIGHT_SHARE_FOLDER_PREVIEW) {
      inst.i18n = JSON.parse(fs.readFileSync(path.join(ROOT, "i18n", "zh_CN.json"), "utf8"));
      records.get(sub).icon = "";
      records.get(sub).tags = "";
      records.get(note).cover = "";
      inst.settings.footerBrand = "轻态分享";
      records.get(second).name = "会议纪要";
      inst.settings.footerNote = "";
      records.get(second).body = '<h3>\u4f1a\u8bae\u91cd\u70b9</h3><p>\u8fd9\u662f\u4e00\u4efd\u7528\u4e8e\u9a8c\u6536\u7684\u865a\u6784\u7eaa\u8981\u3002\u70b9\u51fb\u4e0a\u65b9\u8def\u5f84\u53ef\u8fd4\u56de\u76ee\u5f55\u3002</p>';
      const preview = await inst.publishOne(folderDoc, 0, { quiet: true, slug: "legacy", password: "" });
      fs.writeFileSync(process.env.LIGHT_SHARE_FOLDER_PREVIEW, preview.html);
    }
    await inst.closeShare("legacy");
    check("Closing the folder share removes its index and descendants' attachments together",
      !Object.keys(written).some((name) => name.startsWith(folderDir + "/")) && !inst.state.slugs[root]);

    inst.settings.storageMode = "vps";
    records.get(second).body = '<p>UPDATED_NOTE <a href="assets/report.xls">Excel</a></p>';
    const remoteFolder = await inst.publishOne(await inst.classifyShareTarget(folderDoc), 0, { quiet: true, password: "" });
    const remoteFolderPath = "/data/public/" + remoteFolder.slug + "/";
    const remoteFolderHTML = new TextDecoder().decode(vpsWrites.get(remoteFolderPath + "index.html").bytes);
    const remoteNoteFiles = [...vpsWrites].filter(([name]) => name.startsWith(remoteFolderPath + "assets/") && name.endsWith("/report.xls"));
    check("A nested folder uploads its complete index and attachments to the same SiYuan port", remoteFolder.remote.ok &&
      remoteFolder.url.startsWith("http://example.test:6806/public/") && remoteFolderHTML.includes("#sy-folder-" + second) &&
      remoteNoteFiles.length === 2 && new Set(remoteNoteFiles.map(([, value]) => value.bytes.join())).size === 2 &&
      [...vpsWrites.keys()].at(-1) === remoteFolderPath + "index.html");

    finish();
  })().catch(function (error) {
    check("Runtime verification completes", false, String(error && error.stack || error));
    finish();
  });
  return; // 异步段由 finish() 输出最终结果
}

function finish() {
  console.log("\n结果：" + pass + " 通过 / " + fail + " 失败\n");
  if (fail) process.exitCode = 1;
}
