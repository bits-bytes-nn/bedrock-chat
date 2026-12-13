import { useTranslation } from 'react-i18next';
import React, { useCallback } from 'react';
import ButtonIcon from './ButtonIcon';
import { BaseProps } from '../@types/common';
import { PiDownload } from 'react-icons/pi';
import { saveTextFile } from '../utils/SaveFile';

type Props = BaseProps & {
  text: string;
};

const ButtonDownload: React.FC<Props> = (props) => {
  const { t } = useTranslation();
  const getDefaultFileName = () => {
    const now = new Date();
    const date =
      now.getFullYear() +
      ('0' + (now.getMonth() + 1)).slice(-2) +
      ('0' + now.getDate()).slice(-2);

    const time =
      ('0' + now.getHours()).slice(-2) +
      ('0' + now.getMinutes()).slice(-2) +
      ('0' + now.getSeconds()).slice(-2) +
      ('00' + now.getMilliseconds()).slice(-3);

    const timestamp = `${date}_${time}`;

    return `code_${timestamp}.txt`;
  };

  const downloadText = useCallback(
    (text: string) =>
      saveTextFile(text, getDefaultFileName(), 'text/plain').catch((error) =>
        console.error('Failed to download file:', error)
      ),
    []
  );

  return (
    <ButtonIcon
      label={t('button.download')}
      className={props.className}
      onClick={() => {
        downloadText(props.text);
      }}>
      <PiDownload />
    </ButtonIcon>
  );
};

export default ButtonDownload;
