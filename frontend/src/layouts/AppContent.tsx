import React, { useCallback, useEffect, useState } from 'react';
import Drawer from '../components/Drawer';
import { BaseProps } from '../@types/common';
import { ConversationMeta } from '../@types/conversation';
import LazyOutputText from '../components/LazyOutputText';
import { PiList, PiPlus } from 'react-icons/pi';
import ButtonIcon from '../components/ButtonIcon';
import SnackbarProvider from '../providers/SnackbarProvider';
import { Outlet } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import useDrawer from '../hooks/useDrawer';
import useConversation from '../hooks/useConversation';
import useBot from '../hooks/useBot';
import {
  clearChats,
  useChatConversationId,
  useIsGeneratedTitle,
  useNewChat,
} from '../hooks/useChat';
import { usePageLabel, usePageTitlePathPattern } from '../routes';
import useLoginUser from '../hooks/useLoginUser';
import DialogConfirmDeleteChat from '../components/DialogConfirmDeleteChat';
import DialogConfirmClearConversations from '../components/DialogConfirmClearConversations';
import DialogSelectLanguage from '../components/DialogSelectLanguage';
import useLocalStorage from '../hooks/useLocalStorage';
import DialogDrawerOptions from '../components/DialogDrawerOptions';
import DialogCustomInstructions from '../components/DialogCustomInstructions';
import useSnackbar from '../hooks/useSnackbar';

type Props = BaseProps & {
  signOut?: () => void;
};

const AppContent: React.FC<Props> = (props) => {
  const { t, i18n } = useTranslation();
  const { getPageLabel } = usePageLabel();
  const { switchOpen: switchDrawer } = useDrawer();
  const navigate = useNavigate();
  // The conversation ID of the chat state, which a new chat gets after its first answer.
  const conversationId = useChatConversationId();
  const {
    conversations,
    getTitle,
    updateTitle,
    deleteConversation,
    clearConversations: clear,
  } = useConversation();
  const { pinnedBots, starredBots, recentlyUsedUnstarredBots } = useBot();
  const newChat = useNewChat();
  const { mutate: clearCache } = useSWRConfig();
  const isGeneratedTitle = useIsGeneratedTitle();
  const { isConversationOrNewChat, pathPattern } = usePageTitlePathPattern();
  const { isAdmin } = useLoginUser();
  const { open: openSnackbar } = useSnackbar();
  const [theme] = useLocalStorage('theme', 'light');
  useEffect(() => {
    document.documentElement.className = theme;
  }, [theme]);

  const onClickNewChat = useCallback(() => {
    newChat();
    navigate('/');
  }, [newChat, navigate]);

  const [isOpenDeleteChat, setIsOpenDeleteChat] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<
    ConversationMeta | undefined
  >();

  // Disables the dialog buttons so that a double click does not delete twice.
  const [isDeleting, setIsDeleting] = useState(false);
  const deleteChat = useCallback(
    (targetConversationId: string) => {
      setIsDeleting(true);
      deleteConversation(targetConversationId)
        .then(() => {
          // Leave the chat only if the deleted conversation is the open one.
          if (targetConversationId === conversationId) {
            newChat();
            navigate('');
          }
          setIsOpenDeleteChat(false);
          setDeleteTarget(undefined);
        })
        .catch(() => {
          openSnackbar(t('error.deleteConversation'));
        })
        .finally(() => {
          setIsDeleting(false);
        });
    },
    [conversationId, deleteConversation, newChat, navigate, openSnackbar, t]
  );

  const [isOpenClearConversations, setIsOpenClearConversations] =
    useState(false);

  const clearConversations = useCallback(() => {
    setIsDeleting(true);
    clear()
      .then(() => {
        navigate('');
        setIsOpenClearConversations(false);
      })
      .catch((e) => {
        console.error(e);
        openSnackbar(t('error.clearConversations'));
      })
      .finally(() => {
        setIsDeleting(false);
      });
  }, [clear, navigate, openSnackbar, t]);

  const [isOpenSelectLanguage, setIsOpenSelectLanguage] = useState(false);
  const [isOpenDrawerOptions, setIsOpenDrawerOptions] = useState(false);
  const [isOpenCustomInstructions, setIsOpenCustomInstructions] =
    useState(false);
  const { drawerOptions, setDrawerOptions } = useDrawer();

  return (
    <div className="relative flex h-dvh w-screen bg-aws-paper-light dark:bg-aws-paper-dark">
      <Drawer
        isAdmin={isAdmin}
        pinnedBots={pinnedBots}
        conversations={conversations}
        starredBots={starredBots}
        recentlyUsedUnstarredBots={recentlyUsedUnstarredBots}
        updateConversationTitle={async (conversationId, title) => {
          // A blank title leaves the edit mode without renaming.
          if (!title.trim()) {
            return;
          }
          await updateTitle(conversationId, title);
        }}
        onSignOut={() => {
          // Drop the cached data of this user, so that the next user to sign in
          // does not see it before it is refetched.
          clearCache(() => true, undefined, { revalidate: false });
          clearChats();
          newChat();
          props.signOut?.();
        }}
        onDeleteConversation={(conversation) => {
          setIsOpenDeleteChat(true);
          setDeleteTarget(conversation);
        }}
        onClearConversations={() => setIsOpenClearConversations(true)}
        onSelectLanguage={() => setIsOpenSelectLanguage(true)}
        onClickDrawerOptions={() => {
          setIsOpenDrawerOptions(true);
        }}
        onClickCustomInstructions={() => setIsOpenCustomInstructions(true)}
      />
      <DialogConfirmDeleteChat
        isOpen={isOpenDeleteChat}
        target={deleteTarget}
        loading={isDeleting}
        onDelete={deleteChat}
        onClose={() => setIsOpenDeleteChat(false)}
      />
      <DialogConfirmClearConversations
        isOpen={isOpenClearConversations}
        loading={isDeleting}
        onClose={() => {
          setIsOpenClearConversations(false);
        }}
        onDelete={clearConversations}
      />
      <DialogSelectLanguage
        isOpen={isOpenSelectLanguage}
        initialLanguage={i18n.language}
        onSelectLanguage={(language) => {
          i18n.changeLanguage(language);
          setIsOpenSelectLanguage(false);
        }}
        onClose={() => {
          setIsOpenSelectLanguage(false);
        }}
      />
      <DialogCustomInstructions
        isOpen={isOpenCustomInstructions}
        onClose={() => setIsOpenCustomInstructions(false)}
      />
      <DialogDrawerOptions
        isOpen={isOpenDrawerOptions}
        drawerOptions={drawerOptions}
        onChangeDrawerOptions={(options) => {
          setDrawerOptions(options);
          setIsOpenDrawerOptions(false);
        }}
        onClose={() => setIsOpenDrawerOptions(false)}
      />

      <main className="relative flex min-h-dvh flex-1 flex-col overflow-y-hidden transition-width">
        <header className="visible flex h-12 w-full items-center bg-aws-squid-ink-light p-3 text-lg text-aws-font-color-white-light dark:bg-aws-squid-ink-dark dark:text-aws-font-color-white-dark lg:hidden lg:h-0">
          <button
            className="mr-2 rounded-full p-2 hover:brightness-50 focus:outline-hidden focus:ring-1 focus:ring-blue-500/50 "
            aria-label={t('button.menu')}
            onClick={() => {
              switchDrawer();
            }}>
            <PiList />
          </button>

          <div className="min-w-0 flex-1 justify-center truncate">
            {isGeneratedTitle ? (
              <>
                <LazyOutputText text={getTitle(conversationId ?? '')} />
              </>
            ) : (
              <>
                {isConversationOrNewChat
                  ? getTitle(conversationId ?? '')
                  : getPageLabel(pathPattern)}
              </>
            )}
          </div>

          <ButtonIcon label={t('button.newChat')} onClick={onClickNewChat}>
            <PiPlus />
          </ButtonIcon>
        </header>

        <div
          className="h-full overflow-hidden overflow-y-auto  text-aws-font-color-light dark:text-aws-font-color-dark"
          id="main">
          <SnackbarProvider>
            <Outlet />
          </SnackbarProvider>
        </div>
      </main>
    </div>
  );
};

export default AppContent;
