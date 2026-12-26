// Gopeed extension: file-hoster link resolver
//
// Turns file-hoster "share" links into the direct download URL so they can be
// pasted straight into Gopeed's New Task box.
//
// Resolvers (pure HTTP, no browser):
//   FilesYard   https://filesyard.com/f/<id>
//               GET page -> data-file-id / data-stat-id / data-file-link
//               wait out the ~5 s countdown -> POST /downloading
//               -> {download_url} (signed dl.filesyard.com link)
//               Pages with data-captcha="on" (Turnstile) are refused.
//   Encoded /api/dl links   https://<any-host>/api/dl/<slug>/<base64url>
//               the base64url tail is the host page URL (FilesYard, ...);
//               decode it and hand it to the matching resolver.
//
// Known browser-only hosts (the page runs a JS/WASM check or a captcha an
// extension cannot execute) are recognised and refused with a clear message
// instead of saving the HTML landing page as the "file":
//   FileDitch (fileditchfiles.st, itsfileditchfiles.st, fileditchfiles.me,
//              fileditchvids.st), VikingFile (vikingfile.com, vik1ngfile.site),
//              DropDrive (dropdrive.rip), 0807 (0807.st), FileQ (fileq.net)
//
// To add a hoster: write a resolver(url) -> {name, files:[{name,size,req}]}
// and add [domain, resolver] to RESOLVERS; add the URL pattern to manifest.json.

const UA = "Mozilla/5.0 (X11; Linux x86_64; rv:141.0) Gecko/20100101 Firefox/141.0";
const PAGE_HEADERS = {
  "User-Agent": UA,
  "Accept": "text/html,application/xhtml+xml",
};

// --- helpers ---------------------------------------------------------------

function hostOf(url) {
  const m = /^[a-z][a-z0-9+.\-]*:\/\/([^\/?#:]+)/i.exec(url);
  return m ? m[1].toLowerCase() : "";
}

function matchHost(table, host) {
  for (let i = 0; i < table.length; i++) {
    const domain = table[i][0];
    if (host === domain || host.endsWith("." + domain)) return table[i][1];
  }
  return null;
}

function attr(html, name) {
  const m = html.match(new RegExp('data-' + name + '="([^"]*)"'));
  return m ? m[1] : "";
}

function b64urlDecode(s) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  let out = "";
  let bits = 0;
  let val = 0;
  for (let i = 0; i < s.length; i++) {
    const c = chars.indexOf(s[i]);
    if (c < 0) continue;
    val = (val << 6) | c;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((val >> bits) & 0xff);
    }
  }
  try {
    return decodeURIComponent(escape(out));
  } catch (e) {
    return out;
  }
}

async function fetchPage(url) {
  let r = await fetch(url, { headers: PAGE_HEADERS });
  for (let i = 0; i < 5 && [301, 302, 303, 307, 308].indexOf(r.status) >= 0; i++) {
    const loc = r.headers.get("location");
    if (!loc) break;
    r = await fetch(loc, { headers: PAGE_HEADERS });
  }
  if (!r.ok) throw new MessageError("page request failed: " + r.status);
  return await r.text();
}

async function fileSize(url) {
  try {
    const head = await fetch(url, { method: "HEAD", headers: { "User-Agent": UA } });
    if (head.ok) return parseInt(head.headers.get("content-length") || "0", 10) || 0;
  } catch (e) {}
  return 0;
}

// --- resolvers -------------------------------------------------------------

async function resolveFilesYard(url) {
  const html = await fetchPage(url);
  const fileId = attr(html, "file-id");
  const statId = attr(html, "stat-id");
  const fileLink = attr(html, "file-link");
  const fileName = attr(html, "file-name") || "download.bin";
  if (!fileId || !statId || !fileLink) {
    throw new MessageError("FilesYard: download page layout not recognised");
  }
  if (attr(html, "captcha") === "on") {
    throw new MessageError("FilesYard: this file has a captcha — open the link in the browser");
  }

  await new Promise((resolve) => setTimeout(resolve, 5500));

  const resp = await fetch("https://filesyard.com/downloading", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Origin": "https://filesyard.com",
      "Referer": url,
      "User-Agent": UA,
    },
    body: JSON.stringify({ u_id: fileId, s_id: statId, file_link: fileLink }),
  });
  if (!resp.ok) throw new MessageError("FilesYard: downloading request failed: " + resp.status);
  const data = await resp.json();
  if (!data.download_url) throw new MessageError("FilesYard: no download_url in response");

  const size = await fileSize(data.download_url);
  return {
    name: fileName.replace(/\.[^.]+$/, ""),
    files: [{ name: fileName, size: size, req: { url: data.download_url } }],
  };
}

const RESOLVERS = [
  ["filesyard.com", resolveFilesYard],
];

const BROWSER_ONLY = [
  ["fileditchfiles.st", "FileDitch"],
  ["itsfileditchfiles.st", "FileDitch"],
  ["fileditchfiles.me", "FileDitch"],
  ["fileditchvids.st", "FileDitch"],
  ["vikingfile.com", "VikingFile"],
  ["vik1ngfile.site", "VikingFile"],
  ["dropdrive.rip", "DropDrive"],
  ["0807.st", "0807"],
  ["fileq.net", "FileQ"],
];

// --- entry point -----------------------------------------------------------

gopeed.events.onResolve(async function (ctx) {
  let url = ctx.req.url;
  let host = hostOf(url);

  // Share sites hand out "download manager" links shaped like
  //   https://<any-host>/api/dl/<slug>/<base64url>
  // where the base64url tail is the real host page URL. Decode it and carry
  // on with that URL; if it does not decode to a URL, keep the link as-is.
  const apiDl = /\/(?:api\/dl)\/[^\/]+\/([A-Za-z0-9_\-=]+)/.exec(url);
  if (apiDl) {
    const target = b64urlDecode(apiDl[1]);
    if (/^https?:\/\//i.test(target)) {
      url = target;
      host = hostOf(url);
    }
  }

  const resolver = matchHost(RESOLVERS, host);
  if (resolver) {
    const res = await resolver(url);
    gopeed.logger.info("resolved " + res.files[0].name + " (" + host + ")");
    ctx.res = res;
    return;
  }

  const site = matchHost(BROWSER_ONLY, host);
  if (site) {
    throw new MessageError(site + " checks the browser with a script/captcha this extension cannot run — open the link in the browser, or pick another mirror");
  }
  throw new MessageError("no resolver for " + host);
});
