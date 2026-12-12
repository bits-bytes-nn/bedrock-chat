import React, {
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import ButtonSend from './ButtonSend';
import Textarea from './Textarea';
import { AttachmentType } from '../hooks/useChat';
import Button from './Button';
import {
  PiArrowsCounterClockwise,
  PiX,
  PiArrowFatLineRight,
  PiStopFill,
} from 'react-icons/pi';
import { LuFilePlus2 } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import ButtonIcon from './ButtonIcon';
import useModel from '../hooks/useModel';
import { produce } from 'immer';
import { twMerge } from 'tailwind-merge';
import { create } from 'zustand';
import ButtonFileChoose from './ButtonFileChoose';
import ButtonReasoning from './ButtonReasoning';
import { BaseProps } from '../@types/common';
import ModalDialog from './ModalDialog';
import UploadedAttachedFile from './UploadedAttachedFile';
import useSnackbar from '../hooks/useSnackbar';
import {
  SUPPORTED_FILE_EXTENSIONS,
  MAX_ATTACHED_FILES,
  MB,
  convertedFileName,
  isConvertibleFile,
  isDocumentFile,
  maxConvertibleFileSizeMb,
} from '../constants/supportedAttachedFiles';
import { isSubmitEnter } from '../utils/KeyboardUtils';
import {
  ConversionCanceledError,
  bytesToBase64,
  textToBase64,
} from '../utils/ConversionUtils';
import useAttachmentApi from '../hooks/useAttachmentApi';
import { useNewChatCount } from '../hooks/useChat';
import { useLocation } from 'react-router-dom';
import {
  RESIZED_JPEG_QUALITY,
  getPastedImages,
  getResizedImageMediaTypes,
  getSmallestDataUrl,
} from '../utils/ImageUtils';

type Props = BaseProps & {
  disabledSend?: boolean;
  disabledRegenerate?: boolean;
  disabledContinue?: boolean;
  disabled?: boolean;
  placeholder?: string;
  dndMode?: boolean;
  canRegenerate: boolean;
  canContinue: boolean;
  isLoading: boolean;
  isNewChat?: boolean;
  onSend: (
    content: string,
    enableReasoning: boolean,
    base64EncodedImages?: string[],
    attachments?: AttachmentType[]
  ) => void;
  onRegenerate: (enableReasoning: boolean) => void;
  continueGenerate: () => void;
  /** Ends the answer being written; shown instead of Send while it is set. */
  onStop?: () => void;
  supportReasoning: boolean;
  reasoningEnabled: boolean;
  onChangeReasoning: (enabled: boolean) => void;
};
// Image size
// Ref: https://docs.anthropic.com/en/docs/build-with-claude/vision#evaluate-image-size
const MAX_IMAGE_WIDTH = 1568;
const MAX_IMAGE_HEIGHT = 1568;
// The backend rejects a conversation larger than MAX_CONVERSATION_BYTES (5 MiB,
// backend/app/usecases/chat.py), which stores the files in base64. The files of one
// message stay well under it, and backend/tests/test_error_codes.py checks the margin.
// Need to refactor if want to increase the limit by using s3 presigned URL.
const MAX_FILE_SIZE_TO_SEND_MB = 3;
// The files are counted in base64, which is 4/3 of their size.
const MAX_FILE_SIZE_TO_SEND_BYTES = (MAX_FILE_SIZE_TO_SEND_MB * MB * 4) / 3;

const useInputChatContentState = create<{
  base64EncodedImages: string[];
  pushBase64EncodedImage: (encodedImage: string) => void;
  removeBase64EncodedImage: (index: number) => void;
  clearBase64EncodedImages: () => void;
  attachedFiles: {
    name: string;
    type: string;
    size: number;
    content: string;
  }[];
  pushTextFile: (file: {
    name: string;
    type: string;
    size: number;
    content: string;
  }) => void;
  removeTextFile: (index: number) => void;
  clearAttachedFiles: () => void;
  previewImageUrl: string | null;
  setPreviewImageUrl: (url: string | null) => void;
  isOpenPreviewImage: boolean;
  setIsOpenPreviewImage: (isOpen: boolean) => void;
  // Derived from the attachments, so that removing or sending them frees the space.
  getTotalFileSizeToSend: () => number;
}>((set, get) => ({
  base64EncodedImages: [],
  pushBase64EncodedImage: (encodedImage) => {
    set({
      base64EncodedImages: produce(get().base64EncodedImages, (draft) => {
        draft.push(encodedImage);
      }),
    });
  },
  removeBase64EncodedImage: (index) => {
    set({
      base64EncodedImages: produce(get().base64EncodedImages, (draft) => {
        draft.splice(index, 1);
      }),
    });
  },
  clearBase64EncodedImages: () => {
    set({
      base64EncodedImages: [],
    });
  },
  previewImageUrl: null,
  setPreviewImageUrl: (url) => {
    set({ previewImageUrl: url });
  },
  isOpenPreviewImage: false,
  setIsOpenPreviewImage: (isOpen) => {
    set({ isOpenPreviewImage: isOpen });
  },
  attachedFiles: [],
  pushTextFile: (file) => {
    set({
      attachedFiles: produce(get().attachedFiles, (draft) => {
        draft.push(file);
      }),
    });
  },
  removeTextFile: (index) => {
    set({
      attachedFiles: produce(get().attachedFiles, (draft) => {
        draft.splice(index, 1);
      }),
    });
  },
  clearAttachedFiles: () => {
    set({
      attachedFiles: [],
    });
  },
  getTotalFileSizeToSend: () =>
    get().base64EncodedImages.reduce((total, image) => total + image.length, 0) +
    get().attachedFiles.reduce((total, file) => total + file.content.length, 0),
}));

const CONVERSATION_PATH = /^\/[0-9A-Z]{26}$/;

const InputChatContent = forwardRef<HTMLElement, Props>(
  (props, focusInputRef) => {
    const { t } = useTranslation();
    const {
      disabledImageUpload,
      disabledDocumentUpload,
      model,
      acceptMediaType,
      forceReasoningEnabled,
    } = useModel();

    const extendedAcceptMediaType = useMemo(() => {
      return [
        ...acceptMediaType,
        // The picker does not offer what the model cannot read.
        ...SUPPORTED_FILE_EXTENSIONS.filter(
          (extension) => !(disabledDocumentUpload && isDocumentFile(extension))
        ),
      ];
    }, [acceptMediaType, disabledDocumentUpload]);

    const [content, setContent] = useState('');
    const { reasoningEnabled, onChangeReasoning } = props;

    const {
      base64EncodedImages,
      pushBase64EncodedImage,
      removeBase64EncodedImage,
      clearBase64EncodedImages,
      previewImageUrl,
      setPreviewImageUrl,
      isOpenPreviewImage,
      setIsOpenPreviewImage,
      attachedFiles,
      pushTextFile,
      removeTextFile,
      clearAttachedFiles,
      getTotalFileSizeToSend,
    } = useInputChatContentState();

    useEffect(() => {
      clearBase64EncodedImages();
      clearAttachedFiles();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const { open } = useSnackbar();

    // Shows an error when an attachment would exceed the request size limit.
    const fitsSendLimit = useCallback(
      (size: number) => {
        if (getTotalFileSizeToSend() + size <= MAX_FILE_SIZE_TO_SEND_BYTES) {
          return true;
        }
        const maxSize = `${MAX_FILE_SIZE_TO_SEND_MB} MB`;
        open(
          size > MAX_FILE_SIZE_TO_SEND_BYTES
            ? t('error.attachment.fileSizeExceeded', { maxSize })
            : t('error.totalFileSizeToSendExceeded', { maxSize })
        );
        return false;
      },
      [getTotalFileSizeToSend, open, t]
    );

    const { convertToText } = useAttachmentApi();
    // Attachments that are being converted to text.
    const [convertingFiles, setConvertingFiles] = useState<
      { id: number; name: string; controller: AbortController }[]
    >([]);
    const nextConversionId = useRef(0);
    const cancelConversion = useCallback((id: number) => {
      setConvertingFiles((files) => {
        files.find((f) => f.id === id)?.controller.abort();
        return files.filter((f) => f.id !== id);
      });
    }, []);

    // Attachments and conversions belong to the conversation they were added in.
    // Leaving it means navigating or starting a new chat; a new chat getting its
    // address is not leaving.
    const location = useLocation();
    const page = useRef(location.pathname);
    const openedNewChat = (location.state as { openedNewChat?: string } | null)
      ?.openedNewChat;
    const isNewChatGettingItsAddress =
      openedNewChat !== undefined &&
      location.pathname === `/${openedNewChat}` &&
      // Coming back to the entry later is leaving the shown conversation.
      !CONVERSATION_PATH.test(page.current);
    if (!isNewChatGettingItsAddress) {
      page.current = location.pathname;
    }
    const pathname = page.current;
    const newChatCount = useNewChatCount();
    useEffect(() => {
      return () => {
        setConvertingFiles((files) => {
          files.forEach((f) => f.controller.abort());
          return [];
        });
        clearBase64EncodedImages();
        clearAttachedFiles();
      };
    }, [pathname, newChatCount, clearBase64EncodedImages, clearAttachedFiles]);

    const disabledSend = useMemo(() => {
      return (
        content.trim() === '' ||
        props.disabledSend ||
        convertingFiles.length > 0 ||
        // A new chat needs a model, which arrives with the configuration;
        // a conversation goes on with its own.
        (props.isNewChat && !model)
      );
    }, [
      content,
      props.disabledSend,
      convertingFiles.length,
      props.isNewChat,
      model,
    ]);

    const inputRef = useRef<HTMLDivElement>(null);

    const sendContent = useCallback(() => {
      // Keep the images so that the user can switch back to a model that
      // supports them.
      if (disabledImageUpload && base64EncodedImages.length > 0) {
        open(t('error.notSupportedImage'));
        return;
      }
      const attachments = attachedFiles.map((file) => ({
        fileName: file.name,
        fileType: file.type,
        extractedContent: file.content,
      }));

      props.onSend(
        content,
        props.reasoningEnabled,
        base64EncodedImages.length > 0 ? base64EncodedImages : undefined,
        attachments.length > 0 ? attachments : undefined
      );
      setContent('');
      clearBase64EncodedImages();
      clearAttachedFiles();
    }, [
      base64EncodedImages,
      attachedFiles,
      clearBase64EncodedImages,
      clearAttachedFiles,
      content,
      disabledImageUpload,
      open,
      props,
      t,
    ]);

    const encodeAndPushImage = useCallback(
      (imageFile: File) => {
        const reader = new FileReader();
        reader.readAsArrayBuffer(imageFile);
        reader.onload = () => {
          if (!reader.result) {
            return;
          }

          const img = new Image();
          const objectUrl = URL.createObjectURL(new Blob([reader.result]));
          img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            open(
              t('error.attachment.imageLoadFailed', {
                fileName: imageFile.name,
              })
            );
          };
          img.onload = () => {
            URL.revokeObjectURL(objectUrl);
            const width = img.naturalWidth;
            const height = img.naturalHeight;

            // determine image size
            const aspectRatio = width / height;
            let newWidth;
            let newHeight;
            if (aspectRatio > 1) {
              newWidth = width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH : width;
              newHeight =
                width > MAX_IMAGE_WIDTH
                  ? MAX_IMAGE_WIDTH / aspectRatio
                  : height;
            } else {
              newHeight = height > MAX_IMAGE_HEIGHT ? MAX_IMAGE_HEIGHT : height;
              newWidth =
                height > MAX_IMAGE_HEIGHT
                  ? MAX_IMAGE_HEIGHT * aspectRatio
                  : width;
            }

            // resize image using canvas
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            canvas.width = newWidth;
            canvas.height = newHeight;
            if (ctx) {
              // Transparent areas would turn black for JPEG and for models
              // that ignore the alpha channel, hiding black text.
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, newWidth, newHeight);
            }
            ctx?.drawImage(img, 0, 0, newWidth, newHeight);

            const resizedImageData = getSmallestDataUrl(
              getResizedImageMediaTypes(imageFile.type, imageFile.name).map(
                (mediaType) => canvas.toDataURL(mediaType, RESIZED_JPEG_QUALITY)
              )
            );

            if (!fitsSendLimit(resizedImageData.length)) {
              return;
            }

            pushBase64EncodedImage(resizedImageData);
          };
          img.src = objectUrl;
        };
      },
      [pushBase64EncodedImage, fitsSendLimit, open, t]
    );

    const handleAttachedFileRead = useCallback(
      (file: File) => {
        // Reject before reading a file whose base64 encoding cannot fit.
        if (!fitsSendLimit(Math.ceil(file.size / 3) * 4)) {
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) {
            const base64String = bytesToBase64(new Uint8Array(reader.result));

            if (!fitsSendLimit(base64String.length)) {
              return;
            }
            pushTextFile({
              name: file.name,
              type: file.type,
              size: file.size,
              content: base64String,
            });
          }
        };
        reader.readAsArrayBuffer(file);
      },
      [pushTextFile, fitsSendLimit]
    );

    // Presentations and recordings are converted to text by the backend and
    // attached as text files.
    const handleConvertibleFile = useCallback(
      (file: File) => {
        const maxSizeMb = maxConvertibleFileSizeMb(file.name);
        if (file.size > maxSizeMb * MB) {
          open(
            t('error.attachment.fileSizeExceeded', { maxSize: `${maxSizeMb} MB` })
          );
          return;
        }
        const id = nextConversionId.current++;
        const controller = new AbortController();
        setConvertingFiles((files) => [
          ...files,
          { id, name: file.name, controller },
        ]);
        convertToText(file, controller.signal)
          .then((text) => {
            if (controller.signal.aborted) {
              return;
            }
            const content = textToBase64(text);
            if (!fitsSendLimit(content.length)) {
              return;
            }
            pushTextFile({
              name: convertedFileName(file.name),
              type: 'text/plain',
              size: content.length,
              content,
            });
          })
          .catch((e) => {
            if (controller.signal.aborted || e instanceof ConversionCanceledError) {
              return;
            }
            console.error(e);
            open(
              t('error.attachment.conversionFailed', { fileName: file.name })
            );
          })
          .finally(() => {
            setConvertingFiles((files) => files.filter((f) => f.id !== id));
          });
      },
      [convertToText, fitsSendLimit, open, pushTextFile, t]
    );

    useEffect(() => {
      const currentElem = inputRef?.current;
      const keydownListener = (e: DocumentEventMap['keydown']) => {
        // Only the textarea sends; Enter on the buttons in this container clicks them.
        if (e.target instanceof HTMLTextAreaElement && isSubmitEnter(e)) {
          e.preventDefault();

          if (!disabledSend) {
            sendContent();
          }
        }
      };
      currentElem?.addEventListener('keydown', keydownListener);

      const pasteListener = (e: DocumentEventMap['paste']) => {
        if (!e.clipboardData) {
          return;
        }
        const images = getPastedImages(
          e.clipboardData,
          model?.supportMediaType ?? []
        );
        if (images.length > 0) {
          e.preventDefault();
          images.forEach(encodeAndPushImage);
        } else if (
          !e.clipboardData.getData('text/plain').trim() &&
          Array.from(e.clipboardData.items).some((item) =>
            item.type.startsWith('image/')
          )
        ) {
          open(t('error.notSupportedImage'));
        }
      };
      currentElem?.addEventListener('paste', pasteListener);

      return () => {
        currentElem?.removeEventListener('keydown', keydownListener);
        currentElem?.removeEventListener('paste', pasteListener);
      };
    });

    const onChangeFile = useCallback(
      (fileList: FileList) => {
        // Check if the total number of attached files exceeds the limit
        const currentAttachedFiles =
          useInputChatContentState.getState().attachedFiles;
        const currentAttachedFilesCount = currentAttachedFiles.filter((file) =>
          SUPPORTED_FILE_EXTENSIONS.some((extension) =>
            file.name.toLowerCase().endsWith(extension.toLowerCase())
          )
        ).length;

        let newAttachedFilesCount = convertingFiles.length;
        for (let i = 0; i < fileList.length; i++) {
          const file = fileList.item(i);
          if (file) {
            if (
              SUPPORTED_FILE_EXTENSIONS.some((extension) =>
                file.name.toLowerCase().endsWith(extension.toLowerCase())
              )
            ) {
              newAttachedFilesCount++;
            }
          }
        }

        if (
          currentAttachedFilesCount + newAttachedFilesCount >
          MAX_ATTACHED_FILES
        ) {
          open(
            t('error.attachment.fileCountExceeded', {
              maxCount: MAX_ATTACHED_FILES,
            })
          );
          return;
        }

        for (let i = 0; i < fileList.length; i++) {
          const file = fileList.item(i);
          if (file) {
            if (isConvertibleFile(file.name)) {
              handleConvertibleFile(file);
            } else if (disabledDocumentUpload && isDocumentFile(file.name)) {
              open(t('error.notSupportedDocument'));
            } else if (
              SUPPORTED_FILE_EXTENSIONS.some((extension) =>
                file.name.toLowerCase().endsWith(extension.toLowerCase())
              )
            ) {
              handleAttachedFileRead(file);
            } else if (
              acceptMediaType.some((extension) =>
                file.name.toLowerCase().endsWith(extension)
              )
            ) {
              encodeAndPushImage(file);
            } else {
              open(t('error.unsupportedFileFormat'));
            }
          }
        }
      },
      [
        encodeAndPushImage,
        handleAttachedFileRead,
        handleConvertibleFile,
        convertingFiles.length,
        open,
        t,
        acceptMediaType,
        disabledDocumentUpload,
      ]
    );

    const onDragOver: React.DragEventHandler<HTMLDivElement> = useCallback(
      (e) => {
        e.preventDefault();
      },
      []
    );

    const onDrop: React.DragEventHandler<HTMLDivElement> = useCallback(
      (e) => {
        e.preventDefault();
        onChangeFile(e.dataTransfer.files);
      },
      [onChangeFile]
    );

    return (
      <>
        {props.dndMode && (
          <div
            className="fixed left-0 top-0 size-full bg-black/40"
            onDrop={onDrop}></div>
        )}
        <div
          ref={inputRef}
          onDragOver={onDragOver}
          onDrop={onDrop}
          className={twMerge(
            props.className,
            'relative mb-7 flex w-11/12 flex-col gap-1 rounded-xl border border-black/10 bg-white shadow-[0_0_30px_7px] shadow-light-gray focus-within:ring-2 focus-within:ring-aws-sea-blue-light/50 dark:bg-aws-ui-color-dark dark:shadow-black/35 dark:focus-within:ring-aws-font-color-dark/40 md:w-10/12 lg:w-4/6 xl:w-3/6'
          )}>
          <div className="flex w-full">
            <Textarea
              className="m-1 bg-transparent pr-12 scrollbar-thin"
              placeholder={props.placeholder ?? t('app.inputMessage')}
              disabled={props.disabled}
              noBorder
              rows={props.isNewChat ? 3 : 1}
              value={content}
              onChange={setContent}
              ref={focusInputRef}
            />
          </div>
          <div className="bottom-0 right-0 flex w-full items-center justify-between px-2">
            <div className="flex">
              <ButtonFileChoose
                disabled={props.isLoading}
                icon
                accept={extendedAcceptMediaType.join(',')}
                onChange={onChangeFile}>
                <LuFilePlus2 />
              </ButtonFileChoose>
              {props.supportReasoning && (
                <ButtonReasoning
                  disabled={props.isLoading}
                  showReasoning={reasoningEnabled}
                  forceReasoningEnabled={forceReasoningEnabled}
                  onToggleReasoning={() => onChangeReasoning(!reasoningEnabled)}
                />
              )}
            </div>
            {props.isLoading && props.onStop ? (
              <ButtonIcon
                className="m-2 align-bottom"
                label={t('button.stop')}
                onClick={props.onStop}>
                <PiStopFill />
              </ButtonIcon>
            ) : (
              <ButtonSend
                className="m-2 align-bottom"
                disabled={disabledSend || props.disabled}
                loading={props.isLoading}
                onClick={sendContent}
              />
            )}
          </div>
          {base64EncodedImages.length > 0 && (
            <div className="relative m-2 mr-24 flex flex-wrap gap-3">
              {base64EncodedImages.map((imageFile, idx) => (
                <div key={idx} className="relative">
                  <img
                    src={imageFile}
                    alt={t('button.previewImage')}
                    role="button"
                    tabIndex={0}
                    className="h-16 rounded-sm border border-aws-squid-ink-light bg-white dark:border-aws-squid-ink-dark"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPreviewImageUrl(imageFile);
                        setIsOpenPreviewImage(true);
                      }
                    }}
                    onClick={() => {
                      setPreviewImageUrl(imageFile);
                      setIsOpenPreviewImage(true);
                    }}
                  />
                  <ButtonIcon
                    className="absolute left-0 top-0 -m-2 border border-aws-sea-blue-light bg-white p-1 text-xs text-aws-sea-blue-light dark:border-aws-sea-blue-dark dark:text-aws-link-dark"
                    label={t('button.remove')}
                    onClick={() => {
                      removeBase64EncodedImage(idx);
                    }}>
                    <PiX />
                  </ButtonIcon>
                </div>
              ))}
              <ModalDialog
                isOpen={isOpenPreviewImage}
                onClose={() => setIsOpenPreviewImage(false)}
                // Set image null after transition end
                onAfterLeave={() => setPreviewImageUrl(null)}
                widthFromContent={true}>
                {previewImageUrl && (
                  <img
                    src={previewImageUrl}
                    alt={t('button.previewImage')}
                    className="mx-auto max-h-[80vh] max-w-full rounded-md bg-white"
                  />
                )}
              </ModalDialog>
            </div>
          )}
          {(attachedFiles.length > 0 || convertingFiles.length > 0) && (
            <div className="relative m-2 mr-24 flex flex-wrap gap-3">
              {convertingFiles.map((file) => (
                <div
                  key={file.id}
                  className="relative flex flex-col items-center"
                  role="status"
                  aria-busy="true">
                  <UploadedAttachedFile fileName={file.name} />
                  <div className="text-xs text-aws-font-color-light/70 dark:text-gray">
                    {t('bot.label.fileUploadStatus.converting')}
                  </div>
                  <ButtonIcon
                    className="absolute left-2 top-1 -m-2 border border-aws-sea-blue-light bg-white p-1 text-xs text-aws-sea-blue-light dark:border-aws-sea-blue-dark dark:text-aws-link-dark"
                    label={t('button.remove')}
                    onClick={() => cancelConversion(file.id)}>
                    <PiX />
                  </ButtonIcon>
                </div>
              ))}
              {attachedFiles.map((file, idx) => (
                <div key={idx} className="relative flex flex-col items-center">
                  <UploadedAttachedFile fileName={file.name} />
                  <ButtonIcon
                    className="absolute left-2 top-1 -m-2 border border-aws-sea-blue-light bg-white p-1 text-xs text-aws-sea-blue-light dark:border-aws-sea-blue-dark dark:text-aws-link-dark"
                    label={t('button.remove')}
                    onClick={() => {
                      removeTextFile(idx);
                    }}>
                    <PiX />
                  </ButtonIcon>
                </div>
              ))}
            </div>
          )}
          {props.canRegenerate && (
            <div className="absolute -top-14 right-0 flex space-x-2">
              {props.canContinue &&
                !props.disabledContinue &&
                !props.disabled && (
                  <Button
                    className="bg-aws-paper-light p-2 text-sm dark:bg-aws-paper-dark"
                    outlined
                    onClick={props.continueGenerate}>
                    <PiArrowFatLineRight className="mr-2" />
                    {t('button.continue')}
                  </Button>
                )}
              <Button
                className="bg-aws-paper-light p-2 text-sm dark:bg-aws-paper-dark"
                outlined
                disabled={props.disabledRegenerate || props.disabled}
                onClick={() => {
                  props.onRegenerate(reasoningEnabled);
                }}>
                <PiArrowsCounterClockwise className="mr-2" />
                {t('button.regenerate')}
              </Button>
            </div>
          )}
        </div>
      </>
    );
  }
);

export default InputChatContent;
