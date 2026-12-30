'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { PostListItemView } from '@/components/posts/post-card';
import { api, buildQuery } from '@/lib/api-client';
import type { CampaignTotals } from '@/lib/domain/campaigns';
import type { CampaignBreakdown } from '@/lib/campaigns/stats';

export interface StatsParams { from?: string; to?: string; compareFrom?: string; compareTo?: string; platformId?: string; accountId?: string }
export type CampaignStats = CampaignBreakdown & {
  topPosts: PostListItemView[];
  comparison: CampaignTotals | null;
  partial: boolean;
  history: { date: string; posts: number; engagement: number; views: number }[];
};

export const useCampaignStats = (campaignId: string, params: StatsParams = {}) =>
  useQuery({
    queryKey: ['campaigns', 'stats', campaignId, params],
    queryFn: () => api.get<CampaignStats>(buildQuery(`/api/campaigns/${campaignId}/stats`, { ...params })),
    placeholderData: keepPreviousData,
  });
