const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {JSDOM} = require("jsdom");

const folder = path.resolve(__dirname, "..");
const {window} = new JSDOM("");
const context = vm.createContext({
  exports:{}, console, TextEncoder, TextDecoder, URL, URLSearchParams,
  DOMParser:window.DOMParser, require(name) {
    assert.equal(name,"siyuan");
    return {Plugin: class {}};
  }
});
const source=fs.readFileSync(path.join(folder,"index.js"),"utf8");
vm.runInContext(source + "\nglobalThis.test={normalizeContent,pageRuntimeScript};",context);
const {normalizeContent,pageRuntimeScript} = context.test;
const box = "20261226112233-a1b2c3d";
const old = "assets/original.pptx?box=" + box;
const latest = "assets/latest.pptx?box=" + box;
function html(asset, attrs) {
  const q = new URLSearchParams({asset,mode:"edit",label:"安全 <演示>.pptx"}).toString();
  return '<div data-type="NodeIFrame" ' + attrs + '><iframe src="/plugins/siyuan-office-bridge/editor.html?' +
    q.replaceAll("&","&amp;") + '"></iframe></div>';
}
const refs = 'custom-data-assets-office-original="' + old + '" custom-data-assets-office-latest="' + latest +
  '" custom-data-assets-office-previous="assets/older.pptx?box=' + box + '"';
const result = normalizeContent(html(old,refs),{},"folder-build/doc/");
assert.deepEqual([...result.assets.keys()],["folder-build/doc/latest.pptx"]);
assert(result.assets.get("folder-build/doc/latest.pptx").office);
assert(result.html.includes("安全 &lt;演示&gt;.pptx"));
assert(result.html.includes('data-ss-office-open'));
assert(!/iframe|box=|original\.pptx|older\.pptx|\/plugins\//.test(result.html));
assert.deepEqual([...normalizeContent(html("assets/old name.docx",""),{}).assets.keys()],["old name.docx"]);
assert.equal(normalizeContent(html(old,refs.replace("latest.pptx","tools.html")),{}).assets.size,0);
assert.equal(normalizeContent(html(old,refs.replace("latest.pptx?box="+box,"latest.pptx?box=20261226112233-fffffff")),{}).assets.size,0);
assert.equal(normalizeContent(html("assets/../file.pptx",""),{}).assets.size,0);
assert.equal(normalizeContent(html("//foreign.example/assets/file.pptx",""),{}).assets.size,0);
assert.equal(normalizeContent('<pre><code>&lt;iframe&gt;</code></pre>',{}).assets.size,0);
assert.doesNotThrow(()=>new vm.Script(pageRuntimeScript(false,false,"https://note.example/public/demo/",null,"demo")));
const bundle = path.join(folder,"resources","light-share-office-password-v121.js");
assert(fs.statSync(bundle).size > 1000);
assert(!fs.readFileSync(bundle,"utf8").includes("worker fixture"));
console.log("Office share: latest/export path, read-only markup, invalid input, runtime syntax and password resource OK");
