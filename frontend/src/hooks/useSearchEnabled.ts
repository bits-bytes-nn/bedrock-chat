import useGlobalConfig from './useGlobalConfig';

/**
 * Whether bots and conversations can be searched in this deployment: false when
 * the bot store is turned off, and undefined until the configuration arrives.
 */
const useSearchEnabled = (): boolean | undefined => {
  const { data: globalConfig } = useGlobalConfig().getGlobalConfig();
  return globalConfig?.searchEnabled;
};

export default useSearchEnabled;
