import { Conversation, ConversationMeta } from '../@types/conversation';
import { convertMessageMapToArray } from './MessageUtils';
import { isCitedSource, withoutCitations } from './CitationUtils';

export type ExportLabels = {
  user: string;
  assistant: string;
  attachment: (fileName: string) => string;
  image: string;
};

/**
 * The conversation's latest branch (its lastMessageId) as Markdown: the title, then each turn
 * under the speaker's name. Citations are dropped (their sources are not part
 * of the file), and attachments and images are named, not embedded.
 */
export const conversationToMarkdown = (
  conversation: Conversation,
  labels: ExportLabels
): string => {
  const turns = convertMessageMapToArray(
    conversation.messageMap,
    conversation.lastMessageId
  )
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => {
      const parts = message.content.flatMap((content) => {
        switch (content.contentType) {
          case 'text':
            return [withoutCitations(content.body, isCitedSource(undefined)).trim()];
          case 'attachment':
            return [`*${labels.attachment(content.fileName ?? '')}*`];
          case 'image':
            return [`*${labels.image}*`];
          default:
            return [];
        }
      });
      const speaker = message.role === 'user' ? labels.user : labels.assistant;
      return `## ${speaker}\n\n${parts.filter(Boolean).join('\n\n')}`;
    });
  return `# ${conversation.title}\n\n${turns.join('\n\n')}\n`;
};

/** A file name from the title, safe on every system. */
export const exportFileName = (title: string): string => {
  const cleaned = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // By characters, so that an emoji is not cut in half; no trailing dot or space.
  const name = Array.from(cleaned).slice(0, 80).join('').replace(/[\s.]+$/, '');
  return `${name || 'conversation'}.md`;
};

/** The conversations whose title contains every word of the query, ignoring case. */
export const filterByTitle = <T extends Pick<ConversationMeta, 'title'>>(
  conversations: T[],
  query: string
): T[] => {
  const words = query.normalize('NFC').toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return conversations;
  }
  return conversations.filter((conversation) => {
    const title = conversation.title.normalize('NFC').toLocaleLowerCase();
    return words.every((word) => title.includes(word));
  });
};
