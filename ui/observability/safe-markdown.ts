import createDOMPurify from "dompurify";

let purifier: ReturnType<typeof createDOMPurify>;

/** Sanitize after Markdown and view-specific markup have both been generated. */
export function sanitizeMarkdownHtml(html: string): string {
  if (!purifier) {
    purifier = createDOMPurify(window);
    purifier.addHook("uponSanitizeAttribute", (_node, attr) => {
      if (attr.attrName === "style") {
        attr.keepAttr = /^text-align:(left|center|right)$/.test(attr.attrValue);
      }
    });
  }
  return purifier.sanitize(html, {
    ALLOWED_TAGS: [
      "h2",
      "h3",
      "h4",
      "h5",
      "p",
      "strong",
      "em",
      "del",
      "blockquote",
      "hr",
      "br",
      "pre",
      "code",
      "kbd",
      "a",
      "img",
      "ol",
      "ul",
      "li",
      "table",
      "thead",
      "tbody",
      "tr",
      "th",
      "td",
      "div",
      "span",
      "button",
      "svg",
      "rect",
      "path",
    ],
    ALLOWED_ATTR: [
      "class",
      "style",
      "href",
      "rel",
      "target",
      "src",
      "alt",
      "type",
      "data-sev",
      "data-size",
      "data-variant",
      "data-copy",
      "viewBox",
      "width",
      "height",
      "x",
      "y",
      "rx",
      "d",
      "fill",
      "stroke",
      "stroke-width",
      "stroke-linecap",
      "stroke-linejoin",
    ],
    ALLOW_DATA_ATTR: false,
  });
}
