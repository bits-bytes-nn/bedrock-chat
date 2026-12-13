import React, {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  PiCheck,
  PiDownloadSimple,
  PiMagnifyingGlass,
  PiPencilLine,
  PiPlus,
  PiTrash,
  PiX,
} from 'react-icons/pi';
import { useNavigate } from 'react-router-dom';
import useConversation from '../hooks/useConversation';
import useConversationSearch from '../hooks/useConversationSearch';
import useSearchEnabled from '../hooks/useSearchEnabled';
import { ConversationMeta } from '../@types/conversation';
import ButtonIcon from '../components/ButtonIcon';
import InputText from '../components/InputText';
import { useNewChat, useSetChatConversationId } from '../hooks/useChat';
import DialogConfirmDeleteChat from '../components/DialogConfirmDeleteChat';
import Button from '../components/Button';
import ListPageLayout from '../layouts/ListPageLayout';
import ConversationSearchResults from '../components/ConversationSearchResults';
import { isSubmitEnter } from '../utils/KeyboardUtils';
import useSnackbar from '../hooks/useSnackbar';
import { getApiErrorMessage } from '../utils/ErrorUtils';
import useConversationApi from '../hooks/useConversationApi';
import {
  conversationToMarkdown,
  exportFileName,
  filterByTitle,
} from '../utils/ConversationExport';
import { saveTextFile } from '../utils/SaveFile';

const ConversationHistoryPage: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { open: openSnackbar } = useSnackbar();
  const [isOpenDeleteDialog, setIsOpenDeleteDialog] = useState(false);
  const [targetConversation, setTargetConversation] =
    useState<ConversationMeta>();
  const [editingConversationId, setEditingConversationId] = useState<
    string | null
  >(null);
  const [tempTitle, setTempTitle] = useState('');
  const [inputValue, setInputValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const setConversationId = useSetChatConversationId();
  const newChat = useNewChat();
  const {
    conversations,
    deleteConversation,
    updateTitle,
    isLoadingConversations,
    conversationsError,
  } = useConversation();

  // Search hook
  const {
    searchResults,
    isSearching,
    isSearchError,
    hasSearched,
    displayQuery,
    handleSearch,
    clearSearch,
    retrySearch,
  } = useConversationSearch();
  const searchEnabled = useSearchEnabled();
  const conversationApi = useConversationApi();

  // Input change handler: the search of the bot store when it is on, else
  // a filter of the list by title.
  const handleInputChange = useCallback(
    (value: string) => {
      setInputValue(value);
      if (searchEnabled) {
        handleSearch(value);
      }
    },
    [handleSearch, searchEnabled]
  );

  // Clear search
  const handleClearSearch = useCallback(() => {
    setInputValue('');
    clearSearch();
  }, [clearSearch]);

  const shownConversations = useMemo(
    () =>
      searchEnabled || !conversations
        ? conversations
        : filterByTitle(conversations, inputValue),
    [conversations, inputValue, searchEnabled]
  );

  const onClickExport = useCallback(
    (e: React.MouseEvent, conversation: ConversationMeta) => {
      e.stopPropagation();
      conversationApi
        .fetchConversation(conversation.id)
        .then((full) =>
          saveTextFile(
            conversationToMarkdown(full, {
              user: t('conversationHistory.export.user'),
              assistant: t('conversationHistory.export.assistant'),
              attachment: (fileName) =>
                t('conversationHistory.export.attachment', { fileName }),
              image: t('conversationHistory.export.image'),
            }),
            exportFileName(full.title),
            'text/markdown'
          )
        )
        .catch(() => openSnackbar(t('error.loadFailed')));
    },
    [conversationApi, openSnackbar, t]
  );

  const onClickNewChat = useCallback(() => {
    newChat();
    navigate('/');
  }, [newChat, navigate]);

  const onClickDelete = useCallback(
    (e: React.MouseEvent, conversation: ConversationMeta) => {
      e.stopPropagation();
      setIsOpenDeleteDialog(true);
      setTargetConversation(conversation);
    },
    []
  );

  const onClickEdit = useCallback(
    (e: React.MouseEvent, conversation: ConversationMeta) => {
      e.stopPropagation();
      setEditingConversationId(conversation.id);
      setTempTitle(conversation.title);
    },
    []
  );

  const [isDeleting, setIsDeleting] = useState(false);
  const onDeleteConversation = useCallback(() => {
    if (targetConversation) {
      setIsDeleting(true);
      // Deletion process including optimistic update is handled in useConversation
      deleteConversation(targetConversation.id)
        .then(() => {
          setIsOpenDeleteDialog(false);
        })
        .catch(() => {
          openSnackbar(t('error.deleteConversation'));
        })
        .finally(() => {
          setIsDeleting(false);
        });
    }
  }, [deleteConversation, targetConversation, openSnackbar, t]);

  const onUpdateTitle = useCallback(
    (conversationId: string, title: string) => {
      // Exit edit mode
      setEditingConversationId(null);
      if (!title.trim()) {
        return;
      }

      // Update process including optimistic update is handled in useConversation
      updateTitle(conversationId, title).catch((e) => {
        openSnackbar(getApiErrorMessage(e) ?? t('error.updateTitle'));
      });
    },
    [openSnackbar, t, updateTitle]
  );

  const onClickConversation = useCallback(
    (conversationId: string) => {
      if (editingConversationId !== conversationId) {
        setConversationId(conversationId);
        navigate(`/${conversationId}`);
      }
    },
    [navigate, setConversationId, editingConversationId]
  );

  const formatDate = (timestamp: number) => {
    const date = new Date(timestamp);
    return date.toLocaleString();
  };

  useLayoutEffect(() => {
    if (editingConversationId && inputRef.current) {
      inputRef.current.focus();
    }
  }, [editingConversationId]);

  useLayoutEffect(() => {
    if (editingConversationId && inputRef.current) {
      const listener = (e: KeyboardEvent) => {
        if (isSubmitEnter(e)) {
          e.preventDefault();
          onUpdateTitle(editingConversationId, tempTitle);
        } else if (e.key === 'Escape') {
          setEditingConversationId(null);
        }
      };

      const currentRef = inputRef.current;

      currentRef.addEventListener('keydown', listener);
      return () => {
        currentRef.removeEventListener('keydown', listener);
      };
    }
  }, [editingConversationId, tempTitle, onUpdateTitle]);

  return (
    <>
      <DialogConfirmDeleteChat
        isOpen={isOpenDeleteDialog}
        target={targetConversation}
        loading={isDeleting}
        onDelete={onDeleteConversation}
        onClose={() => {
          setIsOpenDeleteDialog(false);
        }}
      />

      <ListPageLayout
        pageTitle={t('conversationHistory.pageTitle')}
        pageTitleActions={
          <Button
            className="text-sm"
            outlined
            icon={<PiPlus />}
            onClick={onClickNewChat}>
            {t('button.newChat')}
          </Button>
        }
        searchCondition={
          (searchEnabled || (conversations?.length ?? 0) > 0) && (
            <div className="relative mb-2">
              <InputText
                icon={<PiMagnifyingGlass />}
                placeholder={
                  searchEnabled
                    ? t('conversationHistory.searchConversation.placeholder')
                    : t('conversationHistory.filterByTitle')
                }
                value={inputValue}
                onChange={handleInputChange}
              />
              {inputValue && (
                <button
                  type="button"
                  aria-label={t('button.clear')}
                  className="absolute top-1/2 right-3 -translate-y-1/2 text-dark-gray hover:text-dark-gray dark:text-gray"
                  onClick={handleClearSearch}>
                  <PiX size={20} />
                </button>
              )}
            </div>
          )
        }
        isLoading={isLoadingConversations && !hasSearched}
        isEmpty={conversations?.length === 0 && !hasSearched}
        emptyMessage={t('conversationHistory.label.noConversations')}
        // Search results do not depend on the conversation list.
        errorMessage={
          conversationsError && !conversations && !hasSearched
            ? t('error.loadFailed')
            : undefined
        }>
        {/* Search results */}
        <ConversationSearchResults
          results={searchResults}
          isSearching={isSearching}
          isSearchError={isSearchError}
          hasSearched={hasSearched}
          searchQuery={displayQuery}
          onbackToConversationHistory={handleClearSearch}
          onSelectConversation={onClickConversation}
          onRetry={retrySearch}
        />

        {/* Regular conversation list (hidden during search) */}
        {!searchEnabled &&
          inputValue &&
          (conversations?.length ?? 0) > 0 &&
          shownConversations?.length === 0 && (
            <div
              role="status"
              className="p-2 text-sm text-dark-gray dark:text-light-gray">
              {t('conversationHistory.noTitleMatch')}
            </div>
          )}
        {!hasSearched &&
          shownConversations?.map((conversation) => (
            <div
              key={conversation.id}
              className="group flex cursor-pointer items-center justify-between border-b border-gray p-2 hover:bg-light-gray dark:border-dark-gray dark:hover:bg-aws-font-color-dark/10"
              onClick={() => onClickConversation(conversation.id)}>
              <div className="flex flex-col">
                {editingConversationId === conversation.id ? (
                  <div
                    className="flex items-center"
                    onClick={(e) => e.stopPropagation()}>
                    <input
                      ref={inputRef}
                      type="text"
                      className="w-64 bg-transparent text-base"
                      value={tempTitle}
                      onChange={(e) => setTempTitle(e.target.value)}
                    />
                    <ButtonIcon
                      label={t('button.rename')}
                      className="text-base"
                      onClick={() => onUpdateTitle(conversation.id, tempTitle)}
                      disabled={
                        !tempTitle.trim() ||
                        tempTitle.trim() === conversation.title
                      }>
                      <PiCheck />
                    </ButtonIcon>
                    <ButtonIcon
                      label={t('button.cancel')}
                      className="text-base"
                      onClick={() => setEditingConversationId(null)}>
                      <PiX />
                    </ButtonIcon>
                  </div>
                ) : (
                  <div className="flex items-center">
                    {/* The keyboard way into the row, whose click opens the
                        conversation; the row holds other buttons, so it is not
                        a button itself. */}
                    <button
                      type="button"
                      className="text-left text-base font-medium">
                      {conversation.title}
                    </button>
                    <ButtonIcon
                      label={t('button.edit')}
                      className="-my-2 mr-6 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                      onClick={(e) => onClickEdit(e, conversation)}>
                      <PiPencilLine />
                    </ButtonIcon>
                  </div>
                )}
                <div className="text-xs text-aws-font-color-light/70 dark:text-gray">
                  {formatDate(conversation.createTime)}
                </div>
              </div>
              {editingConversationId !== conversation.id && (
                <div className="flex items-center opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <ButtonIcon
                    label={t('conversationHistory.export.button')}
                    onClick={(e) => onClickExport(e, conversation)}>
                    <PiDownloadSimple />
                  </ButtonIcon>
                  <ButtonIcon
                    label={t('button.delete')}
                    onClick={(e) => onClickDelete(e, conversation)}>
                    <PiTrash />
                  </ButtonIcon>
                </div>
              )}
            </div>
          ))}
      </ListPageLayout>
    </>
  );
};

export default ConversationHistoryPage;
