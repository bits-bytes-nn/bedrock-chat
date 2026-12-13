import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PiCaretDown, PiCaretUp, PiBrain } from 'react-icons/pi';
import { twMerge } from 'tailwind-merge';

type ReasoningCardProps = {
  className?: string;
  content: string;
  /** The model is still reasoning, before any answer text. */
  isReasoning?: boolean;
};

const ReasoningCard: React.FC<ReasoningCardProps> = ({
  className,
  content,
  isReasoning = false,
}) => {
  const { t } = useTranslation();
  // Open while the model reasons, closed once the answer begins and in history,
  // so that the answer is what the page shows; the user's choice wins.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const isExpanded = toggled ?? isReasoning;

  return (
    <div className={twMerge('relative', className)}>
      <button
        type="button"
        aria-expanded={isExpanded}
        className="flex w-full cursor-pointer items-center justify-between p-2 text-left hover:bg-light-gray dark:text-aws-font-color-dark dark:hover:bg-aws-font-color-dark/10"
        onClick={() => setToggled(!isExpanded)}>
        <div className="flex items-center text-base">
          <PiBrain
            className={twMerge('mr-2 text-aws-aqua', isReasoning && 'motion-safe:animate-pulse')}
          />
          {t('reasoning.card.label')}
          <span className="ml-2 text-xs text-dark-gray dark:text-light-gray">
            {t('reasoning.card.length', { count: content.length })}
          </span>
        </div>
        <div>
          {isExpanded ? (
            <PiCaretUp className="text-lg" />
          ) : (
            <PiCaretDown className="text-lg" />
          )}
        </div>
      </button>

      <div
        className={twMerge(
          'origin-top overflow-hidden transition-transform duration-200 ease-in-out',
          isExpanded ? 'max-h-full scale-y-100 px-1 pb-1' : 'max-h-0 scale-y-0'
        )}>
        <div className="mt-0 whitespace-pre-wrap wrap-break-word rounded-md p-3 text-sm leading-relaxed text-aws-squid-ink-light/90 dark:text-aws-font-color-dark/90">
          {content}
        </div>
      </div>
    </div>
  );
};

export default ReasoningCard;
