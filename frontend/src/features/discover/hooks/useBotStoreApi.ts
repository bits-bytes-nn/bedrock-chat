import {
  GetPickupBotsRequest,
  GetPickupBotsResponse,
  GetPopularBotsRequest,
  GetPopularBotsResponse,
  SearchBotsRequest,
  SearchBotsResponse,
} from '../types/bot-store';
import useHttp from '../../../hooks/useHttp';
import useSearchEnabled from '../../../hooks/useSearchEnabled';

const useBotStoreApi = () => {
  const http = useHttp();
  // The store needs the search collection; without it nothing is requested.
  const enabled = useSearchEnabled() === true;

  return {
    searchBots: (query: string, limit?: number) => {
      const res: SearchBotsRequest = {
        query,
        limit,
      };
      return http.get<SearchBotsResponse>(
        enabled && query ? ['store/search', res] : null
      );
    },
    getPopularBots: (limit?: number) => {
      const res: GetPopularBotsRequest = {
        limit,
      };
      return http.get<GetPopularBotsResponse>(
        enabled ? ['store/popular', res] : null
      );
    },
    getPickupBots: (limit?: number) => {
      const res: GetPickupBotsRequest = {
        limit,
      };
      return http.get<GetPickupBotsResponse>(
        enabled ? ['store/pickup', res] : null
      );
    },
  };
};

export default useBotStoreApi;
