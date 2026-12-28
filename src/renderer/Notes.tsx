import { marked } from 'marked';
import { createElement, Fragment, useMemo, type ReactNode } from 'react';

/** Elements that are shown as they are, without any of their attributes. */
const PLAIN = new Set([
  'b', 'blockquote', 'code', 'del', 'em', 'i', 'kbd', 'li', 'ol', 'p', 'pre', 's', 'small', 'span',
  'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
]);
/** Left out along with everything inside. The text in any other element is kept. */
const DROPPED = new Set([
  'applet', 'audio', 'button', 'canvas', 'embed', 'frame', 'frameset', 'head', 'iframe', 'input',
  'link', 'math', 'meta', 'noscript', 'object', 'script', 'select', 'style', 'svg', 'template',
  'textarea', 'title', 'video',
]);
/** Pictures inside the notes themselves. Ones on the internet would tell their site who is looking. */
const SAFE_PICTURE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]+$/i;
const MAX_DEPTH = 60;
/** A tag, and the attributes in it that the browser reports as blocked each time it reads one. */
const TAG = /<[a-z][^>]*>/gi;
const NOISY = /\s(?=(?:style|on[a-z]+)\s*=)/gi;

/** The address if it is an ordinary web link, or null. */
function webAddress(text: string | null): string | null {
  try {
    const url = new URL(text ?? '');
    const web = url.protocol === 'https:' || url.protocol === 'http:';
    return web && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function build(node: Node, key: number, depth: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
  if (!(node instanceof Element) || depth > MAX_DEPTH) return null;
  const tag = node.localName;
  if (DROPPED.has(tag)) return null;
  if (tag === 'br' || tag === 'hr') return createElement(tag, { key });
  if (tag === 'img') {
    const source = node.getAttribute('src') ?? '';
    const text = node.getAttribute('alt')?.trim() ?? '';
    return SAFE_PICTURE.test(source) ? <img key={key} src={source} alt={text} /> : text;
  }

  const inside = [...node.childNodes].map((child, index) => build(child, index, depth + 1));
  if (tag === 'a') {
    const address = webAddress(node.getAttribute('href'));
    if (!address) return <Fragment key={key}>{inside}</Fragment>;
    return (
      <button key={key} type="button" className="link" title={address} onClick={() => void window.api.openNoteLink(address)}>
        {node.textContent?.trim() || node.querySelector('img[alt]:not([alt=""])') ? inside : address}
      </button>
    );
  }
  // Below the app's own headings, whatever size the notes ask for.
  const heading = /^h([1-6])$/.exec(tag)?.[1];
  if (heading) return createElement(`h${Math.min(6, Number(heading) + 2)}`, { key }, inside);
  if (tag === 'div' || tag === 'center') {
    const centred = tag === 'center' || node.getAttribute('align') === 'center';
    return (
      <div key={key} className={centred ? 'centred' : undefined}>
        {inside}
      </div>
    );
  }
  return PLAIN.has(tag)
    ? createElement(tag, { key }, inside)
    : <Fragment key={key}>{inside}</Fragment>;
}

/**
 * Shows a guest's notes, which are Markdown with some HTML. Anyone who may edit the guest can write
 * them, so none of their HTML goes into the page. It is read in a separate document, which runs
 * and loads nothing, and only the elements above are made again from it.
 */
export function Notes({ text }: { text: string }) {
  const content = useMemo(() => {
    const html = marked.parse(text, { async: false, breaks: true, gfm: true });
    // Renaming those attributes only keeps the log clear. Nothing below ever uses them.
    const quiet = html.replace(TAG, (tag) => tag.replace(NOISY, ' data-'));
    const page = new DOMParser().parseFromString(quiet, 'text/html');
    return [...page.body.childNodes].map((child, index) => build(child, index, 0));
  }, [text]);
  return <div className="notes">{content}</div>;
}
