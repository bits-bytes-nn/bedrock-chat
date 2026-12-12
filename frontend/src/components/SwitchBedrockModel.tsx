import { BaseProps } from '../@types/common';
import useModel from '../hooks/useModel';
import { useNewChatCount } from '../hooks/useChat';
import { Listbox, Transition } from '@headlessui/react';
import { Fragment } from 'react/jsx-runtime';
import { useMemo, useEffect } from 'react';
import { PiCaretDown, PiCheck } from 'react-icons/pi';
import { ModelItem } from '../@types/global-config';

type Props = BaseProps;

const SwitchBedrockModel: React.FC<Props> = (props) => {
  const { availableModels, modelId, model, setModelId, restoreSavedModel } =
    useModel();

  // A shown conversation sets its own model without saving it; a new chat starts
  // with the saved one again.
  const newChatCount = useNewChatCount();
  useEffect(() => {
    if (newChatCount > 0) {
      restoreSavedModel();
    }
  }, [newChatCount, restoreSavedModel]);

  // Show models grouped by provider, in the order they are defined.
  const groupedModels = useMemo(() => {
    const groups = new Map<string, ModelItem[]>();
    availableModels.forEach((model) => {
      groups.set(model.provider, [
        ...(groups.get(model.provider) ?? []),
        model,
      ]);
    });
    return [...groups.entries()];
  }, [availableModels]);

  return (
    <Listbox value={modelId ?? null} onChange={setModelId}>
      <div className="relative">
        <Listbox.Button
          className={`${
            props.className ?? ''
          } group inline-flex w-auto rounded-sm border-aws-squid-ink-light/50 bg-aws-paper-light p-2 px-3 text-base whitespace-nowrap hover:brightness-75 focus-visible:ring-2 focus-visible:ring-aws-sea-blue-light dark:border-aws-squid-ink-dark/50 dark:bg-aws-paper-dark`}>
          <div className="flex items-center justify-between text-xl font-bold text-dark-gray dark:text-light-gray">
            <span>{model?.label ?? ''}</span>
            <PiCaretDown className="ml-2" />
          </div>
        </Listbox.Button>
        <Transition
          as={Fragment}
          enter="transition ease-out duration-200"
          enterFrom="opacity-0 translate-y-1"
          enterTo="opacity-100 translate-y-0"
          leave="transition ease-in duration-150"
          leaveFrom="opacity-100 translate-y-0"
          leaveTo="opacity-0 translate-y-1">
          <Listbox.Options className="absolute top-14 left-0 z-10 mt-0.5 max-h-96 w-[min(24rem,calc(100vw-2rem))] overflow-y-auto rounded-sm border border-aws-font-color-light/50 bg-white text-sm shadow-lg focus:outline-hidden dark:border-aws-font-color-dark/50 dark:bg-aws-ui-color-dark">
            {groupedModels.map(([provider, models]) => (
              <div key={provider} role="group" aria-label={provider}>
                <div className="sticky top-0 bg-white px-3 pt-2 pb-1 text-xs font-semibold tracking-wide text-dark-gray uppercase dark:bg-aws-ui-color-dark dark:text-aws-font-color-dark">
                  {provider}
                </div>
                {models.map((model) => (
                  <Listbox.Option
                    key={model.modelId}
                    value={model.modelId}
                    className={({ active }) =>
                      `m-1 flex cursor-pointer rounded-sm p-1 px-2 ${
                        active ? 'bg-light-gray dark:bg-aws-paper-dark' : ''
                      }`
                    }>
                    {({ selected }) => (
                      <>
                        <div className="mr-3 flex flex-col items-center justify-center">
                          <PiCheck
                            className={selected ? '' : 'text-transparent'}
                          />
                        </div>
                        <div>
                          <div className="block text-left font-semibold">
                            <span>{model.label}</span>
                          </div>
                          {model.description && (
                            <div className="block text-left text-xs whitespace-normal text-dark-gray dark:text-aws-font-color-dark">
                              <span>{model.description}</span>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </Listbox.Option>
                ))}
              </div>
            ))}
          </Listbox.Options>
        </Transition>
      </div>
    </Listbox>
  );
};

export default SwitchBedrockModel;
