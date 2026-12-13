import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BaseProps } from '../@types/common';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import useDrawer from '../hooks/useDrawer';
import ButtonIcon from './ButtonIcon';
import {
  PiArrowRight,
  PiChartLine,
  PiChat,
  PiChatCenteredDotsDuotone,
  PiCheck,
  PiCompass,
  PiListBullets,
  PiNotePencil,
  PiPencilLine,
  PiPlugs,
  PiPresentationChart,
  PiRobot,
  PiTrash,
  PiX,
} from 'react-icons/pi';
import LazyOutputText from './LazyOutputText';
import { ConversationMeta } from '../@types/conversation';
import { BotListItem } from '../@types/bot';
import { isMobile } from 'react-device-detect';
import { useChatConversationId, useNewChat } from '../hooks/useChat';
import { useTranslation } from 'react-i18next';
import Menu from './Menu';
import DrawerItem from './DrawerItem';
import ExpandableDrawerGroup from './ExpandableDrawerGroup';
import { usePageLabel } from '../routes';
import { twMerge } from 'tailwind-merge';
import Button from './Button';
import Skeleton from './Skeleton';
import { isPinnedBot } from '../utils/BotUtils';
import IconPinnedBot from './IconPinnedBot';
import useGlobalConfig from '../hooks/useGlobalConfig';
import { isSubmitEnter } from '../utils/KeyboardUtils';
import { getApiErrorMessage } from '../utils/ErrorUtils';
import useSnackbar from '../hooks/useSnackbar';

type Props = BaseProps & {
  isAdmin: boolean;
  conversations?: ConversationMeta[];
  pinnedBots?: BotListItem[];
  starredBots?: BotListItem[];
  recentlyUsedUnstarredBots?: BotListItem[];
  updateConversationTitle: (
    conversationId: string,
    title: string
  ) => Promise<void>;
  onSignOut: () => void;
  onDeleteConversation: (conversation: ConversationMeta) => void;
  onClearConversations: () => void;
  onSelectLanguage: () => void;
  onClickDrawerOptions: () => void;
  onClickCustomInstructions: () => void;
};

type ItemProps = BaseProps & {
  label: string;
  conversationId: string;
  generatedTitle?: boolean;
  updateTitle: (conversationId: string, title: string) => Promise<void>;
  onClick: () => void;
  onDelete: () => void;
};

const Item: React.FC<ItemProps> = (props) => {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { conversationId: pathParam } = useParams();
  const conversationId = useChatConversationId();
  const [tempLabel, setTempLabel] = useState('');
  const [editing, setEditing] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  const active = useMemo<boolean>(() => {
    return (
      pathParam === props.conversationId ||
      ((pathname === '/' || pathname.startsWith('/bot/')) &&
        conversationId == props.conversationId)
    );
  }, [conversationId, pathParam, pathname, props.conversationId]);

  const onClickEdit = useCallback(() => {
    setEditing(true);
    setTempLabel(props.label);
  }, [props.label]);

  const { open: openSnackbar } = useSnackbar();
  const { updateTitle, conversationId: itemConversationId } = props;
  const submitTitle = useCallback(
    (title: string) => {
      updateTitle(itemConversationId, title)
        .then(() => {
          setEditing(false);
        })
        .catch((e) => {
          // Stay in the edit mode, so that the user can try again.
          openSnackbar(getApiErrorMessage(e) ?? t('error.updateTitle'));
        });
    },
    [itemConversationId, openSnackbar, t, updateTitle]
  );

  const onClickUpdate = useCallback(() => {
    submitTitle(tempLabel);
  }, [submitTitle, tempLabel]);

  const onClickDelete = useCallback(() => {
    props.onDelete();
  }, [props]);

  useLayoutEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    }
  }, [editing]);

  useLayoutEffect(() => {
    if (editing) {
      const listener = (e: DocumentEventMap['keydown']) => {
        if (isSubmitEnter(e)) {
          e.preventDefault();

          submitTitle(tempLabel);
        }
      };
      inputRef.current?.addEventListener('keydown', listener);

      inputRef.current?.focus();

      const input = inputRef.current;
      return () => {
        input?.removeEventListener('keydown', listener);
      };
    }
  }, [editing, submitTitle, tempLabel]);

  return (
    <DrawerItem
      isActive={active}
      isBlur={!editing}
      to={`/${props.conversationId}`}
      onClick={props.onClick}
      icon={<PiChat />}
      labelComponent={
        <>
          {editing ? (
            <input
              ref={inputRef}
              type="text"
              className="w-full bg-transparent"
              value={tempLabel}
              onChange={(e) => {
                setTempLabel(e.target.value);
              }}
            />
          ) : (
            <>
              {props.generatedTitle ? (
                <LazyOutputText text={props.label} />
              ) : (
                <>{props.label}</>
              )}
            </>
          )}
        </>
      }
      actionComponent={
        <>
          {active && !editing && (
            <>
              <ButtonIcon
                className="text-base"
                label={t('button.rename')}
                onClick={onClickEdit}>
                <PiPencilLine />
              </ButtonIcon>

              <ButtonIcon
                className="text-base"
                label={t('button.delete')}
                onClick={onClickDelete}>
                <PiTrash />
              </ButtonIcon>
            </>
          )}
          {editing && (
            <>
              <ButtonIcon
                className="text-base"
                label={t('button.done')}
                onClick={onClickUpdate}>
                <PiCheck />
              </ButtonIcon>

              <ButtonIcon
                className="text-base"
                label={t('button.cancel')}
                onClick={() => {
                  setEditing(false);
                }}>
                <PiX />
              </ButtonIcon>
            </>
          )}
        </>
      }
    />
  );
};

const Drawer: React.FC<Props> = (props) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { getPageLabel } = usePageLabel();
  const { opened, switchOpen, drawerOptions } = useDrawer();
  const { conversations, pinnedBots, starredBots, recentlyUsedUnstarredBots } = props;

  const location = useLocation();

  const [prevConversations, setPrevConversations] =
    useState<typeof conversations>();
  // The new conversation whose generated title is shown lazily.
  const [generatedTitleConversationId, setGeneratedTitleConversationId] =
    useState<string | null>(null);

  const newChat = useNewChat();
  const conversationId = useChatConversationId();
  const { botId } = useParams();
  const { getGlobalConfig } = useGlobalConfig();
  const { data: globalConfig } = getGlobalConfig();
  const logoSrc = globalConfig?.logoPath ?? '';
  const searchEnabled = globalConfig?.searchEnabled;

  useEffect(() => {
    setPrevConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    // A new chat shows its title lazily
    if (!conversations || !prevConversations) {
      return;
    }
    if (conversations.length > prevConversations.length) {
      setGeneratedTitleConversationId(
        conversations.find(
          (c) => !prevConversations.some((pc) => c.id === pc.id)
        )?.id ?? null
      );
    }
  }, [conversations, prevConversations]);

  const onClickNewChat = useCallback(() => {
    newChat();
    closeSmallDrawer();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onClickNewBotChat = useCallback(
    () => {
      newChat();
      closeSmallDrawer();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const smallDrawer = useRef<HTMLDivElement>(null);

  const closeSmallDrawer = useCallback(() => {
    if (smallDrawer.current?.classList.contains('visible')) {
      switchOpen();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onClickLogo = useCallback(() => {
    navigate('/');
    closeSmallDrawer();
  }, [navigate, closeSmallDrawer]);

  useLayoutEffect(() => {
    // Follow the window size
    const onResize = () => {
      if (isMobile) {
        return;
      }

      // Update the state when the small-screen drawer is open and the window grows
      if (!smallDrawer.current?.checkVisibility() && opened) {
        switchOpen();
      }
    };
    onResize();

    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const isAdminPanel = useMemo(() => {
    return location.pathname.startsWith('/admin');
  }, [location.pathname]);

  return (
    <>
      <div className="relative h-full overflow-y-auto bg-aws-squid-ink-light scrollbar-thin dark:bg-aws-ui-color-dark">
        <nav
          className={`lg:visible lg:w-64 ${
            opened ? 'visible w-64' : 'invisible w-0'
          } text-sm  text-white transition-width`}>
          {logoSrc && (
            <div className="sticky top-0 z-10 flex items-center justify-center border-b border-white/10 bg-aws-squid-ink-light px-4 py-6 dark:bg-aws-squid-ink-dark">
              <button
                type="button"
                onClick={onClickLogo}
                className="flex w-full items-center justify-center focus:outline-hidden focus:ring-2 focus:ring-white/60 focus:ring-offset-2 focus:ring-offset-transparent">
                <img
                  src={logoSrc}
                  alt={t('app.name')}
                  className="h-10 w-auto max-w-[170px]"
                  loading="lazy"
                />
              </button>
            </div>
          )}
          {!isAdminPanel && (
            <>
              {drawerOptions.show.newChat && (
                <DrawerItem
                  isActive={false}
                  icon={<PiNotePencil />}
                  to="/"
                  onClick={onClickNewChat}
                  labelComponent={t('button.newChat')}
                />
              )}
              {drawerOptions.show.myBots && (
                <DrawerItem
                  isActive={false}
                  icon={<PiListBullets />}
                  to="/bot/my"
                  labelComponent={getPageLabel('/bot/my')}
                  onClick={closeSmallDrawer}
                />
              )}
              {drawerOptions.show.discoverBots && searchEnabled && (
                <DrawerItem
                  isActive={false}
                  icon={<PiCompass />}
                  to="/bot/discover"
                  labelComponent={getPageLabel('/bot/discover')}
                  onClick={closeSmallDrawer}
                />
              )}

              {drawerOptions.show.pinnedBots &&
                pinnedBots?.filter((bot) => bot.available).length ? (
                  <ExpandableDrawerGroup
                    label={t('app.pinnedBots')}
                    className="border-t border-white/10 bg-aws-squid-ink-light pt-1 dark:bg-aws-squid-ink-dark">
                    {pinnedBots
                      .filter((bot) => bot.available)
                      .map((bot) => (
                        <DrawerItem
                          key={bot.id}
                          isActive={botId === bot.id && !conversationId}
                          to={`/bot/${bot.id}`}
                          icon={<IconPinnedBot showAlways />}
                          labelComponent={bot.title}
                          onClick={onClickNewBotChat}
                        />
                      ))}
                  </ExpandableDrawerGroup>
                ) : null}

              {drawerOptions.show.starredBots && (
                <ExpandableDrawerGroup
                  label={t('app.starredBots')}
                  className="border-t border-white/10 bg-aws-squid-ink-light pt-1 dark:bg-aws-squid-ink-dark">
                  {starredBots === undefined && (
                    <div className="flex flex-col gap-2 p-2">
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                    </div>
                  )}
                  {starredBots
                    ?.slice(0, drawerOptions.displayCount.starredBots)
                    .map((bot) => (
                      <DrawerItem
                        key={bot.id}
                        isActive={botId === bot.id && !conversationId}
                        to={`/bot/${bot.id}`}
                        icon={
                          isPinnedBot(bot.sharedStatus) ? (
                            <IconPinnedBot showAlways />
                          ) : (
                            <PiRobot />
                          )
                        }
                        labelComponent={bot.title}
                        onClick={onClickNewBotChat}
                      />
                    ))}

                  {starredBots &&
                    starredBots.length >
                      drawerOptions.displayCount.starredBots && (
                    <Button
                      text
                      rightIcon={<PiArrowRight />}
                      className="w-full"
                      onClick={() => {
                        navigate('/bot/starred');
                        closeSmallDrawer();
                      }}>
                      {t('bot.button.viewAll')}
                    </Button>
                  )}
                </ExpandableDrawerGroup>
              )}

              {drawerOptions.show.recentlyUsedBots && (
                <ExpandableDrawerGroup
                  label={t('app.recentlyUsedBots')}
                  className="border-t border-white/10 bg-aws-squid-ink-light pt-1 dark:bg-aws-squid-ink-dark ">
                  {recentlyUsedUnstarredBots === undefined && (
                    <div className="flex flex-col gap-2 p-2">
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                    </div>
                  )}
                  {recentlyUsedUnstarredBots
                    ?.slice(0, drawerOptions.displayCount.recentlyUsedBots)
                    .map((bot) => (
                      <DrawerItem
                        key={bot.id}
                        isActive={false}
                        to={`/bot/${bot.id}`}
                        icon={
                          isPinnedBot(bot.sharedStatus) ? (
                            <IconPinnedBot showAlways />
                          ) : (
                            <PiRobot />
                          )
                        }
                        labelComponent={bot.title}
                        onClick={onClickNewBotChat}
                      />
                    ))}

                  {recentlyUsedUnstarredBots && (
                    <Button
                      text
                      rightIcon={<PiArrowRight />}
                      className="w-full"
                      onClick={() => {
                        navigate('/bot/recently-used');
                        closeSmallDrawer();
                      }}>
                      {t('bot.button.viewAll')}
                    </Button>
                  )}
                </ExpandableDrawerGroup>
              )}

              {drawerOptions.show.conversationHistory && (
                <ExpandableDrawerGroup
                  label={t('app.conversationHistory')}
                  className={twMerge(
                    'border-t border-white/10 bg-aws-squid-ink-light pt-1 dark:bg-aws-squid-ink-dark',
                    props.isAdmin ? 'mb-20' : 'mb-10'
                  )}>
                  {conversations === undefined && (
                    <div className="flex flex-col gap-2 p-2">
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                      <Skeleton className="h-10 w-full bg-aws-sea-blue-light/50 dark:bg-aws-sea-blue-dark/50" />
                    </div>
                  )}
                  {conversations
                    ?.slice(0, drawerOptions.displayCount.conversationHistory)
                    .map((conversation) => (
                      <Item
                        key={conversation.id}
                        className="grow"
                        label={conversation.title}
                        conversationId={conversation.id}
                        generatedTitle={
                          conversation.id === generatedTitleConversationId
                        }
                        updateTitle={props.updateConversationTitle}
                        onClick={closeSmallDrawer}
                        onDelete={() => props.onDeleteConversation(conversation)}
                      />
                    ))}

                  {conversations && (
                    <Button
                      text
                      rightIcon={<PiArrowRight />}
                      className="w-full"
                      onClick={() => {
                        navigate('/conversations');
                        closeSmallDrawer();
                      }}>
                      {t('bot.button.viewAll')}
                    </Button>
                  )}
                </ExpandableDrawerGroup>
              )}
            </>
          )}

          {isAdminPanel && (
            <>
              <div className="px-2 py-1 italic">{t('app.adminConsoles')}</div>
              <DrawerItem
                className="w-60"
                isActive={location.pathname === '/admin/shared-bot-analytics'}
                icon={<PiChartLine />}
                to="/admin/shared-bot-analytics"
                labelComponent={getPageLabel('/admin/shared-bot-analytics')}
                onClick={closeSmallDrawer}
              />
              <DrawerItem
                className="w-60"
                isActive={location.pathname === '/admin/api-management'}
                icon={<PiPlugs />}
                to="/admin/api-management"
                labelComponent={getPageLabel('/admin/api-management')}
                onClick={closeSmallDrawer}
              />
            </>
          )}

          <div
            className={twMerge(
              opened ? 'w-64' : 'w-0',
              props.isAdmin ? 'h-20' : 'h-10',
              'fixed -bottom-2 z-50 mb-2 flex flex-col items-start border-t border-white/10 bg-aws-squid-ink-light transition-width dark:bg-aws-ui-color-dark lg:w-64'
            )}>
            {props.isAdmin && !isAdminPanel && (
              <DrawerItem
                className="w-60"
                isActive={false}
                icon={<PiPresentationChart />}
                to="/admin/shared-bot-analytics"
                labelComponent={t('app.adminConsoles')}
                onClick={closeSmallDrawer}
              />
            )}
            {isAdminPanel && (
              <DrawerItem
                className="w-60"
                isActive={false}
                icon={<PiChatCenteredDotsDuotone />}
                to="/"
                labelComponent={t('app.backChat')}
                onClick={closeSmallDrawer}
              />
            )}
            <Menu
              className="mx-2 flex h-10 w-60 justify-start"
              onSignOut={props.onSignOut}
              onSelectLanguage={props.onSelectLanguage}
              onClearConversations={props.onClearConversations}
              onClickDrawerOptions={props.onClickDrawerOptions}
              onClickCustomInstructions={props.onClickCustomInstructions}
            />
          </div>
        </nav>
      </div>

      <div
        ref={smallDrawer}
        className={`lg:hidden ${opened ? 'visible' : 'hidden'}`}>
        <ButtonIcon
          className="fixed left-64 top-0 z-50 text-white"
          label={t('button.close')}
          onClick={switchOpen}>
          <PiX />
        </ButtonIcon>
        <div
          className="fixed z-40 h-dvh w-screen bg-dark-gray/90"
          onClick={switchOpen}></div>
      </div>
    </>
  );
};

export default Drawer;
