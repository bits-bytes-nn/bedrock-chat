import useHttp from './useHttp';

export type UserSettings = {
  /** Applied to the conversations that start after a change. */
  customInstructions: string;
};

export const MAX_CUSTOM_INSTRUCTIONS_CHARS = 3000;

const useUserSettings = () => {
  const http = useHttp();
  const { data, mutate, error, isLoading } =
    http.get<UserSettings>('user/settings');
  return {
    settings: data,
    error,
    isLoading,
    save: async (settings: UserSettings) => {
      const res = await http.put<UserSettings, UserSettings>(
        'user/settings',
        settings
      );
      await mutate(res.data, { revalidate: false });
    },
  };
};

export default useUserSettings;
