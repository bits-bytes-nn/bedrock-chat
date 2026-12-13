import { describe, expect, it } from 'vitest';
import {
  answeringElsewhere,
  isAnsweringHere,
  isStillOnNewChat,
  leavesPage,
} from '../ChatState';

const posting = (id: string, newChatCount = 1) => ({
  postingMessage: true,
  postingConversationId: id,
  postingNewChatCount: newChatCount,
});

describe('answering state', () => {
  it('belongs to the shown conversation', () => {
    const shown = { conversationId: 'A', newChatCount: 3 };
    expect(isAnsweringHere(posting('A'), shown)).toBe(true);
    expect(answeringElsewhere(posting('A'), shown)).toBeNull();
  });

  it('is elsewhere for another conversation, with its ID', () => {
    const shown = { conversationId: 'B', newChatCount: 1 };
    expect(isAnsweringHere(posting('A'), shown)).toBe(false);
    expect(answeringElsewhere(posting('A'), shown)).toBe('A');
  });

  it('tells new chats apart, which share the empty ID', () => {
    expect(
      isAnsweringHere(posting('', 1), { conversationId: '', newChatCount: 1 })
    ).toBe(true);
    // Another New chat while the first one is answered.
    const later = { conversationId: '', newChatCount: 2 };
    expect(isAnsweringHere(posting('', 1), later)).toBe(false);
    expect(answeringElsewhere(posting('', 1), later)).toBe('');
  });

  it('is nothing when no answer is written', () => {
    const idle = { ...posting('A'), postingMessage: false };
    const shown = { conversationId: 'B', newChatCount: 1 };
    expect(isAnsweringHere(idle, shown)).toBe(false);
    expect(answeringElsewhere(idle, shown)).toBeNull();
  });
});

describe('isStillOnNewChat', () => {
  const newChat = { newChatCount: 1, conversationId: 'N' };

  it('holds on the new chat and on the conversation it became', () => {
    expect(
      isStillOnNewChat({ conversationId: '', newChatCount: 1 }, newChat)
    ).toBe(true);
    expect(
      isStillOnNewChat({ conversationId: 'N', newChatCount: 1 }, newChat)
    ).toBe(true);
  });

  it('ends with another New chat or another conversation', () => {
    expect(
      isStillOnNewChat({ conversationId: '', newChatCount: 2 }, newChat)
    ).toBe(false);
    expect(
      isStillOnNewChat({ conversationId: 'A', newChatCount: 1 }, newChat)
    ).toBe(false);
  });
});

describe('leavesPage', () => {
  it('stays when a new bot chat gets its address', () => {
    // The ID is set before the page moves from /bot/A to /<id>.
    expect(
      leavesPage({ conversationId: 'N', pageBotId: 'A' }, 'N', undefined)
    ).toBe(false);
  });

  it('leaves for another conversation or another bot new chat', () => {
    expect(
      leavesPage({ conversationId: 'N', pageBotId: null }, 'A', undefined)
    ).toBe(true);
    expect(leavesPage({ conversationId: '', pageBotId: 'A' }, '', 'B')).toBe(
      true
    );
    expect(leavesPage({ conversationId: '', pageBotId: 'A' }, '', 'A')).toBe(
      false
    );
  });
});
