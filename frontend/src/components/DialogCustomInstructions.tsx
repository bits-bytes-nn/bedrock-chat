import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BaseProps } from '../@types/common';
import Button from './Button';
import ModalDialog from './ModalDialog';
import Textarea from './Textarea';
import useUserSettings, {
  MAX_CUSTOM_INSTRUCTIONS_CHARS,
} from '../hooks/useUserSettings';
import useSnackbar from '../hooks/useSnackbar';

type Props = BaseProps & {
  isOpen: boolean;
  onClose: () => void;
};

/** The user's own instructions for every new chat. */
const DialogCustomInstructions: React.FC<Props> = (props) => {
  const { t } = useTranslation();
  const { open: openSnackbar } = useSnackbar();
  const { settings, save, error } = useUserSettings();
  const [text, setText] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (props.isOpen) {
      setText(settings?.customInstructions ?? '');
    }
  }, [props.isOpen, settings?.customInstructions]);

  const tooLong = text.length > MAX_CUSTOM_INSTRUCTIONS_CHARS;

  return (
    <ModalDialog {...props} title={t('customInstructions.title')}>
      <div className="text-sm text-dark-gray dark:text-light-gray">
        {t('customInstructions.description')}
      </div>
      <Textarea
        className="mt-3"
        label={t('customInstructions.label')}
        placeholder={t('customInstructions.placeholder')}
        value={text}
        onChange={setText}
        rows={8}
        disabled={error !== undefined}
      />
      <div
        className={`mt-1 text-right text-xs ${tooLong ? 'text-red' : 'text-dark-gray dark:text-light-gray'}`}>
        {t('customInstructions.count', {
          count: text.length,
          max: MAX_CUSTOM_INSTRUCTIONS_CHARS,
        })}
      </div>
      {error && (
        <div className="mt-2 text-sm text-red dark:text-red-400">
          {t('error.loadFailed')}
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={props.onClose} className="p-2" outlined>
          {t('button.cancel')}
        </Button>
        <Button
          className="p-2"
          disabled={tooLong || isSaving || error !== undefined}
          loading={isSaving}
          onClick={() => {
            setIsSaving(true);
            save({ customInstructions: text.trim() })
              .then(() => {
                openSnackbar(t('customInstructions.saved'));
                props.onClose();
              })
              .catch(() => openSnackbar(t('error.saveFailed')))
              .finally(() => setIsSaving(false));
          }}>
          {t('button.save')}
        </Button>
      </div>
    </ModalDialog>
  );
};

export default DialogCustomInstructions;
