import { fromMarkdown } from "mdast-util-from-markdown";

type Entry = { title: string; text: string };
type Section = { title: string; entries: Entry[]; technical: boolean };

// Split only at Markdown block boundaries. Keep code, nested lists and unfamiliar sections intact.
export function releaseNotes(source: string) {
  const text = source.replace(/^## Changes in [^\n]+(?:\n+|$)/i, "").trim();
  const sections: Section[] = [];
  let section: Section = { title: "", entries: [], technical: false };
  for (const block of fromMarkdown(text).children) {
    const start = block.position!.start.offset!;
    const end = block.position!.end.offset!;
    if (block.type === "heading" && block.depth <= 3) {
      const title = text.slice(start, end).replace(/^#+\s*/, "");
      section = {
        title,
        technical: /^(Database Stats|CLI Reference dataset|Build Info)$/i.test(title),
        entries: [],
      };
      sections.push(section);
      continue;
    }
    if (!sections.length) sections.push(section);
    if (section.technical || block.type !== "list" || block.ordered || !section.title) {
      section.entries.push({ title: "", text: text.slice(start, end) });
      continue;
    }
    for (const item of block.children) {
      const paragraph = item.children[0];
      const first = paragraph?.type === "paragraph" && paragraph.children[0];
      const body = text
        .slice(
          paragraph?.position?.start.offset ?? item.position!.start.offset,
          item.position!.end.offset,
        )
        .trim();
      let title = "";
      if (first && first.type === "strong") {
        title = text.slice(first.position!.start.offset, first.position!.end.offset);
      } else if (paragraph?.type === "paragraph") {
        // Split only in prose, so paths, version numbers and inline code stay intact.
        for (const inline of paragraph.children) {
          if (inline.type !== "text") continue;
          const pos = inline.position!;
          const stop = text.slice(pos.start.offset, pos.end.offset).search(/[.!?](?=\s)/);
          if (stop < 0) continue;
          title = text.slice(paragraph.position!.start.offset, pos.start.offset! + stop + 1);
          break;
        }
      }
      section.entries.push({ title, text: body.slice(title.length).trim() });
    }
  }
  return {
    changes: sections.filter((s) => !s.technical),
    technical: sections.filter((s) => s.technical),
  };
}
