// NODE_PATH=<dev dependencies>/node_modules node tools/editor-verify.js
// jsdom and Playwright Chromium are development-only. No SiYuan server is needed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const host = new JSDOM('<html data-theme-mode="light" data-light-theme="sample" data-dark-theme="midnight" data-frontend="desktop"><head>' +
  '<link rel="stylesheet" id="themeDefaultStyle" href="/appearance/themes/daylight/theme.css?v=3">' +
  '<link rel="stylesheet" id="themeStyle" href="/appearance/themes/sample/theme.css?v=4">' +
  '<style id="siyuanStyle">:root{--b3-font-size-editor:20px}</style>' +
  '<style id="snippetCSS1">.protyle-wysiwyg .bq{color:#54606a}</style></head></html>',
  { url: "https://local.test/stage/build/app/" });
host.window.siyuan = { config: { editor: { fontSize: 20, fullWidth: true } } };
const requests = [], published = new Map();
const fixtures = {
  "/stage/build/export/base.css": '.protyle-wysiwyg .li{display:grid;grid-template-columns:26px auto}.protyle-wysiwyg .li > :not(.protyle-action){grid-column:2}.protyle-action svg{width:15px;height:15px}.protyle-wysiwyg .h1{font-size:1.7em;font-weight:700}',
  "/appearance/themes/daylight/theme.css": ':root{--b3-theme-background:#f7f5ef;--b3-theme-on-background:#202020}',
  "/appearance/themes/midnight/theme.css": ':root{--b3-theme-background:#202835;--b3-theme-on-background:#e9e9e9}',
  "/appearance/themes/sample/theme.css": '@import url( "rules/heading.css" ); @import "https://external.test/unsafe.css";' +
    '.protyle-wysiwyg .bq{background-image:url(/api/private.png)}' +
    '.ss-test-css{content:"</style><script>window.importedScript=1</script>"}',
  "/appearance/themes/sample/rules/heading.css": '.protyle-wysiwyg .h1{border-left:7px solid #8ddaac}' +
    '.protyle-wysiwyg .bq{border-left:4px solid #adc3ce;background-image:url("../quote.svg")}' +
    '@media(prefers-color-scheme:dark){.protyle-wysiwyg .h1{border-color:red}}',
  "/appearance/themes/sample/quote.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>'
};
const image = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#90d7ac"/></svg>').toString("base64");
const note = '<div class="h1 custom-heading" data-type="NodeHeading" data-subtype="h1" data-node-id="20261227000000-heading" custom-emphasis="green"><div contenteditable="true">Heading {{FOOTER_NOTE}}</div></div>' +
  '<div class="list" data-type="NodeList" data-subtype="u"><div class="li" data-type="NodeListItem" data-subtype="u"><div class="protyle-action"><svg><use href="#iconDot"></use></svg></div><div class="p" data-type="NodeParagraph"><div contenteditable="true">List item</div></div><div class="list" data-type="NodeList"><div class="li" data-subtype="u"><div class="protyle-action"><svg><use href="#iconDot"></use></svg></div><div class="p"><div>Nested item</div></div></div></div></div></div>' +
  '<div class="bq" data-type="NodeBlockquote"><div class="p"><div contenteditable="true">Quote</div></div></div>' +
  '<div class="p"><div><img src="' + image + '" width="480" alt="Test image"></div></div>' +
  '<textarea>editable</textarea><input type="checkbox" checked><a href="javascript:window.importedScript=2">Bad URL</a>' +
  '<iframe src="/api/private"></iframe><script>window.importedScript=3</script>' +
  '<img src="/api/private" onerror="window.importedScript=4"><p style="background:url(/api/private.png)" onclick="window.importedScript=5">Last block</p>';
let exportsCount = 0;
const sandbox = {
  module: { exports: {} }, exports: {}, console, btoa, atob, Blob, Headers, FormData, URL, AbortSignal,
  TextEncoder, TextDecoder, Uint8Array, setTimeout, clearTimeout, navigator: {},
  window: host.window, document: host.window.document, location: host.window.location, DOMParser: host.window.DOMParser,
  __published: published,
  require(name) {
    if (name !== "siyuan") throw Error(name);
    return { Plugin: class {}, Constants: { SIYUAN_APPID: "verify" },
      fetchPost(url, data, done) {
        assert.equal(data.id, "20261227000000-example");
        if (url === "/api/block/getDocInfo") return done({ code: 0, data: { name: "Example note", ial: { updated: "20261227010000", tags: "Test" } } });
        assert.equal(url, "/api/export/exportHTML");
        assert.equal(data.keepFold, false);
        exportsCount++;
        done({ code: 0, data: { content: note, folder: "example" } });
      }
    };
  },
  async fetch(url) {
    requests.push(url);
    const str = fixtures[url.split("?")[0]];
    return new Response(str || "", { status: str ? 200 : 404, headers: { "Content-Type": url.includes(".svg") ? "image/svg+xml" : "text/css" } });
  }
};
const source = fs.readFileSync(path.join(root, "index.js"), "utf8").replace(
  /async function putBytes\(path, content, isDir\) \{[\s\S]*?\n\}/,
  "async function putBytes(path, content, isDir) { if (!isDir) globalThis.__published.set(path, content); }");
vm.createContext(sandbox);
vm.runInContext(source + "\nglobalThis.api = { StaticSharePlugin, readEditorAppearance };", sandbox);

(async () => {
  const plugin = new sandbox.api.StaticSharePlugin();
  plugin.settings = { ...plugin.settings, domain: "https://example.test", highlight: "off", math: "off" };
  plugin.sharedAssets = {};
  let saved;
  plugin.saveState = async () => { saved = structuredClone(plugin.state); };
  plugin.loadData = async () => structuredClone(saved);
  plugin.saveData = async (_, state) => { saved = structuredClone(state); };
  plugin.autoUpdateStopped = false;
  const noteId = "20261227000000-example";
  const share = await plugin.publishOne({ id: noteId }, 0, { quiet: true, password: "reader-test" });
  assert.equal(plugin.state.pages[share.slug].autoUpdate, true);
  assert.ok(requests.some(url => url.includes("rules/heading.css")));
  assert.ok(requests.some(url => url.includes("quote.svg")));
  assert.ok(share.html.includes("data:image/svg+xml;base64,"));
  assert.ok(requests.every(url => url.startsWith("/stage/build/export/") || url.startsWith("/appearance/themes/")));
  const lightRevision = plugin.state.pages[share.slug].appearanceRevision;
  const publicPath = "/data/public/" + share.slug + "/index.html";
  assert.equal(published.get(publicPath), share.html);
  await plugin.checkAutoUpdates();
  assert.equal(exportsCount, 1, "Do not republish unchanged notes");
  host.window.document.documentElement.dataset.themeMode = "dark";
  await plugin.checkAutoUpdates();
  assert.equal(exportsCount, 2);
  const update = plugin.state.pages[share.slug];
  assert.equal(update.url, share.url);
  assert.notEqual(update.appearanceRevision, lightRevision, "Theme alone triggers auto-update");
  const darkHtml = published.get(publicPath);
  assert.ok(darkHtml.includes('data-theme-mode="dark"'));
  assert.ok(darkHtml.includes("sy-gated-content"));
  assert.ok(!darkHtml.includes("reader-test"));
  await plugin.checkAutoUpdates();
  assert.equal(exportsCount, 2);
  console.log("Theme capture: local imports/assets, no private requests, auto-update with unchanged note and retained password");

  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME ? { executablePath: process.env.PLAYWRIGHT_CHROME } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, colorScheme: "dark" });
    const pageErrors = [];
    const network = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.route("https://example.test/**", route => {
      if (route.request().isNavigationRequest()) return route.fulfill({ contentType: "text/html; charset=utf-8", body: share.html });
      network.push(route.request().url());
      return route.abort();
    });
    await page.goto(share.url);
    assert.equal(await page.locator(".protyle-wysiwyg").count(), 0);
    await page.locator(".sy-gate__input").fill("reader-test");
    await page.locator(".sy-gate__submit").click();
    assert.equal(await page.locator("h1.protyle-title__input").textContent(), "Example note");
    assert.equal(await page.locator(".protyle-wysiwyg .h1 > div").textContent(), "Heading {{FOOTER_NOTE}}");
    assert.equal(await page.locator(".protyle-wysiwyg .h1").evaluate(el => getComputedStyle(el).borderLeftColor), "rgb(141, 218, 172)");
    assert.equal(await page.locator(".protyle-wysiwyg .bq").evaluate(el => getComputedStyle(el).color), "rgb(84, 96, 106)");
    assert.equal(await page.locator("body").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(247, 245, 239)");
    assert.equal(await page.locator(".protyle-wysiwyg").evaluate(el => getComputedStyle(el).fontSize), "20px");
    assert.equal(await page.locator("[contenteditable]:not([contenteditable=false])").count(), 0);
    assert.equal(await page.locator(".protyle-wysiwyg iframe").count(), 0);
    assert.ok(await page.getByText("Last block").isVisible());
    assert.equal(await page.locator(".protyle-wysiwyg input[type=checkbox]").isDisabled(), true);
    assert.equal(await page.evaluate(() => window.importedScript), undefined);
    assert.equal(await page.locator(".protyle-wysiwyg .li .list .li").count(), 1);
    const output = process.env.SHARE_EDITOR_SCREENSHOT;
    if (output) await page.screenshot({ path: output, fullPage: true });
    const thumbnail = page.getByRole("button", { name: "Test image" });
    await thumbnail.focus();
    await page.keyboard.press("Enter");
    const dialog = page.locator(".sy-image-preview");
    await dialog.waitFor({ state: "visible" });
    await dialog.getByRole("button", { name: "放大" }).click();
    await dialog.getByRole("button", { name: "向右旋转 90°" }).click();
    const preview = dialog.locator("img");
    assert.match(await preview.evaluate(el => el.style.transform), /rotate\(90deg\) scale\(1\.25\)/);
    await dialog.getByRole("button", { name: "恢复适合窗口" }).click();
    assert.match(await preview.evaluate(el => el.style.transform), /rotate\(0deg\) scale\(1\)/);
    await dialog.locator(".sy-image-preview__viewport").hover();
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => document.querySelector(".sy-image-preview img").style.transform.includes("scale(1.15)"));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await thumbnail.evaluate(el => document.activeElement === el), true);
    await page.setViewportSize({ width: 360, height: 740 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.deepEqual(network, []);
    assert.deepEqual(pageErrors, []);
    console.log("Chromium: theme and readonly styling, password, nested list, mobile width, image zoom/rotation/reset/wheel/Escape");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
