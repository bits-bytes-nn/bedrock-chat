import { describe, expect, it } from 'vitest';
import { Conversation } from '../../@types/conversation';
import {
  conversationToMarkdown,
  exportFileName,
  filterByTitle,
} from '../ConversationExport';

const message = (
  role: 'system' | 'user' | 'assistant',
  content: Conversation['messageMap'][string]['content'],
  parent: string | null,
  children: string[]
) => ({
  role,
  content,
  model: 'claude-v5.5-haiku',
  feedback: null,
  usedChunks: null,
  thinkingLog: null,
  parent,
  children,
});

const conversation: Conversation = {
  id: 'c',
  title: 'Sorting',
  createTime: 0,
  lastMessageId: 'a2',
  shouldContinue: false,
  messageMap: {
    system: message('system', [{ contentType: 'text', body: '' }], null, ['u1']),
    u1: message(
      'user',
      [
        { contentType: 'text', body: 'Compare them.' },
        { contentType: 'attachment', fileName: 'notes.txt', body: 'x' },
      ],
      'system',
      ['a1', 'a2']
    ),
    a1: message('assistant', [{ contentType: 'text', body: 'Old answer.' }], 'u1', []),
    a2: message(
      'assistant',
      [
        { contentType: 'reasoning', text: 'hidden', signature: '', redactedContent: '' },
        { contentType: 'text', body: 'Quicksort is fast [^t@0].\n\n```\n[^a-z]\n```' },
      ],
      'u1',
      []
    ),
  },
};

const labels = {
  user: 'User',
  assistant: 'Assistant',
  attachment: (name: string) => `Attachment: ${name}`,
  image: 'Image',
};

describe('conversationToMarkdown', () => {
  it('writes the shown branch without citations, reasoning or the system turn', () => {
    const markdown = conversationToMarkdown(conversation, labels);
    expect(markdown).toBe(
      '# Sorting\n\n## User\n\nCompare them.\n\n*Attachment: notes.txt*\n\n' +
        '## Assistant\n\nQuicksort is fast .\n\n```\n[^a-z]\n```\n'
    );
  });
});

describe('exportFileName', () => {
  it('keeps the title readable and safe', () => {
    expect(exportFileName('a/b: 정렬?')).toBe('a b 정렬.md');
    expect(exportFileName('  ')).toBe('conversation.md');
    expect(exportFileName('Done.')).toBe('Done.md');
    expect(exportFileName('😀'.repeat(100))).toBe(`${'😀'.repeat(80)}.md`);
  });
});

describe('filterByTitle', () => {
  const list = [{ title: 'Quicksort in Python' }, { title: '정렬 알고리즘 비교' }];
  it('matches every word, ignoring case', () => {
    expect(filterByTitle(list, 'python QUICK')).toEqual([list[0]]);
    expect(filterByTitle(list, '알고리즘')).toEqual([list[1]]);
    expect(filterByTitle(list, ' ')).toEqual(list);
    expect(filterByTitle(list, 'java')).toEqual([]);
  });
});
