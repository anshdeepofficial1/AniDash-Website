import {writeFile, readdir, stat} from "node:fs/promises";
import path from "node:path";
const out="seanime-web/out";
await import("./package-browser.mjs");
await writeFile(path.join(out,"_routes.json"),JSON.stringify({version:1,include:["/api/*"],exclude:[]})+"\n");
await writeFile(path.join(out,"_headers"),`/version.json
  Cache-Control: no-store
/index.html
  Cache-Control: no-cache
/library-storage.js
  Cache-Control: no-cache
/anilist-account.js
  Cache-Control: no-cache
/mal-account.js
  Cache-Control: no-cache
/connect
  Cache-Control: no-store
  Referrer-Policy: no-referrer
  X-Robots-Tag: noindex, nofollow
/settings
  X-Robots-Tag: noindex, nofollow
/static/*
  Cache-Control: public, max-age=31536000, immutable
`);
let count=0;async function check(dir){for(const entry of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())await check(file);else{count++;if((await stat(file)).size>25*1024*1024)throw Error("Cloudflare Pages asset exceeds 25 MiB: "+file);}}}
await check(out);if(count>20000)throw Error("Cloudflare Pages free file limit exceeded");console.log("Cloudflare Pages assets:",count);
