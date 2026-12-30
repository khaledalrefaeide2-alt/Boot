import type { CampaignReportType, CampaignTotals, DayRange, KpiProgress } from '@/lib/domain/campaigns';

/**
 * لقطة التقرير: كلّ ما يظهر فيه، محفوظاً معه.
 *
 * ★ لا مؤشّر إلى المنشورات بل نسخةٌ عنها.
 *
 *   إعادة الاستخراج تغيّر التفاعل، والمنشور يُخفى، والحساب يُعاد تسميته.
 *   والتقرير الذي اعتُمد وأُرسل يجب أن يُفتح بعد سنةٍ كما كان يوم اعتماده.
 */
export interface ReportGroup extends CampaignTotals {
  name: string;
  platformName: string;
}

export interface ReportPost {
  url: string;
  text: string;
  account: string;
  platform: string;
  publishedAt: string | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  views: number | null;
  engagement: number;
}

export interface ReportSeriesPoint {
  date: string;
  posts: number;
  engagement: number;
  /** فارغةٌ حين نُشر في اليوم ولم تُعلَن مشاهدات */
  views: number | null;
}

export interface ReportSnapshot {
  version: 1;
  createdAt: string;
  appName: string;
  organization: string;
  campaign: {
    name: string;
    description: string | null;
    objectives: string | null;
    department: string | null;
    teams: string[];
    manager: string | null;
    status: string;
    startDate: string;
    endDate: string;
    /** JPEG بترميز base64 */
    cover: string | null;
  };
  period: DayRange;
  filters: { platforms: string[]; accounts: string[] };
  totals: CampaignTotals;
  previous: { period: DayRange; totals: CampaignTotals } | null;
  /** المؤشرات تُقاس على الحملة كلّها حتى لحظة اللقطة، لا على الفترة */
  kpis: KpiProgress[];
  percent: number | null;
  series: ReportSeriesPoint[];
  byAccount: ReportGroup[];
  byPlatform: ReportGroup[];
  topPosts: (ReportPost & { image: string | null })[];
  /** سجلّ روابط الفترة — لملف Excel */
  posts: ReportPost[];
  tasks: { title: string; status: string; assignee: string | null; dueDate: string | null; done: boolean; overdue: boolean; result: string | null }[];
  materials: { title: string; kind: string | null; status: string; dueDate: string | null; posts: number; url: string | null }[];
  /** ما يجب أن يعرفه قارئ الأرقام عنها */
  dataNotes: string[];
}

export type NarrativeKey = 'summary' | 'notes' | 'recommendations';

export interface NarrativePart {
  text: string;
  /** auto من الأرقام بقواعد ثابتة، ai من النموذج، edited كتبه أو راجعه إنسان */
  source: 'auto' | 'ai' | 'edited';
  /** أصلُه من النموذج ولو عُدّل بعده */
  ai: boolean;
}

export type ReportNarrative = Record<NarrativeKey, NarrativePart>;

export const NARRATIVE_LABELS: Record<NarrativeKey, string> = {
  summary: 'الملخص التنفيذي',
  notes: 'الملاحظات',
  recommendations: 'التوصيات',
};

export function narrativeOrigin(part: NarrativePart): string {
  if (part.ai) return part.source === 'ai' ? 'نصّ مولّد بالذكاء الاصطناعي' : 'أُعدّ بمساعدة الذكاء الاصطناعي ثم حُرّر';
  return part.source === 'auto' ? 'نصّ آلي من أرقام التقرير' : 'كتبه فريق الحملة';
}

export interface ReportHeader {
  id: string;
  type: CampaignReportType;
  title: string;
  revision: number;
  approved: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
}
