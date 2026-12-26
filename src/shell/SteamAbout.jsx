import { Fragment, useEffect, useMemo, useRef } from "react";

/**
 * Steam "About this game" renderer.
 *
 * Steam's store page HTML (appdetails `about_the_game`) is a small, predictable subset: `.bb_paragraph`
 * paragraphs, `<strong>` lines used as headings, `.bb_ul` lists, `.bb_img_ctn` blocks that wrap a
 * looping `<video>` (the store's "GIFs") or an `<img>`. It is parsed with DOMParser and rebuilt as React
 * nodes through a strict allow-list — unknown tags are unwrapped, scripts/iframes dropped, every URL
 * forced to https — so nothing from the network HTML executes in the renderer.
 */

function httpsUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.startsWith("//")) return `https:${raw}`;
  if (/^http:\/\//i.test(raw)) return raw.replace(/^http:/i, "https:");
  return /^https:\/\//i.test(raw) ? raw : "";
}

function mediaOf(element) {
  if (!element || element.nodeType !== 1) return null;
  const tag = element.tagName.toLowerCase();
  const readWidthHeight = el => {
    const width = Number(el.getAttribute("width")) || 0;
    const height = Number(el.getAttribute("height")) || 0;
    return width > 0 && height > 0 ? { width, height } : null;
  };
  if (tag === "video") {
    const sources = Array.from(element.children)
      .filter(child => child.tagName.toLowerCase() === "source")
      .map(child => ({ src: httpsUrl(child.getAttribute("src")), type: child.getAttribute("type") || "" }))
      .filter(source => source.src);
    if (!sources.length) {
      const single = httpsUrl(element.getAttribute("src"));
      if (single) sources.push({ src: single, type: "" });
    }
    if (!sources.length) return null;
    // Steam now ships these store clips as HEVC .mp4, which Chromium cannot decode. The VP9 .webm
    // sits next to it under the same asset name — offer that first and keep the mp4 as fallback.
    if (!sources.some(source => /\.webm(\?|$)/i.test(source.src))) {
      const mp4 = sources.find(source => /\.mp4(\?|$)/i.test(source.src));
      if (mp4) sources.unshift({ src: mp4.src.replace(/\.mp4(\?|$)/i, ".webm$1"), type: "video/webm" });
    }
    return { kind: "video", poster: httpsUrl(element.getAttribute("poster")), sources, ratio: readWidthHeight(element) };
  }
  if (tag === "img") {
    const src = httpsUrl(element.getAttribute("src"));
    if (!src) return null;
    return { kind: "img", src, alt: element.getAttribute("alt") || "", ratio: readWidthHeight(element) };
  }
  if ((tag === "span" || tag === "div") && element.classList.contains("bb_img_ctn")) {
    const video = element.querySelector("video");
    if (video) return mediaOf(video);
    const img = element.querySelector("img");
    if (img) return mediaOf(img);
  }
  return null;
}

/** A Steam about clip: muted, looping, inline — the store's “GIF”. Loads and plays only while on
 * screen (preload none + IntersectionObserver), so five clips do not download at once. */
function AboutClip({ sources, poster }) {
  const ref = useRef(null);
  const sourceKey = sources.map(source => source.src).join("|");
  useEffect(() => {
    const video = ref.current;
    if (!video) return undefined;
    const play = () => {
      video.muted = true;
      const attempt = video.play();
      if (attempt && typeof attempt.then === "function") attempt.catch(() => {});
    };
    if (typeof IntersectionObserver !== "function") {
      play();
      return undefined;
    }
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) play();
          else video.pause();
        }
      },
      { threshold: 0.05 }
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, [sourceKey]);
  return (
    <video ref={ref} className="gd-about-video" poster={poster || undefined} muted loop playsInline preload="none">
      {sources.map(source => (
        <source key={source.src} src={source.src} type={source.type || undefined} />
      ))}
    </video>
  );
}

const BLOCK_TAGS = new Set(["p", "div", "section", "article", "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"]);
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const DROP_TAGS = new Set(["script", "style", "iframe", "noscript"]);

function buildAbout(html, onLink) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
  let seq = 0;
  const nextKey = () => `ab${(seq += 1)}`;

  const inlineChildren = node => Array.from(node.childNodes).map(child => inlineNode(child));

  const linkNode = (href, children) => (
    <a
      key={nextKey()}
      href={href}
      rel="noreferrer"
      onClick={event => {
        event.preventDefault();
        onLink(href);
      }}
    >
      {children}
    </a>
  );

  const inlineNode = node => {
    if (node.nodeType === 3) {
      return node.nodeValue.replace(/[\t\r\n]+/g, " ").replace(/ {2,}/g, " ");
    }
    if (node.nodeType !== 1) return null;
    const tag = node.tagName.toLowerCase();
    if (tag === "br") return <br key={nextKey()} />;
    if (tag === "strong" || tag === "b") return <strong key={nextKey()}>{inlineChildren(node)}</strong>;
    if (tag === "em" || tag === "i") return <em key={nextKey()}>{inlineChildren(node)}</em>;
    if (tag === "u") return <u key={nextKey()}>{inlineChildren(node)}</u>;
    if (tag === "a") {
      const href = httpsUrl(node.getAttribute("href"));
      if (!href) return <Fragment key={nextKey()}>{inlineChildren(node)}</Fragment>;
      return linkNode(href, inlineChildren(node));
    }
    if (DROP_TAGS.has(tag)) return null;
    return <Fragment key={nextKey()}>{inlineChildren(node)}</Fragment>;
  };

  const mediaNode = media => {
    const style = media.ratio && media.ratio.height / media.ratio.width >= 0.05 ? { aspectRatio: `${media.ratio.width} / ${media.ratio.height}` } : undefined;
    return (
      <figure key={nextKey()} className={"gd-about-media" + (style ? " has-ratio" : "")} style={style}>
        {media.kind === "video" ? (
          <AboutClip sources={media.sources} poster={media.poster} />
        ) : (
          <img
            src={media.src}
            alt={media.alt}
            loading="lazy"
            decoding="async"
            onError={event => {
              const figure = event.currentTarget.closest(".gd-about-media");
              if (figure) figure.style.display = "none";
            }}
          />
        )}
      </figure>
    );
  };

  const textOf = node => {
    if (node === null || node === undefined || node === false) return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(textOf).join("");
    return node && node.props ? textOf(node.props.children) : "";
  };

  /** One block pass: paragraphs, lists, headings and media in order. Returns the React nodes. */
  const renderBlocks = nodes => {
    const out = [];
    let inline = [];

    const flush = () => {
      if (!inline.length) return;
      const plain = textOf(inline).replace(/\u00a0/g, " ").trim();
      if (plain) {
        const only = inline.length === 1 && typeof inline[0] !== "string" ? inline[0] : null;
        const heading = only && only.type === "strong" && plain.length <= 90;
        if (heading) out.push(<h3 key={nextKey()} className="gd-about-h">{only.props.children}</h3>);
        else out.push(<p key={nextKey()}>{inline}</p>);
      }
      inline = [];
    };

    const pushMedia = media => {
      flush();
      out.push(mediaNode(media));
    };

    const walk = list => {
      const items = Array.from(list);
      for (let index = 0; index < items.length; index += 1) {
        const node = items[index];
        if (node.nodeType === 3) {
          inline.push(inlineNode(node));
          continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = node.tagName.toLowerCase();
        if (DROP_TAGS.has(tag)) continue;

        const media = mediaOf(node);
        if (media) {
          pushMedia(media);
          continue;
        }
        if (tag === "br") {
          const prev = items[index - 1];
          const next = items[index + 1];
          const isBreak = item => item && item.nodeType === 1 && item.tagName.toLowerCase() === "br";
          if (isBreak(prev) || isBreak(next)) {
            flush(); // a run of <br> is Steam's paragraph break in un-wrapped descriptions
            continue;
          }
          inline.push(<br key={nextKey()} />);
          continue;
        }
        if (tag === "ul" || tag === "ol") {
          flush();
          const ListTag = tag === "ol" ? "ol" : "ul";
          const blocky = child =>
            BLOCK_TAGS.has(child.tagName.toLowerCase()) ||
            Boolean(mediaOf(child)) ||
            Boolean(child.querySelector && child.querySelector("img, video"));
          const rows = Array.from(node.children).filter(child => child.tagName.toLowerCase() === "li");
          out.push(
            <ListTag key={nextKey()} className="gd-about-list">
              {rows.map(item => {
                const nested = Array.from(item.children).some(blocky);
                return <li key={nextKey()}>{nested ? renderBlocks(item.childNodes) : inlineChildren(item)}</li>;
              })}
            </ListTag>
          );
          continue;
        }
        if (tag === "p") {
          flush(); // <p> is a hard block boundary even after loose inline text
          walk(node.childNodes);
          flush();
          continue;
        }
        if (HEADING_TAGS.has(tag)) {
          flush();
          if (node.textContent.trim()) out.push(<h3 key={nextKey()} className="gd-about-h">{inlineChildren(node)}</h3>);
          continue;
        }
        if (tag === "div" || tag === "section" || tag === "article" || tag === "blockquote") {
          walk(node.childNodes);
          continue;
        }
        // media inside an inline wrapper (<a><img></a>, <strong>caption <video></video></strong>):
        // emit the figure at block level and keep the surrounding words (linked when the wrapper is <a>)
        const nestedMedia = node.querySelector ? node.querySelector("img, video") : null;
        if (nestedMedia) {
          const href = tag === "a" ? httpsUrl(node.getAttribute("href")) : "";
          for (const child of Array.from(node.childNodes)) {
            const found =
              child.nodeType === 1 ? mediaOf(child) || mediaOf(child.querySelector ? child.querySelector("img, video") : null) : null;
            if (found) {
              flush();
              const figure = mediaNode(found);
              out.push(href ? linkNode(href, figure) : figure);
              continue;
            }
            const rendered = inlineNode(child);
            inline.push(href && child.nodeType === 1 ? linkNode(href, rendered) : rendered);
          }
          flush();
          continue;
        }
        inline.push(inlineNode(node));
      }
      flush();
    };

    walk(nodes);
    return out;
  };

  return renderBlocks(doc.body.childNodes);
}

export default function SteamAbout({ html, onLink }) {
  const nodes = useMemo(() => buildAbout(html, onLink || (() => {})), [html, onLink]);
  return <>{nodes}</>;
}
