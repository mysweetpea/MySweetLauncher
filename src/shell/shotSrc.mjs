const encodeFilePath = value => encodeURI(value).replace(/#/g, "%23").replace(/\?/g, "%3F");

/** Turn a stored screenshot path or URL into a loadable <img> src in dev (http origin) and packaged (file origin) builds. */
export function shotSrc(path) {
  if (!path) return "";
  const raw = String(path);
  const isDrive = /^[A-Za-z]:[\\/]/.test(raw);
  if (!isDrive && /^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
  const normalized = raw.replace(/\\/g, "/");
  if (normalized.startsWith("//")) return "file:" + encodeFilePath(normalized);
  const urlPath = normalized.startsWith("/") ? normalized : "/" + normalized;
  return "file://" + encodeFilePath(urlPath);
}
