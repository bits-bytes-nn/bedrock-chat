import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';

/** A citation as the model writes it: [^source_id]. */
const CITATION = /\[\^([\w!?/+\-_~=;.,*&@#$%]+?)\]/g;

type Range = [start: number, end: number];

/**
 * The parts of the Markdown that are code or math, where [^...] is text, such
 * as the character class of a regular expression.
 */
export const literalRanges = (markdown: string): Range[] => {
  const tree = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath, { singleDollarTextMath: false })
    .parse(markdown);
  const ranges: Range[] = [];
  visit(tree, (node) => {
    if (
      ['code', 'inlineCode', 'math', 'inlineMath'].includes(node.type) &&
      node.position?.start.offset !== undefined &&
      node.position.end.offset !== undefined
    ) {
      ranges.push([node.position.start.offset, node.position.end.offset]);
    }
  });
  return ranges;
};

/**
 * Whether the text ends in code or math, where a streaming cursor would become
 * part of it, or would keep a closing fence from closing.
 */
export const endsInsideLiteral = (
  markdown: string,
  ranges: Range[] = literalRanges(markdown)
): boolean => {
  const end = markdown.trimEnd().length;
  return ranges.some(([, rangeEnd]) => rangeEnd >= end);
};

const isInside = (ranges: Range[], index: number) =>
  ranges.some(([start, end]) => index >= start && index < end);

/**
 * Replace the citations of the text outside code and math.
 *
 * @param isSource Whether an ID names a source; other [^...] stay as written.
 * @param replace The text for a citation, given its source ID.
 * @param ranges The code and math of the text, when already parsed.
 */
export const replaceCitations = (
  markdown: string,
  isSource: (sourceId: string) => boolean,
  replace: (sourceId: string) => string,
  ranges: Range[] = literalRanges(markdown)
): string => {
  return markdown.replace(
    CITATION,
    (citation, sourceId: string, offset: number) =>
      isInside(ranges, offset) || !isSource(sourceId)
        ? citation
        : replace(sourceId)
  );
};

/** The source IDs that the text cites, in order of first citation. */
export const citedSourceIds = (
  markdown: string,
  isSource: (sourceId: string) => boolean,
  ranges: Range[] = literalRanges(markdown)
): string[] => {
  const ids: string[] = [];
  replaceCitations(
    markdown,
    isSource,
    (sourceId) => {
      if (!ids.includes(sourceId)) {
        ids.push(sourceId);
      }
      return '';
    },
    ranges
  );
  return ids;
};

/**
 * Whether an ID cites one of the related documents of a message: either its
 * source ID or the message's ID and the source ID. Before the documents are
 * known, any ID counts.
 */
export const isCitedSource =
  (relatedDocuments: { sourceId: string }[] | undefined, messageId?: string) =>
  (sourceId: string): boolean =>
    relatedDocuments === undefined ||
    relatedDocuments.length === 0 ||
    relatedDocuments.some(
      (document) =>
        document.sourceId === sourceId ||
        document.sourceId === `${messageId}@${sourceId}`
    );

/** The answer without its citations, for copying. */
export const withoutCitations = (
  markdown: string,
  isSource: (sourceId: string) => boolean
): string => replaceCitations(markdown, isSource, () => '');
