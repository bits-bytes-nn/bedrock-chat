import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import useConversationApi from './useConversationApi';
import { produce } from 'immer';
import {
  MessageContent,
  DisplayMessageContent,
  MessageMap,
  Model,
  PostMessageRequest,
  Conversation,
  PutFeedbackRequest,
  TextContent,
  Content,
  ImageContent,
  AttachmentContent,
} from '../@types/conversation';
import useConversation from './useConversation';
import { create } from 'zustand';
import usePostMessageStreaming from './usePostMessageStreaming';
import { ulid } from 'ulid';
import {
  NEW_MESSAGE_ID,
  convertMessageMapToArray,
  reuseUnchangedMessages,
} from '../utils/MessageUtils';
import {
  answeringElsewhere,
  isAnsweringHere,
  isStillOnNewChat,
  leavesPage,
} from '../utils/ChatState';
import useModel from './useModel';
import {
  ConnectionLostError,
  isAuthError,
  waitForSavedAnswer,
} from '../utils/AnswerRecovery';
import {
  canContinueAnswer,
  getCurrentConversation,
  joinContinuationText,
} from '../utils/ConversationUtils';
import useFeedbackApi from './useFeedbackApi';
import { useActorRef, useSelector } from '@xstate/react';
import { streamingStateMachine } from './xstates/streaming';
import { Actor } from 'xstate';
import i18next from 'i18next';
import useSnackbar from './useSnackbar';

/**
 * Apply streamed text at most once per animation frame. Rendering on every token
 * re-renders the whole conversation and makes long answers slow.
 *
 * @returns A function that unsubscribes and applies any text that is still pending.
 */
const subscribeStreamingText = (
  actor: Actor<typeof streamingStateMachine>,
  onText: (text: string) => void
) => {
  let frame: number | null = null;
  let latestText = '';
  const subscription = actor.subscribe((state) => {
    latestText = state.context.text;
    if (frame === null) {
      frame = requestAnimationFrame(() => {
        frame = null;
        onText(latestText);
      });
    }
  });

  return () => {
    subscription.unsubscribe();
    if (frame !== null) {
      cancelAnimationFrame(frame);
      onText(latestText);
    }
  };
};

type ChatStateType = {
  [id: string]: MessageMap;
};

type BotInputType = {
  botId: string;
  hasKnowledge: boolean;
  hasAgent: boolean;
};

export type AttachmentType = {
  fileName: string;
  fileType: string;
  extractedContent: string;
};

const USE_STREAMING: boolean =
  import.meta.env.VITE_APP_USE_STREAMING === 'true';

const getTextContentBody = (content: Content[]): string => {
  const textContent = content.find(
    (c): c is TextContent => c.contentType === 'text'
  );
  return textContent?.body || '';
};

const REASONING_KEY = 'reasoningEnabled';

const useChatState = create<{
  conversationId: string;
  setConversationId: (s: string) => void;
  postingMessage: boolean;
  // The conversation that the message is posted to. Other conversations can
  // still load while it streams.
  postingConversationId: string | null;
  // The new chat that it was posted from, since new chats share the empty ID.
  postingNewChatCount: number | null;
  setPostingMessage: (b: boolean) => void;
  // Incremented when the page opens another conversation, which ends the
  // attachments of the one it leaves. A new chat getting its ID is not that.
  pageCount: number;
  /** The bot of the new chat page, which tells two new chats apart. */
  pageBotId: string | null;
  openConversation: (id: string, botId?: string | null) => void;
  // Incremented by every new chat, so that a finished new conversation does not
  // reopen after the user has started another one.
  newChatCount: number;
  chats: ChatStateType;
  setMessages: (id: string, messageMap: MessageMap) => void;
  copyMessages: (fromId: string, toId: string) => void;
  pushMessage: (
    id: string,
    parentMessageId: string | null,
    currentMessageId: string,
    content: MessageContent
  ) => void;
  removeMessage: (id: string, messageId: string) => void;
  editMessage: (id: string, messageId: string, content: string) => void;
  getMessages: (
    id: string,
    currentMessageId: string
  ) => DisplayMessageContent[];
  currentMessageId: string;
  setCurrentMessageId: (s: string) => void;
  isGeneratedTitle: boolean;
  setIsGeneratedTitle: (b: boolean) => void;
  getPostedModel: () => Model;
  shouldUpdateMessages: (currentConversation: Conversation) => boolean;
  reasoningEnabled: boolean;
  setReasoningEnabled: (enabled: boolean) => void;
}>((set, get) => {
  return {
    conversationId: '',
    setConversationId: (s) => {
      set(() => {
        return {
          conversationId: s,
        };
      });
    },
    postingMessage: false,
    postingConversationId: null,
    postingNewChatCount: null,
    setPostingMessage: (b) => {
      set((state) => ({
        postingMessage: b,
        postingConversationId: b ? state.conversationId : null,
        postingNewChatCount: b ? state.newChatCount : null,
      }));
    },
    pageCount: 0,
    pageBotId: null,
    openConversation: (id, botId = null) => {
      set((state) => {
        const leaves = leavesPage(state, id, botId);
        return {
          conversationId: id,
          pageBotId: botId ?? null,
          pageCount: leaves ? state.pageCount + 1 : state.pageCount,
        };
      });
    },
    newChatCount: 0,
    chats: {},
    setMessages: (id: string, messageMap: MessageMap) => {
      set((state) => ({
        chats: produce(state.chats, (draft) => {
          draft[id] = messageMap;
        }),
      }));
    },
    copyMessages: (fromId: string, toId: string) => {
      set((state) => ({
        chats: produce(state.chats, (draft) => {
          draft[toId] = JSON.parse(JSON.stringify(draft[fromId]));
        }),
      }));
    },
    pushMessage: (
      id: string,
      parentMessageId: string | null,
      currentMessageId: string,
      content: MessageContent
    ) => {
      set(() => ({
        chats: produce(get().chats, (draft) => {
          // A child node is also referenced from its parent
          if (draft[id] && parentMessageId && parentMessageId !== 'system') {
            draft[id][parentMessageId] = {
              ...draft[id][parentMessageId],
              children: [
                ...draft[id][parentMessageId].children,
                currentMessageId,
              ],
            };
            draft[id][currentMessageId] = {
              ...content,
              parent: parentMessageId,
              children: [],
            };
          } else {
            draft[id] = {
              [currentMessageId]: {
                ...content,
                children: [],
                parent: null,
              },
            };
          }
        }),
      }));
    },
    editMessage: (id: string, messageId: string, content: string) => {
      set(() => ({
        chats: produce(get().chats, (draft) => {
          // The conversation may have been cleared, e.g. by New chat while streaming.
          if (!draft[id]?.[messageId]) {
            return;
          }
          const textContent = draft[id][messageId].content.find(
            (c) => c.contentType === 'text'
          );
          if (textContent && textContent.body !== content) {
            textContent.body = content;
          }
        }),
      }));
    },
    removeMessage: (id: string, messageId: string) => {
      set((state) => ({
        chats: produce(state.chats, (draft) => {
          if (!draft[id]?.[messageId]) {
            return;
          }
          const childrenIds = [...draft[id][messageId].children];

          // Remove its children too
          while (childrenIds.length > 0) {
            const targetId = childrenIds.pop()!;
            childrenIds.push(...draft[id][targetId].children);
            delete draft[id][targetId];
          }

          // Remove the references of other nodes to the removed node
          Object.keys(draft[id]).forEach((key) => {
            const idx = draft[id][key].children.findIndex(
              (c) => c === messageId
            );
            if (idx > -1) {
              draft[id][key].children.splice(idx, 1);
            }
          });
          delete draft[id][messageId];
        }),
      }));
    },
    getMessages: (id: string, currentMessageId: string) => {
      return convertMessageMapToArray(get().chats[id] ?? {}, currentMessageId);
    },
    currentMessageId: '',
    setCurrentMessageId: (s: string) => {
      set(() => ({
        currentMessageId: s,
      }));
    },
    isGeneratedTitle: false,
    setIsGeneratedTitle: (b: boolean) => {
      set(() => ({
        isGeneratedTitle: b,
      }));
    },
    getPostedModel: () => {
      return (
        get().chats[get().conversationId]?.system?.model ??
        // The new message, so that the page shows the model at once
        get().chats['']?.[NEW_MESSAGE_ID.ASSISTANT]?.model
      );
    },
    shouldUpdateMessages: (currentConversation) => {
      return (
        !!get().conversationId &&
        currentConversation.id === get().conversationId &&
        !(
          get().postingMessage &&
          get().postingConversationId === currentConversation.id
        ) &&
        get().currentMessageId !== currentConversation.lastMessageId
      );
    },
    // The user's choice, kept across reloads; models without reasoning ignore it.
    reasoningEnabled: localStorage.getItem(REASONING_KEY) === 'true',
    setReasoningEnabled: (enabled) => {
      localStorage.setItem(REASONING_KEY, String(enabled));
      set({ reasoningEnabled: enabled });
    },
  };
});

/**
 * Lightweight accessors for components that only need the current conversation.
 * useChat() also creates a streaming actor and data subscriptions.
 */
export const useChatConversationId = () =>
  useChatState((state) => state.conversationId);
export const useSetChatConversationId = () =>
  useChatState((state) => state.setConversationId);
export const useIsGeneratedTitle = () =>
  useChatState((state) => state.isGeneratedTitle);
export const useNewChatCount = () =>
  useChatState((state) => state.newChatCount);
/** Incremented when the page opens another conversation. */
export const usePageCount = () => useChatState((state) => state.pageCount);
/** Drop the messages of every conversation, for example when the user signs out. */
export const clearChats = () => useChatState.setState({ chats: {} });
export const useNewChat = () => {
  const setConversationId = useChatState((state) => state.setConversationId);
  const setMessages = useChatState((state) => state.setMessages);
  return useCallback(() => {
    useChatState.setState((state) => ({ newChatCount: state.newChatCount + 1 }));
    setConversationId('');
    setMessages('', {});
  }, [setConversationId, setMessages]);
};

const useChat = () => {
  const { open: openSnackbar } = useSnackbar();
  const streamingActor = useActorRef(streamingStateMachine);
  const streamingSend = streamingActor.send;
  // Select only what the page renders. Streamed text is applied through
  // subscribeStreamingText, so text events do not re-render the page.
  const streamingValue = useSelector(streamingActor, (s) => s.value);
  const streamingReasoning = useSelector(streamingActor, (s) => s.context.reasoning);
  const streamingTools = useSelector(streamingActor, (s) => s.context.tools);
  const streamingRelatedDocuments = useSelector(
    streamingActor,
    (s) => s.context.relatedDocuments
  );
  const streamingState = useMemo(
    () => ({
      value: streamingValue,
      context: {
        reasoning: streamingReasoning,
        tools: streamingTools,
        relatedDocuments: streamingRelatedDocuments,
      },
    }),
    [streamingValue, streamingReasoning, streamingTools, streamingRelatedDocuments]
  );

  const {
    chats,
    conversationId,
    setConversationId,
    postingMessage,
    postingConversationId,
    postingNewChatCount,
    newChatCount: shownNewChatCount,
    openConversation,
    setPostingMessage,
    setMessages,
    pushMessage,
    editMessage,
    copyMessages,
    removeMessage,
    getMessages,
    currentMessageId,
    setCurrentMessageId,
    isGeneratedTitle,
    setIsGeneratedTitle,
    getPostedModel,
    shouldUpdateMessages,
    reasoningEnabled,
    setReasoningEnabled,
  } = useChatState();

  const navigate = useNavigate();
  const posting = { postingMessage, postingConversationId, postingNewChatCount };
  const shown = { conversationId, newChatCount: shownNewChatCount };
  const { post: postStreaming, reportConnectionClosed, setRecovering } =
    usePostMessageStreaming();
  const { modelId, setModelIdWithoutSaving, restoreSavedModel, availableModels } =
    useModel();

  const conversationApi = useConversationApi();
  const { refetchConversation } = conversationApi;
  const feedbackApi = useFeedbackApi();
  const {
    data,
    mutate,
    isLoading: loadingConversation,
    error: conversationError,
  } = conversationApi.getConversation(conversationId);
  const { syncConversations } = useConversation();

  const {
    data: relatedDocuments,
    mutate: reloadRelatedDocuments,
    isLoading: loadingRelatedDocuments,
    error: relatedDocumentsError,
  } = conversationApi.getRelatedDocuments(conversationId);

  // Unchanged messages keep their objects, so that only the streamed one re-renders.
  const previousMessages = useRef<DisplayMessageContent[]>([]);
  const messages = useMemo(() => {
    const next = reuseUnchangedMessages(
      previousMessages.current,
      getMessages(conversationId, currentMessageId)
    );
    previousMessages.current = next;
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, chats, currentMessageId]);

  const newChat = useNewChat();

  const conversation = useMemo(
    () => getCurrentConversation(data, conversationId),
    [data, conversationId]
  );

  // when updated messages
  useEffect(() => {
    if (conversation && shouldUpdateMessages(conversation)) {
      setMessages(conversationId, conversation.messageMap);
      setCurrentMessageId(conversation.lastMessageId);
      // For the conversation's bot, which the page may learn only later.
      setModelIdWithoutSaving(getPostedModel(), conversation.botId ?? null);
      reloadRelatedDocuments();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, conversation]);

  useEffect(() => {
    setIsGeneratedTitle(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId]);

  // The shown conversation's model, or the selected one for a new chat.
  const postedModel = getPostedModel();
  const supportReasoning = useMemo(
    () =>
      availableModels.some(
        (m) => m.modelId === (postedModel || modelId) && m.supportReasoning
      ),
    [postedModel, modelId, availableModels]
  );

  // A new chat starts with the saved model, also after Back from a conversation
  // that showed its own.
  useEffect(() => {
    if (conversationId === '') {
      restoreSavedModel();
    }
  }, [conversationId, restoreSavedModel]);

  // Updates the state so that the page shows the change at once
  const pushNewMessage = (
    parentMessageId: string | null,
    messageContent: MessageContent
  ) => {
    pushMessage(
      conversationId ?? '',
      parentMessageId,
      NEW_MESSAGE_ID.USER,
      messageContent
    );
    pushMessage(
      conversationId ?? '',
      NEW_MESSAGE_ID.USER,
      NEW_MESSAGE_ID.ASSISTANT,
      {
        role: 'assistant',
        content: [
          {
            contentType: 'text',
            body: '',
          },
        ],
        model: messageContent.model,
        feedback: messageContent.feedback,
        usedChunks: messageContent.usedChunks,
        thinkingLog: messageContent.thinkingLog,
      }
    );
  };

  /** A saved answer is a new last message from the assistant. */
  const isNewAnswer =
    (previousLastMessageId: string | undefined) => (stored: Conversation) =>
      stored.lastMessageId !== previousLastMessageId &&
      stored.messageMap[stored.lastMessageId]?.role === 'assistant';

  /**
   * After the connection was lost while the server generated, wait for the
   * answer that it saves, as `isSaved` tells.
   *
   * @returns Whether the saved answer came; if not, the error is shown.
   */
  const recoverAnswer = async (
    id: string,
    isSaved: (stored: Conversation) => boolean
  ): Promise<boolean> => {
    // The streamed text and the cursor stay meanwhile; the chat page says why.
    setRecovering(id);
    let signedOut = false;
    const saved = await waitForSavedAnswer(
      () => conversationApi.fetchConversation(id),
      isSaved,
      { isFatal: (error) => (signedOut = isAuthError(error)) }
    ).finally(() => setRecovering(null));
    if (saved === undefined) {
      reportConnectionClosed(
        id,
        signedOut ? i18next.t('error.predict.unauthorized') : undefined
      );
      return false;
    }
    // Into the cache, also when another conversation is shown by now, and into
    // the chat state: the page's sync skips it while the answer is posted, so
    // the streamed text and temporary message IDs would stay otherwise.
    await refetchConversation(id);
    setMessages(id, saved.messageMap);
    if (useChatState.getState().conversationId === id) {
      setCurrentMessageId(saved.lastMessageId);
      // The citations of the recovered answer point at its related documents.
      reloadRelatedDocuments();
    }
    return true;
  };

  const postChat = (params: {
    content: string;
    enableReasoning: boolean;
    base64EncodedImages?: string[];
    attachments?: AttachmentType[];
    bot?: BotInputType;
  }) => {
    const { content, bot, base64EncodedImages, attachments } = params;
    const isNewChat = conversationId ? false : true;
    const newConversationId = ulid();

    // Read the state directly: on a retry after an error it is not synchronized yet
    const tmpMessages = convertMessageMapToArray(
      useChatState.getState().chats[conversationId] ?? {},
      currentMessageId
    );

    if (!isNewChat && tmpMessages.length === 0) {
      // The conversation has not loaded; the chat page disables sending then.
      return;
    }
    const parentMessageId = isNewChat
      ? 'system'
      : tmpMessages[tmpMessages.length - 1].id;

    const modelToPost = isNewChat ? modelId : getPostedModel();
    if (!modelToPost) {
      // The models arrive with the configuration; sending waits for them.
      return;
    }
    const imageContents: MessageContent['content'] = (
      base64EncodedImages ?? []
    ).map((encodedImage) => {
      const result =
        /data:(?<mediaType>image\/.+);base64,(?<encodedImage>.+)/.exec(
          encodedImage
        );

      return {
        body: result!.groups!.encodedImage,
        contentType: 'image',
        mediaType: result!.groups!.mediaType,
      };
    });

    const attachContents: MessageContent['content'] = (attachments ?? []).map(
      (attachment) => {
        return {
          body: attachment.extractedContent,
          contentType: 'attachment',
          mediaType: attachment.fileType,
          fileName: attachment.fileName,
        };
      }
    );

    const messageContent: MessageContent = {
      content: [
        ...attachContents,
        ...imageContents,
        {
          body: content,
          contentType: 'text',
        },
      ],
      model: modelToPost,
      role: 'user',
      feedback: null,
      usedChunks: null,
      thinkingLog: null,
    };
    const input: PostMessageRequest = {
      conversationId: isNewChat ? newConversationId : conversationId,
      message: {
        ...messageContent,
        parentMessageId: parentMessageId,
      },
      botId: bot?.botId,
      enableReasoning: params.enableReasoning,
    };
    const newChatCount = useChatState.getState().newChatCount;
    const newChatPath = window.location.pathname;
    const createNewConversation = () => {
      // Copy State to prevent screen flicker
      copyMessages('', newConversationId);

      conversationApi
        .updateTitleWithGeneratedTitle(newConversationId)
        // The conversation exists without a generated title.
        .catch((e) => console.error(e))
        .then(() => {
          // Open the new conversation only if the user is still on this new chat.
          const state = useChatState.getState();
          const stillHere =
            state.conversationId === '' &&
            state.newChatCount === newChatCount &&
            window.location.pathname === newChatPath;
          if (stillHere) {
            setConversationId(newConversationId);
          }
          return stillHere;
        })
        .then((stillHere) =>
          syncConversations().then(() => {
            setIsGeneratedTitle(true);
            // The address of the conversation, so that a reload or a bookmark
            // opens it; after the list sync, which tells its bot. Not a new
            // page: the chat goes on where it was.
            if (
              stillHere &&
              isStillOnNewChat(useChatState.getState(), {
                newChatCount,
                conversationId: newConversationId,
              }) &&
              window.location.pathname === newChatPath
            ) {
              navigate(`/${newConversationId}`, { replace: true });
            }
          })
        );
    };
    setPostingMessage(true);

    // Update State for immediate reflection on screen
    pushNewMessage(parentMessageId, messageContent);

    // post message
    const postPromise = new Promise<void>((resolve, reject) => {
      if (USE_STREAMING) {
        const unsubscribe = subscribeStreamingText(streamingActor, (text) => {
          editMessage(conversationId, NEW_MESSAGE_ID.ASSISTANT, text);
        });
        postStreaming({
          input,
          handleStreamingEvent: (event) => {
            streamingSend(event);
          },
        })
          .then(() => {
            resolve();
          })
          .catch((e) => {
            reject(e);
          })
          .finally(() => {
            unsubscribe();
          });
      } else {
        conversationApi
          .postMessage(input)
          .then((res) => {
            const textBody = getTextContentBody(res.data.message.content);
            editMessage(conversationId, NEW_MESSAGE_ID.ASSISTANT, textBody);
            resolve();
          })
          .catch((e) => {
            reject(e);
          });
      }
    });

    const previousLastMessageId = isNewChat ? undefined : data?.lastMessageId;
    const answered = () => {
      if (isNewChat) {
        createNewConversation();
      } else {
        mutate();
      }
    };
    postPromise
      .then(answered)
      .catch(async (e) => {
        console.error(e);
        // The streamed text stays while the saved answer is fetched.
        if (
          e instanceof ConnectionLostError &&
          (await recoverAnswer(
            isNewChat ? newConversationId : conversationId,
            isNewAnswer(previousLastMessageId)
          ))
        ) {
          answered();
          return;
        }
        removeMessage(conversationId, NEW_MESSAGE_ID.ASSISTANT);
      })
      .finally(() => {
        setPostingMessage(false);
      });
  };

  /**
   * Continue to generate
   */
  const continueGenerate = (params?: {
    messageId?: string;
    bot?: BotInputType;
  }) => {
    setPostingMessage(true);

    const messageContent: MessageContent = {
      content: [],
      model: getPostedModel(),
      role: 'user',
      feedback: null,
      usedChunks: null,
      thinkingLog: null,
    };
    const input: PostMessageRequest = {
      conversationId: conversationId,
      message: {
        ...messageContent,
        parentMessageId: messages[messages.length - 1].id,
      },
      botId: params?.bot?.botId,
      continueGenerate: true,
      enableReasoning: false,
    };

    const lastMessage = messages[messages.length - 1];
    const currentContentBody = getTextContentBody(lastMessage.content);
    const currentMessage = messages[messages.length - 1];

    // WARNING: Non-streaming is not supported from the UI side as it is planned to be DEPRICATED.
    const unsubscribe = subscribeStreamingText(streamingActor, (text) => {
      editMessage(
        conversationId,
        currentMessage.id,
        joinContinuationText(currentContentBody, text)
      );
    });
    postStreaming({
      input,
      handleStreamingEvent: (event) => {
        streamingSend(event);
      },
    })
      .catch(async (e) => {
        console.error(e);
        if (e instanceof ConnectionLostError) {
          // The server goes on writing; wait for the continued answer, which
          // keeps its id, so that no other post can overwrite it meanwhile.
          // On failure recoverAnswer shows the error, and the refetch below
          // the answer as saved.
          await recoverAnswer(conversationId, (stored) => {
            const answer = stored.messageMap[currentMessage.id];
            return (
              answer !== undefined &&
              getTextContentBody(answer.content) !== currentContentBody
            );
          });
          return;
        }
        // The streaming hook rejects with the message to show.
        openSnackbar(
          typeof e === 'string' ? e : i18next.t('error.answerResponse')
        );
      })
      // The continued conversation, even if another one is shown by now.
      .then(() => refetchConversation(conversationId))
      .then((stored) => {
        // The continued answer keeps its id, so the refetch alone would not
        // replace the streamed text. Show what was saved: the joined answer, or
        // the cut-off one if the continuation failed.
        if (stored && useChatState.getState().conversationId === stored.id) {
          setMessages(stored.id, stored.messageMap);
          reloadRelatedDocuments();
        }
      })
      .catch((e) => console.error(e))
      .finally(() => {
        unsubscribe();
        setPostingMessage(false);
      });
  };

  /**
   * Regenerate an answer.
   * @param props content: replaces the question; messageId: the message to regenerate; bot: the bot of the chat
   */
  const regenerate = (props?: {
    enableReasoning: boolean;
    content?: string;
    messageId?: string;
    bot?: BotInputType;
  }) => {
    let index: number = -1;
    // With a messageId, regenerate from that message
    if (props?.messageId) {
      index = messages.findIndex((m) => m.id === props.messageId);
    }

    // A last message from the user means that the answer failed
    const isRetryError = messages[messages.length - 1].role === 'user';
    // Without a messageId, regenerate the last answer
    if (index === -1) {
      index = isRetryError ? messages.length - 1 : messages.length - 2;
    }

    const parentMessage = produce(messages[index], (draft) => {
      if (props?.content) {
        const textIndex = draft.content.findIndex(
          (content) => content.contentType === 'text'
        );
        if (textIndex >= 0) {
          (draft.content[textIndex] as TextContent).body = props.content;
        }
      }
    });

    const input: PostMessageRequest = {
      conversationId: conversationId,
      message: {
        ...parentMessage,
        parentMessageId: parentMessage.parent,
      },
      botId: props?.bot?.botId,
      enableReasoning: props?.enableReasoning ?? false,
    };

    if (input.message.parentMessageId === null) {
      input.message.parentMessageId = 'system';
    }

    setPostingMessage(true);

    // Update the state so that the page shows the change at once
    if (isRetryError) {
      // The failed message is sent again, so show its edited content.
      if (props?.content) {
        editMessage(conversationId, parentMessage.id, props.content);
      }
      pushMessage(
        conversationId ?? '',
        parentMessage.id,
        NEW_MESSAGE_ID.ASSISTANT,
        {
          role: 'assistant',
          content: [
            {
              contentType: 'text',
              body: '',
            },
          ],
          model: messages[index].model,
          feedback: messages[index].feedback,
          usedChunks: messages[index].usedChunks,
          thinkingLog: messages[index].thinkingLog,
        }
      );
    } else {
      pushNewMessage(parentMessage.parent, parentMessage);
    }

    setCurrentMessageId(NEW_MESSAGE_ID.ASSISTANT);

    const unsubscribe = subscribeStreamingText(streamingActor, (text) => {
      editMessage(conversationId, NEW_MESSAGE_ID.ASSISTANT, text);
    });
    postStreaming({
      input,
      handleStreamingEvent: (event) => {
        streamingSend(event);
      },
    })
      .then(() => {
        mutate();
      })
      .catch(async (e) => {
        console.error(e);
        if (
          e instanceof ConnectionLostError &&
          (await recoverAnswer(conversationId, isNewAnswer(data?.lastMessageId)))
        ) {
          return;
        }
        // The user may have opened another conversation in the meantime.
        if (useChatState.getState().conversationId === conversationId) {
          setCurrentMessageId(NEW_MESSAGE_ID.USER);
        }
        removeMessage(conversationId, NEW_MESSAGE_ID.ASSISTANT);
      })
      .finally(() => {
        unsubscribe();
        setPostingMessage(false);
      });
  };

  const hasError = useMemo(() => {
    const length_ = messages.length;
    return length_ === 0 ? false : messages[length_ - 1].role === 'user';
  }, [messages]);

  return {
    streamingState,
    hasError,
    setConversationId,
    conversationId,
    // The loaded data of the shown conversation, undefined while it loads.
    conversation,
    loadingConversation,
    conversationError,
    postingMessage: postingMessage || loadingConversation,
    // Whether the message being posted belongs to the shown chat.
    openConversation,
    isStreamingHere: isAnsweringHere(posting, shown),
    /** The chat whose answer is being written, when it is another one. */
    answeringConversationId: answeringElsewhere(posting, shown),
    isGeneratedTitle,
    setIsGeneratedTitle,
    newChat,
    messages,
    setCurrentMessageId,
    postChat,
    regenerate,
    getPostedModel,
    shouldContinue: canContinueAnswer(
      conversation,
      messages[messages.length - 1]?.id
    ),
    continueGenerate,
    reasoningEnabled: supportReasoning && reasoningEnabled,
    setReasoningEnabled,
    supportReasoning,
    // Retry after an error
    retryPostChat: (params: {
      enableReasoning: boolean;
      content?: string;
      bot?: BotInputType;
    }) => {
      const length_ = messages.length;
      if (length_ === 0) {
        return;
      }
      const latestMessage = messages[length_ - 1];
      if (latestMessage.sibling.length === 1) {
        // After sending a message
        // the last message is the user's when the answer failed
        removeMessage(conversationId, latestMessage.id);

        const latestMessageBody = getTextContentBody(latestMessage.content);
        // Send the images and attachments of the removed message again.
        const base64EncodedImages = latestMessage.content
          .filter((c): c is ImageContent => c.contentType === 'image')
          .map((c) => `data:${c.mediaType};base64,${c.body}`);
        const attachments = latestMessage.content
          .filter(
            (c): c is AttachmentContent => c.contentType === 'attachment'
          )
          .map((c) => ({
            fileName: c.fileName ?? '',
            // The backend does not read the media type of attachments.
            fileType: '',
            extractedContent: c.body,
          }));
        postChat({
          content: params.content ?? latestMessageBody,
          base64EncodedImages,
          attachments,
          enableReasoning: params.enableReasoning,
          bot: params.bot
            ? {
                botId: params.bot.botId,
                hasKnowledge: params.bot.hasKnowledge,
                hasAgent: params.bot.hasAgent,
              }
            : undefined,
        });
      } else {
        // After regenerating
        const latestMessageBody = getTextContentBody(latestMessage.content);
        regenerate({
          enableReasoning: params.enableReasoning,
          content: params.content ?? latestMessageBody,
          bot: params.bot,
        });
      }
    },
    relatedDocuments,
    reloadRelatedDocuments,
    loadingRelatedDocuments,
    relatedDocumentsError,
    giveFeedback: (messageId: string, feedback: PutFeedbackRequest) => {
      return feedbackApi
        .putFeedback(conversationId, messageId, feedback)
        .then(() => {
          mutate();
        });
    },
  };
};

export default useChat;
