// Copies the static website build (../site, made by scripts/build_site.py) into www/ for Capacitor.
const fs = require("fs");
const path = require("path");
const src = path.resolve(__dirname, "..", "..", "site");
const dst = path.resolve(__dirname, "..", "www");
if (!fs.existsSync(path.join(src, "index.html"))) {
  console.error("No site build found. Run: python ../scripts/build_site.py");
  process.exit(1);
}
fs.rmSync(dst, {recursive: true, force: true});
// The downloads offered on the Download page (the Android app itself and the Windows installer) stay on the website.
const SKIP = ["README.md", ".nojekyll", "MLPTCG.apk", "MLPTCG-Setup.exe"];
fs.cpSync(src, dst, {recursive: true, filter: p => !/[\\/]\.git([\\/]|$)/.test(p) && !SKIP.some(n => p.endsWith(n))});
// The service worker isn't needed inside the app (files are bundled) and can serve stale copies after updates.
fs.writeFileSync(path.join(dst, "sw.js"), "self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', e => e.waitUntil(self.registration.unregister()));\n");
const count = fs.readdirSync(dst, {recursive: true}).length;
console.log(`Copied the web app into www/ (${count} files)`);
