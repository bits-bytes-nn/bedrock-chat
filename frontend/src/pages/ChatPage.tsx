import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import InputChatContent from '../components/InputChatContent';
import useChat from '../hooks/useChat';
import { AttachmentType } from '../hooks/useChat';
import ChatMessage from '../components/ChatMessage';
import useScroll from '../hooks/useScroll';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  PiArrowsCounterClockwise,
  PiPenNib,
  PiWarningCircleFill,
} from 'react-icons/pi';
import Button from '../components/Button';
import { useTranslation } from 'react-i18next';
import SwitchBedrockModel from '../components/SwitchBedrockModel';
import {
  useIsRetiredModel,
  useModelContext,
  useModelLabel,
} from '../hooks/useModel';
import useSnackbar from '../hooks/useSnackbar';
import useBotApi from '../hooks/useBotApi';
import useConversation from '../hooks/useConversation';
import { BotSummary } from '../@types/bot';
import IconPinnedBot from '../components/IconPinnedBot.tsx';

import { copyBotUrl, isPinnedBot, canBePinned } from '../utils/BotUtils';
import { getApiErrorMessage } from '../utils/ErrorUtils';
import { isTemporaryMessageId } from '../utils/MessageUtils';
import { produce } from 'immer';
import { useSWRConfig } from 'swr';
import StatusSyncBot from '../components/StatusSyncBot';
import Alert from '../components/Alert';
import useBotSummary from '../hooks/useBotSummary';
import { StreamingState } from '../hooks/xstates/streaming.ts';
import { AgentToolsProps } from '../features/agent/types';
import { getRelatedDocumentsOfToolUse } from '../features/agent/utils/AgentUtils';
import { SyncStatus } from '../constants';
import { BottomHelper } from '../features/helper/components/BottomHelper';
import { isWindows } from 'react-device-detect';
import {
  DisplayMessageContent,
  PutFeedbackRequest,
  RelatedDocument,
} from '../@types/conversation';
import usePostMessageStreaming from '../hooks/usePostMessageStreaming.ts';
import useLoginUser from '../hooks/useLoginUser';
import useBotPinning from '../hooks/useBotPinning';
import Skeleton from '../components/Skeleton.tsx';
import { twMerge } from 'tailwind-merge';
import ButtonStar from '../components/ButtonStar.tsx';
import MenuBot from '../components/MenuBot.tsx';

// ChatMessageWithRelatedDocuments component moved outside to prevent re-creation on every render
type ChatMessageWithRelatedDocumentsProps = {
  chatContent: DisplayMessageContent;
  isStreaming: boolean;
  disabled: boolean;
  streamingReasoning: string;
  streamingTools: AgentToolsProps[];
  streamingRelatedDocuments: RelatedDocument[];
  streamingStateValue: string;
  disabledEdit: boolean;
  disabledBranch: boolean;
  botHasAgent: boolean;
  botHasKnowledge: boolean;
  relatedDocuments: RelatedDocument[];
  onChangeMessageId?: (messageId: string) => void;
  onSubmit?: (messageId: string, content: string) => void;
  onSubmitFeedback?: (messageId: string, feedback: PutFeedbackRequest) => void;
  /** Only for the last answer. */
  onRegenerate?: () => void;
  disabledRegenerate?: boolean;
};

const ChatMessageWithRelatedDocuments: React.FC<ChatMessageWithRelatedDocumentsProps> = React.memo((props) => {
  const { t } = useTranslation();
  const { chatContent: message } = props;

  const isAgentThinking = useMemo(() => {
    switch (props.streamingStateValue) {
      case StreamingState.STREAMING:
      case StreamingState.LEAVING:
        return props.isStreaming;
      default:
        return false;
    }
  }, [props.streamingStateValue, props.isStreaming]);

  const reasoning = useMemo(() => (
    isAgentThinking ? props.streamingReasoning : ''
  ), [isAgentThinking, props.streamingReasoning]);

  const tools: AgentToolsProps[] | undefined = useMemo(() => {
    if (isAgentThinking) {
      if (props.streamingTools.length > 0) {
        return props.streamingTools;
      }

      if (props.botHasAgent) {
        return [{ thought: t('agent.progress.label'), tools: {} }];
      }

      if (props.botHasKnowledge) {
        return [{ thought: t('bot.label.retrievingKnowledge'), tools: {} }];
      }

      return undefined;
    } else {
      if (props.botHasKnowledge) {
        const pseudoToolUseId = message.id;
        const relatedDocumentsOfVectorSearch = getRelatedDocumentsOfToolUse(
          props.relatedDocuments,
          pseudoToolUseId
        );
        if (relatedDocumentsOfVectorSearch != null && relatedDocumentsOfVectorSearch.length > 0) {
          return [{
            tools: {
              [pseudoToolUseId]: {
                name: 'knowledge_base_tool',
                status: 'success',
                input: {},
                relatedDocuments: relatedDocumentsOfVectorSearch,
              },
            },
          }];
        }
      }
      return undefined;
    }
  }, [isAgentThinking, props.streamingTools, props.botHasAgent, props.botHasKnowledge, message.id, props.relatedDocuments, t]);

  const relatedDocumentsForCitation = useMemo(
    () => isAgentThinking ? props.streamingRelatedDocuments : props.relatedDocuments,
    [isAgentThinking, props.streamingRelatedDocuments, props.relatedDocuments]
  );

  return (
    <ChatMessage
      tools={tools}
      reasoning={reasoning}
      chatContent={message}
      isStreaming={props.isStreaming}
      disabled={props.disabled}
      disabledEdit={props.disabledEdit}
      disabledBranch={props.disabledBranch}
      relatedDocuments={relatedDocumentsForCitation}
      onChangeMessageId={props.onChangeMessageId}
      onSubmit={props.onSubmit}
      onSubmitFeedback={props.onSubmitFeedback}
      onRegenerate={props.onRegenerate}
      disabledRegenerate={props.disabledRegenerate}
    />
  );
});

const NO_TOOLS: AgentToolsProps[] = [];
const NO_RELATED_DOCUMENTS: RelatedDocument[] = [];

const ChatPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { open: openSnackbar } = useSnackbar();
  const {
    errorDetail,
    errorConversationId,
    stop: stopAnswer,
    recoveringConversationId,
  } = usePostMessageStreaming();
  const { isAdmin } = useLoginUser();
  const { pinBot, unpinBot } = useBotPinning();

  const {
    streamingState,
    conversationError,
    postingMessage,
    isStreamingHere,
    answeringConversationId,
    newChat,
    postChat,
    messages,
    conversationId,
    conversation,
    openConversation,
    hasError,
    retryPostChat,
    setCurrentMessageId,
    regenerate,
    continueGenerate,
    getPostedModel,
    loadingConversation,
    shouldContinue,
    relatedDocuments,
    giveFeedback,
    reasoningEnabled,
    setReasoningEnabled,
    supportReasoning,
  } = useChat();
  // A failed new chat keeps the page conversation ID empty.
  const visibleErrorDetail =
    errorConversationId === conversationId || conversationId === ''
      ? errorDetail
      : null;

  // Error Handling
  useEffect(() => {
    if (conversationError) {
      if (conversationError.response?.status === 404) {
        openSnackbar(t('error.notFoundConversation'));
        newChat();
        navigate('/');
      } else {
        openSnackbar(
          getApiErrorMessage(conversationError) ?? t('error.loadFailed')
        );
      }
    }
  }, [conversationError, navigate, newChat, openSnackbar, t]);

  const { getBotId } = useConversation();

  const { scrollToBottom, scrollToTop } = useScroll(conversationId);

  const { conversationId: paramConversationId, botId: paramBotId } =
    useParams();

  // The conversation list may not be loaded yet, or may not include the conversation.
  const botId = useMemo(() => {
    return paramBotId ?? conversation?.botId ?? getBotId(conversationId);
  }, [conversation?.botId, conversationId, getBotId, paramBotId]);

  const {
    data: bot,
    error: botError,
    isLoading: isLoadingBot,
    mutate: mutateBot,
  } = useBotSummary(botId ?? undefined);

  const [pageTitle, setPageTitle] = useState('');
  const [isAvailabilityBot, setIsAvailabilityBot] = useState(false);

  useEffect(() => {
    setIsAvailabilityBot(false);
    if (bot) {
      setIsAvailabilityBot(true);
      setPageTitle(bot.title);
    } else {
      setPageTitle(t('bot.label.normalChat'));
    }
    if (botError) {
      setPageTitle(t('bot.label.notAvailableBot'));

      // redirect to new chat(no bot chat) if not set conversationId
      if (!conversationId) {
        openSnackbar(t('error.cannotAccessBot'));
        newChat();
        navigate('/');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot, botError]);

  const description = useMemo<string>(() => {
    if (!bot) {
      return '';
    } else {
      return bot.description;
    }
  }, [bot]);

  const isLastAssistantMessageEmpty = useMemo(() => {
    if (messages.length === 0) {
      return false;
    }

    const lastMessage = messages[messages.length - 1];
    return lastMessage.role === 'assistant' && lastMessage.content.length === 0;
  }, [messages]);

  const disabledInput = useMemo(() => {
    return botId !== null && !isAvailabilityBot && !isLoadingBot;
  }, [botId, isAvailabilityBot, isLoadingBot]);

  useEffect(() => {
    openConversation(paramConversationId ?? '', paramBotId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paramConversationId, paramBotId]);

  const inputBotParams = useMemo(() => {
    return botId
      ? {
          botId: botId,
          hasKnowledge: bot?.hasKnowledge ?? false,
          hasAgent: bot?.hasAgent ?? false,
        }
      : undefined;
  }, [bot?.hasKnowledge, botId, bot?.hasAgent]);

  const onSend = useCallback(
    (
      content: string,
      enableReasoning: boolean,
      base64EncodedImages?: string[],
      attachments?: AttachmentType[]
    ) => {
      postChat({
        content,
        base64EncodedImages,
        attachments,
        bot: inputBotParams,
        enableReasoning,
      });
    },
    [inputBotParams, postChat]
  );

  const onChangeCurrentMessageId = useCallback(
    (messageId: string) => {
      setCurrentMessageId(messageId);
    },
    [setCurrentMessageId]
  );

  const focusInputRef = useRef<HTMLElement | null>(null);
  // regenerate and retryPostChat change on every render. Read them through a ref
  // so that the callback, and the memoized messages that receive it, stay stable.
  const editHandlers = useRef({ hasError, inputBotParams, regenerate, retryPostChat, reasoningEnabled });
  editHandlers.current = { hasError, inputBotParams, regenerate, retryPostChat, reasoningEnabled };
  const onSubmitEditedContent = useCallback(
    (messageId: string, content: string) => {
      const { hasError, inputBotParams, regenerate, retryPostChat, reasoningEnabled } =
        editHandlers.current;
      // While the last turn failed, only its message can be edited and sent again.
      if (hasError) {
        retryPostChat({
          content,
          bot: inputBotParams,
          enableReasoning: reasoningEnabled,
        });
      } else {
        regenerate({
          messageId,
          content,
          bot: inputBotParams,
          enableReasoning: reasoningEnabled,
        });
      }
    },
    []
  );

  // giveFeedback changes on every render. Read it through a ref, like the edit
  // handlers, so that the memoized messages do not re-render while streaming.
  const feedbackHandlers = useRef({ conversationId, giveFeedback });
  feedbackHandlers.current = { conversationId, giveFeedback };
  const onSubmitFeedback = useCallback(
    (messageId: string, feedback: PutFeedbackRequest) => {
      const { conversationId, giveFeedback } = feedbackHandlers.current;
      // The backend has not saved a temporary message yet.
      if (conversationId && !isTemporaryMessageId(messageId)) {
        giveFeedback(messageId, feedback).catch((e) => {
          console.error(e);
          openSnackbar(getApiErrorMessage(e) ?? t('error.feedbackFailed'));
        });
      }
    },
    [openSnackbar, t]
  );

  // Stable, so that the memoized messages are not rendered again for it.
  const onRegenerateLast = useCallback(() => {
    const { inputBotParams, regenerate, reasoningEnabled } = editHandlers.current;
    regenerate({ bot: inputBotParams, enableReasoning: reasoningEnabled });
    // The button goes with the answer it replaces; keep the keyboard in the
    // chat. Not on touch screens, where focus opens the on-screen keyboard.
    if (window.matchMedia?.('(hover: hover)').matches) {
      focusInputRef.current?.focus();
    }
  }, []);

  const onContinueGenerate = useCallback(() => {
    continueGenerate({ bot: inputBotParams });
  }, [inputBotParams, continueGenerate]);

  useLayoutEffect(() => {
    if (messages.length > 0) {
      scrollToBottom();
    } else {
      scrollToTop();
    }
  }, [messages, scrollToBottom, scrollToTop]);

  const { updateBotStarred } = useBotApi();
  const { mutate: mutateCache } = useSWRConfig();
  const onClickBotEdit = useCallback(
    (botId: string) => {
      navigate(`/bot/edit/${botId}`);
    },
    [navigate]
  );

  const onClickStar = useCallback(async () => {
    if (!bot) {
      return;
    }
    const isStarred = !bot.isStarred;
    mutateBot(
      produce(bot, (draft) => {
        draft.isStarred = isStarred;
      }),
      {
        revalidate: false,
      }
    );

    updateBotStarred(bot.id, { starred: isStarred })
      .catch((e) => {
        openSnackbar(getApiErrorMessage(e) ?? t('bot.error.failStar'));
      })
      .finally(() => {
        // Also reverts the optimistic update after a failure.
        mutateBot();
        // Refresh the bot lists, such as the starred bots in the drawer.
        mutateCache((key) => Array.isArray(key) && key[0] === 'bot');
      });
  }, [bot, mutateBot, mutateCache, openSnackbar, t, updateBotStarred]);

  const onClickCopyUrl = useCallback((botId: string) => {
    copyBotUrl(botId);
  }, []);

  const onClickSyncError = useCallback(() => {
    navigate(`/bot/edit/${bot?.id}`);
  }, [bot?.id, navigate]);

  const [dndMode, setDndMode] = useState(false);
  const onDragOver: React.DragEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      // Documents can be attached for every model; unsupported files are
      // reported on drop.
      if (e.dataTransfer.types.includes('Files')) {
        setDndMode(true);
      }
      e.preventDefault();
    },
    []
  );

  const endDnd: React.DragEventHandler<HTMLDivElement> = useCallback((e) => {
    setDndMode(false);
    e.preventDefault();
  }, []);

  // dragleave also fires when the pointer moves onto a child element.
  const onDragLeave: React.DragEventHandler<HTMLDivElement> = useCallback(
    (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setDndMode(false);
      }
    },
    []
  );


  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isNewConversationCommand = (() => {
        if (event.code !== 'KeyO') {
          return false;
        }
        if (isWindows) {
          return event.ctrlKey && event.shiftKey;
        } else {
          return event.metaKey && event.shiftKey;
        }
      })();
      const isFocusChatInputCommand = event.code === 'Escape' && event.shiftKey;

      if (isNewConversationCommand) {
        event.preventDefault();

        newChat();
        if (botId) {
          navigate(`/bot/${botId}`);
        } else {
          navigate('/');
        }
      } else if (isFocusChatInputCommand) {
        focusInputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  });

  useModelContext(botId, bot?.activeModels);
  const postedModelLabel = useModelLabel(getPostedModel());
  // A conversation on a retired model can be read but not continued.
  const onRetiredModel = useIsRetiredModel(
    messages.length > 0 ? getPostedModel() : undefined
  );

  const togglePinBot = useCallback(
    (bot: BotSummary) => {
      mutateBot(
        produce(bot, (draft) => {
          draft.sharedStatus = isPinnedBot(bot.sharedStatus)
            ? 'shared'
            : 'pinned@000';
        }),
        {
          revalidate: false,
        }
      );

      if (isPinnedBot(bot.sharedStatus)) {
        unpinBot(bot.id).finally(() => {
          mutateBot();
        });
      } else {
        pinBot(bot.id, 0).finally(() => {
          mutateBot();
        });
      }
    },
    [mutateBot, pinBot, unpinBot]
  );

  const canSwitchPinned = useMemo(() => {
    return isAdmin && canBePinned(bot?.sharedScope ?? 'private');
  }, [bot?.sharedScope, isAdmin]);

  return (
    <div
      className="relative flex h-full flex-1 flex-col"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={endDnd}
      onDragEnd={endDnd}>
      <div className="flex-1 overflow-hidden">
        <div className="sticky top-0 z-10 mb-1.5 flex h-14 w-full items-center justify-between border-b border-gray bg-aws-paper-light p-2 dark:bg-aws-paper-dark">
          <div className="flex w-full min-w-0 justify-between">
            {/* min-w-0 down to the label, so that a long title and the model
                label shrink instead of covering the buttons on a phone. */}
            <div className="min-w-0 p-2">
              {/* Room for the bot's buttons, which sit over the header's right end. */}
              <div
                className={twMerge(
                  'flex min-w-0 items-center whitespace-nowrap font-bold',
                  isAvailabilityBot ? 'mr-36' : 'mr-10'
                )}>
                {isLoadingBot ? (
                  <Skeleton className="h-5 w-32" />
                ) : (
                  <>
                    <IconPinnedBot
                      botSharedStatus={bot?.sharedStatus}
                      className="mr-1 text-aws-aqua"
                    />
                    <span className="truncate">{pageTitle}</span>
                    {/* The model of the conversation, next to its title. */}
                    {getPostedModel() && (
                      <span className="ml-3 truncate text-xs font-normal text-dark-gray dark:text-light-gray">
                        {t('app.currentModel', { model: postedModelLabel })}
                      </span>
                    )}
                  </>
                )}
              </div>
            </div>

            {isLoadingBot && (
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="size-7" />
                <Skeleton className="h-7 w-12" />
              </div>
            )}

            {isAvailabilityBot && !isLoadingBot && (
              <div className="absolute -top-1 right-0 flex h-full items-center">
                <div className="h-full w-12 bg-linear-to-r from-transparent to-aws-paper-light dark:to-aws-paper-dark"></div>
                <div className="flex items-center bg-aws-paper-light dark:bg-aws-paper-dark">
                  {bot?.owned && (
                    <StatusSyncBot
                      syncStatus={bot.syncStatus}
                      onClickError={onClickSyncError}
                    />
                  )}

                  <ButtonStar
                    isStarred={bot?.isStarred ?? false}
                    onClick={onClickStar}
                  />

                  <MenuBot
                    className="mx-1"
                    {...(bot?.owned && {
                      onClickEdit: () => {
                        onClickBotEdit(bot.id);
                      },
                    })}
                    {...(bot?.sharedScope !== 'private' && {
                      onClickCopyUrl: () => {
                        onClickCopyUrl(bot?.id ?? '');
                      },
                    })}
                    {...(canSwitchPinned
                      ? {
                          onClickSwitchPinned: () => {
                            if (bot) {
                              togglePinBot(bot);
                            }
                          },
                          isPinned: isPinnedBot(bot?.sharedStatus ?? ''),
                        }
                      : {
                          isPinned: undefined,
                          onClickSwitchPinned: undefined,
                        })}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
        <section className="relative size-full flex-1 overflow-auto pb-9">
          <div className="h-full">
            <div
              id="messages"
              role="presentation"
              className="flex h-full flex-col overflow-auto pb-16">
              {messages?.length === 0 ? (
                <div className="relative mb-[45vh]  flex w-full flex-col items-center justify-center">
                  {!loadingConversation && (
                    <SwitchBedrockModel className="mb-6 mt-3 w-min" />
                  )}
                  <div className="px-4 text-center md:px-20">
                    <div className="text-lg font-bold">
                      {isLoadingBot && botId && (
                        <Skeleton className="h-5 w-32" />
                      )}
                      {!isLoadingBot && bot && (
                        <div className="flex items-baseline justify-center">
                          <IconPinnedBot
                            botSharedStatus={bot?.sharedStatus}
                            className="mr-1 shrink-0 text-aws-aqua"
                          />
                          <div>{pageTitle}</div>
                        </div>
                      )}
                    </div>
                    <div className="mt-3 text-xs text-dark-gray dark:text-light-gray">
                      {isLoadingBot ? (
                        <Skeleton className="mt-1 h-3 w-64" />
                      ) : (
                        description
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {messages?.map((message, idx, array) => {
                    // Only the last message streams. Others get constant props so
                    // that memoization skips them while tokens arrive.
                    const isLast = idx + 1 === array.length;
                    return (
                    <div
                      key={message.id}
                      className={`${
                        message.role === 'assistant'
                          ? 'bg-aws-squid-ink-light/5 dark:bg-aws-squid-ink-dark/35'
                          : ''
                      }`}>
                      <ChatMessageWithRelatedDocuments
                        chatContent={message}
                        isStreaming={isStreamingHere && isLast}
                        disabled={postingMessage}
                        // Editing an earlier message would branch off the unsaved failed one.
                        disabledEdit={(hasError && !isLast) || onRetiredModel}
                        // Switching branches would leave the unsaved failed message.
                        disabledBranch={hasError}
                        streamingReasoning={isLast ? streamingState.context.reasoning : ''}
                        streamingTools={isLast ? streamingState.context.tools : NO_TOOLS}
                        streamingRelatedDocuments={
                          isLast ? streamingState.context.relatedDocuments : NO_RELATED_DOCUMENTS
                        }
                        streamingStateValue={isStreamingHere && isLast ? (streamingState.value as string) : StreamingState.SLEEPING}
                        botHasAgent={bot?.hasAgent ?? false}
                        botHasKnowledge={bot?.hasKnowledge ?? false}
                        relatedDocuments={relatedDocuments ?? NO_RELATED_DOCUMENTS}
                        onChangeMessageId={onChangeCurrentMessageId}
                        onSubmit={onSubmitEditedContent}
                        onSubmitFeedback={onSubmitFeedback}
                        {...(isLast &&
                          message.role === 'assistant' &&
                          array.length > 1 && {
                            onRegenerate: onRegenerateLast,
                            disabledRegenerate:
                              postingMessage || hasError || disabledInput || onRetiredModel,
                          })}
                      />
                      <div className="w-full border-b border-aws-squid-ink-light/10 dark:border-aws-squid-ink-dark/10"></div>
                    </div>
                    );
                  })}
                </>
              )}
              {/* Stored with the conversation, so it outlives a reload. */}
              {!postingMessage &&
                !hasError &&
                !disabledInput &&
                shouldContinue && (
                  <div className="mb-12 mt-2 flex items-center justify-center px-4 text-sm text-aws-font-color-light/80 dark:text-aws-font-color-dark/80">
                    <PiWarningCircleFill className="mr-1 shrink-0 text-xl text-yellow" />
                    {bot?.owned
                      ? t('error.maxTokensReached')
                      : t('error.maxTokensReachedWithoutSettings')}
                  </div>
                )}
              {hasError && (
                <div className="mb-12 mt-2 flex flex-col items-center">
                  <div className="flex items-center font-bold text-red dark:text-red-400">
                    <PiWarningCircleFill className="mr-1 text-2xl" />
                    {visibleErrorDetail ?? t('error.answerResponse')}
                  </div>

                  <Button
                    className="mt-2 shadow-sm "
                    icon={<PiArrowsCounterClockwise />}
                    outlined
                    disabled={postingMessage || onRetiredModel}
                    onClick={() => {
                      retryPostChat({
                        enableReasoning: reasoningEnabled,
                        bot: inputBotParams,
                      });
                    }}>
                    {t('button.resend')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>

      <div
        className={twMerge(
          'bottom-0 z-0 flex w-full flex-col items-center justify-center',
          messages.length === 0 ? 'absolute top-2/3 -translate-y-1/2' : ''
        )}>
        {bot && bot.syncStatus !== SyncStatus.SUCCEEDED && (
          <div className="mb-8 w-11/12 md:w-1/2">
            <Alert
              severity="warning"
              title={t('bot.alert.sync.incomplete.title')}>
              {t('bot.alert.sync.incomplete.body')}
            </Alert>
          </div>
        )}
        {/* Posting needs the loaded messages of an existing conversation. */}
        {conversationId === '' && messages.length === 0 && !loadingConversation && (
          <div className="mb-3 flex w-11/12 flex-wrap-reverse justify-start gap-2 md:w-10/12 lg:w-4/6">
            {bot?.conversationQuickStarters?.map((qs, idx) => (
              <button
                type="button"
                key={idx}
                disabled={postingMessage}
                className="w-full rounded-2xl border border-aws-squid-ink-light/20 bg-white p-2 text-left text-sm text-dark-gray hover:shadow-lg hover:shadow-gray disabled:opacity-30 disabled:hover:shadow-none dark:border-aws-squid-ink-dark/20 dark:bg-aws-ui-color-dark dark:text-light-gray sm:w-[calc(50%-0.5rem)] lg:w-[calc(33.333%-0.5rem)]"
                onClick={() => {
                  onSend(qs.example, reasoningEnabled);
                }}>
                <div>
                  <PiPenNib />
                </div>
                {qs.title}
              </button>
            ))}
          </div>
        )}

        {/* Mounted always, so that screen readers announce the text when it
            appears; recovery runs while this chat's answer is being posted. */}
        <div
          role="status"
          className="mb-1 w-11/12 text-center text-sm text-dark-gray empty:hidden md:w-10/12 lg:w-4/6 dark:text-light-gray">
          {recoveringConversationId !== null && isStreamingHere
            ? t('error.predict.waitingForSavedAnswer')
            : null}
        </div>
        {answeringConversationId !== null && (
          <div
            role="status"
            className="mb-1 w-11/12 text-center text-sm text-dark-gray md:w-10/12 lg:w-4/6 dark:text-light-gray">
            {t('app.answeringElsewhere')}{' '}
            {answeringConversationId && (
              <Link
                className="underline"
                to={`/${answeringConversationId}`}>
                {t('app.openAnsweringChat')}
              </Link>
            )}
          </div>
        )}
        <InputChatContent
          className="mb-7 w-11/12 md:w-10/12 lg:w-4/6"
          dndMode={dndMode}
          disabledSend={
            postingMessage ||
            hasError ||
            isLastAssistantMessageEmpty ||
            onRetiredModel ||
            // A conversation that is loading or failed to load has no message
            // to answer yet.
            (!!conversationId && messages.length === 0) ||
            // Until the bot loads, its model allowlist is unknown.
            (botId !== null && isLoadingBot)
          }
          disabledContinue={postingMessage || hasError || onRetiredModel}
          disabled={disabledInput || onRetiredModel}
          placeholder={
            onRetiredModel
              ? t('model.retiredConversation')
              : disabledInput
                ? t('bot.label.notAvailableBotInputMessage')
                : undefined
          }
          canContinue={shouldContinue && messages.length > 1}
          isLoading={postingMessage}
          isNewChat={messages.length == 0}
          onSend={onSend}
          // One answer is written at a time; it can be stopped from any chat.
          onStop={stopAnswer ?? undefined}
          continueGenerate={onContinueGenerate}
          ref={focusInputRef}
          supportReasoning={supportReasoning}
          reasoningEnabled={reasoningEnabled}
          onChangeReasoning={setReasoningEnabled}
        />
      </div>
      <BottomHelper />
    </div>
  );
};

export default ChatPage;
