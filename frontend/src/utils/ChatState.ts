/** Where the answer being written belongs, compared with the shown chat. */
export type Posting = {
  postingMessage: boolean;
  postingConversationId: string | null;
  /** The new chat it was posted from: new chats share the empty ID. */
  postingNewChatCount: number | null;
};

export type Shown = { conversationId: string; newChatCount: number };

const isPostedHere = (posting: Posting, shown: Shown): boolean =>
  posting.postingConversationId === shown.conversationId &&
  (shown.conversationId !== '' ||
    posting.postingNewChatCount === shown.newChatCount);

/** Whether the answer being written is the shown chat's. */
export const isAnsweringHere = (posting: Posting, shown: Shown): boolean =>
  posting.postingMessage && isPostedHere(posting, shown);

/**
 * The chat whose answer is being written when it is another one: its ID, or ''
 * for a new chat that has none yet; null when no other chat is answering.
 */
export const answeringElsewhere = (
  posting: Posting,
  shown: Shown
): string | null =>
  posting.postingMessage && !isPostedHere(posting, shown)
    ? (posting.postingConversationId ?? '')
    : null;

/**
 * Whether a finished new chat may open as its conversation: only while the user
 * is still on that new chat, or on the conversation it became.
 */
export const isStillOnNewChat = (
  shown: Shown,
  newChat: { newChatCount: number; conversationId: string }
): boolean =>
  shown.newChatCount === newChat.newChatCount &&
  (shown.conversationId === '' ||
    shown.conversationId === newChat.conversationId);

/**
 * Whether opening a page leaves the shown one: another conversation, or the new
 * chat of another bot (by Back and Forward). A new chat that gets its address
 * keeps its ID, so it stays.
 */
export const leavesPage = (
  shown: { conversationId: string; pageBotId: string | null },
  conversationId: string,
  botId: string | null | undefined
): boolean =>
  shown.conversationId !== conversationId ||
  (conversationId === '' && (botId ?? null) !== shown.pageBotId);
