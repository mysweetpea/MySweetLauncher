# gopeed-extension-filehosters

Gopeed extension that resolves file-hoster share links to the real file URL, so you can paste them straight into Gopeed (the job JDownloader's decrypter plugins normally do).

**Supported hosts**

| Host | Link | How |
|---|---|---|
| FilesYard | `https://filesyard.com/f/<id>` | page -> data-file-id/stat-id/file-link -> wait ~5 s -> `POST /downloading` -> signed `dl.filesyard.com` URL |
| Encoded `/api/dl` links | `https://<any-host>/api/dl/<slug>/<base64url>` | the base64url tail is the host page URL; decoded and passed to the matching host resolver |

**Recognised but browser-only** (the page runs a JS/WASM check or a captcha an extension cannot execute — they fail with a clear message instead of saving the HTML page as the "file"):

- FileDitch (`fileditchfiles.st`, `itsfileditchfiles.st`, `fileditchfiles.me`, `fileditchvids.st`) — WebAssembly proof-of-work gate
- VikingFile (`vikingfile.com`, `vik1ngfile.site`) — captcha
- DropDrive (`dropdrive.rip`), 0807 (`0807.st`), FileQ (`fileq.net`)

**Install**

Gopeed web UI -> Extensions -> paste the repo URL -> Install:

```
https://github.com/mysweetpea/gopeed-extension-filehosters
```

**Usage**

Paste a supported link (a FilesYard page, or an encoded `/api/dl/...` link) into Gopeed's New Task box. Gopeed asks the extension to resolve it, waits ~5 s for the FilesYard countdown, and the task starts with the real file name and size.

**Adding a host**

Write a `resolveX(url)` function returning `{name, files: [{name, size, req: {url}}]}` and add `["domain.tld", resolveX]` to `RESOLVERS` in `index.js`, then add the URL pattern to `manifest.json` `match.urls`.
