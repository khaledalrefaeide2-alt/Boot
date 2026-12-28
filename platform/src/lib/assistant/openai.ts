import 'server-only';
import OpenAI from 'openai';
import {
  ASSISTANT_LIMITS,
  AssistantConfigError,
  getAssistantConfig,
  MISSING_KEY_MESSAGE,
  type AssistantConfig,
} from './config';
import {
  chatCompletionParams,
  requestTimeoutMs,
  responsesParams,
  type ReasoningEffort,
} from './model-params';
import type { ChatMessage } from './types';

/*
 * عميل OpenAI — خادميّ بحت.
 *
 * `import 'server-only'` في أعلى الملف ليس تعليقاً: لو استورد مكوّن عميل
 * هذا الملف بالخطأ لفشل البناء بدل أن يُحزَم المفتاح في حزمة المتصفّح.
 * وهو الحاجز الوحيد الذي يعمل وقت التصريف لا وقت المراجعة.
 */

export class AssistantError extends Error {
  /** رمز داخلي للتمييز في السجل — لا يُعرض للمستخدم */
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 502) {
    super(message);
    this.name = 'AssistantError';
    this.code = code;
    this.status = status;
  }
}

let cached: OpenAI | null = null;
let cachedKey: string | null = null;

function client(): OpenAI {
  const config = getAssistantConfig();
  // المفتاح قد يتغيّر بإعادة تشغيل الخدمة؛ الذاكرة تُبطَل عند تغيّره
  if (!cached || cachedKey !== config.openaiApiKey) {
    cached = new OpenAI({
      apiKey: config.openaiApiKey,
      timeout: ASSISTANT_LIMITS.requestTimeoutMs,
      maxRetries: 1,
    });
    cachedKey = config.openaiApiKey;
  }
  return cached;
}

/** مهلة طلبٍ واحد من طلبات المساعد — تطول لنموذج الاستدلال بحسب عمقه */
function assistantTimeout(config: AssistantConfig, effort: ReasoningEffort = config.assistantEffort, model = config.assistantModel) {
  return { timeout: requestTimeoutMs(model, effort, ASSISTANT_LIMITS.requestTimeoutMs) };
}

/**
 * ترجمة أخطاء المزوّد إلى رسائل عربية قابلة للتصرّف.
 *
 * والقاعدة هنا: لا يصل نصّ الخطأ الأصلي إلى المستخدم أبداً. رسائل
 * المزوّد إنجليزية، وقد تحمل تفاصيل حساب أو معرّف طلب أو جزءاً من
 * الإعدادات؛ فتُصنَّف ويُعاد نصّ مكتوب عندنا. والأصل يبقى في السجل
 * الخادمي لمن يشخّص.
 */
export function toAssistantError(error: unknown): AssistantError {
  if (error instanceof AssistantConfigError) {
    return new AssistantError('config', error.message, 503);
  }
  if (error instanceof AssistantError) return error;

  if (error instanceof OpenAI.APIError) {
    const status = error.status ?? 0;

    if (status === 401 || status === 403) {
      return new AssistantError(
        'invalid_key',
        'مفتاح OpenAI غير صالح. تحقق من المفتاح المستخدم.',
        502,
      );
    }
    if (status === 429) {
      // 429 تعني الحصة أو الرصيد معاً؛ يُفرَّق بينهما بنوع الخطأ
      const type = (error.error as { type?: string } | undefined)?.type ?? '';
      if (type.includes('insufficient_quota')) {
        return new AssistantError(
          'quota',
          'رصيد OpenAI غير كافٍ أو تم تجاوز الحد المسموح.',
          502,
        );
      }
      return new AssistantError(
        'rate_limited',
        'تم تجاوز حدّ الطلبات لدى OpenAI. حاول بعد قليل.',
        429,
      );
    }
    if (status === 404) {
      return new AssistantError(
        'model_not_found',
        'النموذج المحدد غير متاح في حسابك، أو أن اسمه غير صحيح. راجع OPENAI_ASSISTANT_MODEL أو OPENAI_CHAT_MODEL في ملف البيئة.',
        502,
      );
    }
    /*
     * معاملٌ رفضه المزوّد يُسمّى — اسمه وحده لا نصّ الخطأ.
     *
     * هذا ما يقع حين يُبدَّل النموذج إلى آخر لا يقبل ما يُرسَل إليه، أو
     * يُضبط عمق تفكيرٍ لا يدعمه. و«تعذّر تنفيذ الطلب» وحدها تترك المدير
     * بلا خيط. واسم المعامل معرّفٌ تقنيّ قصير لا سرّ فيه، ويُقبل بشكله
     * المعروف وحده؛ وما سواه يسقط إلى الرسالة العامة.
     */
    if (status === 400 && typeof error.param === 'string' && /^[a-z0-9_.[\]]{1,60}$/i.test(error.param)) {
      return new AssistantError(
        'bad_param',
        `رفض OpenAI المعامل «${error.param}» لهذا النموذج. راجع النموذج وعمق التفكير في ملف البيئة.`,
        502,
      );
    }
    if (status >= 500) {
      return new AssistantError(
        'upstream',
        'تعذر الاتصال بخدمة OpenAI. حاول مرة أخرى لاحقًا.',
        502,
      );
    }
    return new AssistantError('api', 'تعذّر تنفيذ الطلب لدى OpenAI. حاول مرة أخرى.', 502);
  }

  if (error instanceof OpenAI.APIConnectionTimeoutError) {
    return new AssistantError(
      'timeout',
      'استغرقت المعالجة وقتًا طويلًا. حاول مرة أخرى.',
      504,
    );
  }
  if (error instanceof OpenAI.APIConnectionError) {
    return new AssistantError(
      'connection',
      'تعذر الاتصال بخدمة OpenAI. حاول مرة أخرى لاحقًا.',
      502,
    );
  }

  if (!process.env.OPENAI_API_KEY?.trim()) {
    return new AssistantError('config', MISSING_KEY_MESSAGE, 503);
  }
  return new AssistantError('unknown', 'تعذّر إنتاج الإجابة. حاول مرة أخرى.', 502);
}

/*
 * البحث في الويب.
 *
 * يمرّ بـResponses API لا بـChat Completions: أداة البحث المدمجة لا
 * تعمل إلا هناك. ويُبقى المسار القديم كما هو ولا يُمسّ — فإن تعثّر
 * الجديد أعاد إطفاءُ الإعداد السلوكَ السابق كاملاً بلا نشر.
 *
 * والرسائل تُترجَم لا تُمرَّر كما هي: `system` تصير `instructions`،
 * والباقي `input`. وهو اختلافٌ في الشكل لا في المعنى.
 */
function splitMessages(messages: ChatMessage[], imageUrl?: string) {
  const instructions = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');

  const input = messages
    .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } => m.role !== 'system')
    .map((m, index, all) => {
      if (imageUrl && m.role === 'user' && index === all.length - 1) {
        return {
          role: 'user' as const,
          content: [
            { type: 'input_text' as const, text: m.content },
            { type: 'input_image' as const, image_url: imageUrl, detail: 'auto' as const },
          ],
        };
      }
      return { role: m.role, content: m.content };
    });

  return { instructions, input };
}

/** أداة البحث — الوصول الحيّ مسموح، وحجم السياق متوسّط */
const WEB_SEARCH_TOOL = { type: 'web_search' as const, search_context_size: 'medium' as const };

/**
 * استخراج النصّ من ردّ Responses.
 *
 * `output_text` حقلٌ ميسّر في المكتبة، ولا يُعتمد عليه وحده: الردّ الذي
 * يحمل استدعاء أداة قد يضع النصّ في عناصر المخرجات. فيُقرأ الميسَّر أولاً
 * ثمّ يُمشى على المخرجات — وأيّهما وجد نصّاً كفى.
 */
function responseText(response: unknown): string {
  const record = response as {
    output_text?: unknown;
    output?: { type?: string; content?: { type?: string; text?: unknown }[] }[];
  };

  if (typeof record.output_text === 'string' && record.output_text.trim()) {
    return record.output_text.trim();
  }

  const parts: string[] = [];
  for (const item of record.output ?? []) {
    if (item.type !== 'message') continue;
    for (const piece of item.content ?? []) {
      if (piece.type === 'output_text' && typeof piece.text === 'string') parts.push(piece.text);
    }
  }
  return parts.join('').trim();
}

/** استدعاء مع بحث في الويب — يُعيد النصّ كاملاً */
export async function generateWithWebSearch(
  messages: ChatMessage[],
  options: { imageUrl?: string; webSearch?: boolean } = {},
): Promise<{ content: string; model: string; promptTokens?: number; completionTokens?: number }> {
  const config = getAssistantConfig();
  const { instructions, input } = splitMessages(messages, options.imageUrl);

  try {
    const response = await client().responses.create(
      {
        model: config.assistantModel,
        instructions,
        input,
        ...(options.imageUrl ? { store: false } : {}),
        ...(options.webSearch === false ? {} : { tools: [WEB_SEARCH_TOOL] }),
        ...responsesParams({
          model: config.assistantModel,
          effort: config.assistantEffort,
          temperature: 0.2,
          maxOutputTokens: 1800,
        }),
      },
      assistantTimeout(config),
    );

    const content = responseText(response);
    if (!content) {
      throw new AssistantError('empty', 'لم تُنتج الخدمة إجابة. حاول مرة أخرى.', 502);
    }

    return {
      content,
      model: response.model,
      promptTokens: response.usage?.input_tokens,
      completionTokens: response.usage?.output_tokens,
    };
  } catch (error) {
    throw toAssistantError(error);
  }
}

/**
 * استدعاء مع بحث في الويب، متدفّقاً.
 *
 * ويُرسَل حدثٌ حين يبدأ البحث: المستخدم ينتظر صامتاً ثوانيَ بينما يبحث
 * النموذج، وصمتُ عشر ثوانٍ يُقرأ عطلاً فيُعاد تحميل الصفحة ويضيع الجواب.
 */
export async function* streamWithWebSearch(
  messages: ChatMessage[],
  options: { imageUrl?: string; webSearch?: boolean } = {},
): AsyncGenerator<{ kind: 'delta'; text: string } | { kind: 'searching' }, void, undefined> {
  const config = getAssistantConfig();
  const { instructions, input } = splitMessages(messages, options.imageUrl);

  try {
    const stream = await client().responses.create(
      {
        model: config.assistantModel,
        instructions,
        input,
        ...(options.imageUrl ? { store: false } : {}),
        ...(options.webSearch === false ? {} : { tools: [WEB_SEARCH_TOOL] }),
        ...responsesParams({
          model: config.assistantModel,
          effort: config.assistantEffort,
          temperature: 0.2,
          maxOutputTokens: 1800,
        }),
        stream: true,
      },
      assistantTimeout(config),
    );

    for await (const event of stream) {
      if (event.type === 'response.output_text.delta' && event.delta) {
        yield { kind: 'delta', text: event.delta };
      } else if (event.type === 'response.web_search_call.in_progress') {
        yield { kind: 'searching' };
      }
    }
  } catch (error) {
    throw toAssistantError(error);
  }
}

/**
 * حلقة الوكيل — النموذج يسأل القاعدة بنفسه.
 *
 * كان يتلقّى ملخّصاً جاهزاً عن نافذة ثابتة، فلا يستطيع أن يسأل شيئاً
 * خارجه. وهنا يُعطى أدوات قراءة، فيُنادي ما يحتاج، ويُغذّى بالنتيجة،
 * ويُنادي ثانيةً إن لزم — حتى يكتفي فيكتب الجواب.
 *
 * والحلقة تتدفّق في كل دورة لا في الأخيرة وحدها: النموذج قد يكتب تمهيداً
 * ثم ينادي أداةً ثم يُتمّ، وحجبُ ما كُتب قبل النداء يُظهر الشاشة ساكنةً
 * ثم تقفز.
 *
 * ★ وسقف الدورات ليس تحوّطاً: نموذجٌ يُنادي أداةً تُعيد خطأً فيُعيد
 *   النداء نفسه يدور إلى ما لا نهاية — يحرق الحصة، ويُبقي المستخدم
 *   ينتظر جواباً لن يأتي. والسقف يكسر الدورة ويترك ما جُمع.
 */
const MAX_TOOL_ROUNDS = 5;

export type AgentEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'status'; text: string };

interface AgentOptions {
  webSearch: boolean;
  tools: unknown[];
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

/** وصفٌ عربيّ لما يفعله النموذج الآن — يُعرض للمستخدم أثناء الانتظار */
const TOOL_STATUS: Record<string, string> = {
  list_accounts: 'يقرأ قائمة الحسابات…',
  get_stats: 'يحسب الأرقام من قاعدتك…',
  search_posts: 'يبحث في منشوراتك…',
  collect_links: 'يجمع الروابط…',
  get_post: 'يقرأ منشوراً كاملاً…',
  top_entities: 'يعدّ من ذُكر في منشوراتك…',
  top_stories: 'يجمع المنشورات في أحداث…',
  compare_accounts: 'يقارن الحسابات…',
};

export async function* runAssistantAgent(
  messages: ChatMessage[],
  options: AgentOptions,
): AsyncGenerator<AgentEvent, void, undefined> {
  const config = getAssistantConfig();
  const { instructions, input } = splitMessages(messages);

  const conversation: unknown[] = [...input];
  const tools = options.webSearch ? [WEB_SEARCH_TOOL, ...options.tools] : [...options.tools];

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
      const stream = await client().responses.create(
        {
          model: config.assistantModel,
          instructions,
          input: conversation as never,
          tools: tools as never,
          ...responsesParams({
            model: config.assistantModel,
            effort: config.assistantEffort,
            temperature: 0.2,
            maxOutputTokens: 2400,
          }),
          stream: true,
        },
        assistantTimeout(config),
      );

      let completed: { output?: unknown[] } | null = null;

      for await (const event of stream) {
        if (event.type === 'response.output_text.delta' && event.delta) {
          yield { kind: 'delta', text: event.delta };
        } else if (event.type === 'response.web_search_call.in_progress') {
          yield { kind: 'status', text: 'يبحث في الويب…' };
        } else if (event.type === 'response.completed') {
          completed = event.response as unknown as { output?: unknown[] };
        }
      }

      const output = completed?.output ?? [];
      const calls = output.filter(
        (item): item is { type: 'function_call'; name: string; arguments: string; call_id: string } =>
          (item as { type?: string }).type === 'function_call',
      );

      if (calls.length === 0) return;

      /*
       * مخرجات الدورة تُعاد كما هي قبل نتائج الأدوات.
       *
       * النموذج يربط النتيجة بندائها عبر `call_id`، ونتيجةٌ بلا نداء
       * يسبقها تُرفض من المزوّد. فتُنسخ المخرجات كلها لا الأسماء وحدها.
       */
      conversation.push(...output);

      for (const call of calls) {
        yield { kind: 'status', text: TOOL_STATUS[call.name] ?? 'يستعلم من قاعدتك…' };

        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(call.arguments || '{}') as Record<string, unknown>;
        } catch {
          // معاملاتٌ مشوَّهة تُعاد خطأً ليصحّحها، لا تُسقط المحادثة
          parsed = {};
        }

        const result = await options.runTool(call.name, parsed);
        conversation.push({
          type: 'function_call_output',
          call_id: call.call_id,
          output: JSON.stringify(result).slice(0, 60_000),
        });
      }
    }

    /*
     * بلوغ السقف يُقال للمستخدم لا يُكتَم.
     *
     * جوابٌ ينقطع بلا سبب يُقرأ عطلاً في المنصة، وهو ليس كذلك: النموذج
     * دار خمس مرات ولم يصل. والقول له يجعل السؤال يُعاد أضيق.
     */
    yield {
      kind: 'delta',
      text: '\n\n— توقّفت بعد عدّة محاولات استعلام. جرّب سؤالاً أضيق أو حدّد المدى والحساب.',
    };
  } catch (error) {
    throw toAssistantError(error);
  }
}

interface GenerateOptions {
  /**
   * عمقٌ يُفرض على هذا الطلب بدل عمق المساعد.
   *
   * لمهامّ خدمية قصيرة يُنتظر جوابها في مسارٍ آخر — كتوسيع سطر البحث —
   * حيث التفكير الطويل تأخيرٌ بلا مقابل.
   */
  effort?: ReasoningEffort;
  useAnalysisModel?: boolean;
}

/** استدعاء المحادثة — يُعيد النصّ كاملاً */
export async function generateAssistantResponse(
  messages: ChatMessage[],
  options: GenerateOptions = {},
): Promise<{ content: string; model: string; promptTokens?: number; completionTokens?: number }> {
  const config = getAssistantConfig();
  const effort = options.effort ?? config.assistantEffort;
  const model = options.useAnalysisModel ? config.chatModel : config.assistantModel;
  try {
    const completion = await client().chat.completions.create(
      {
        model,
        messages,
        ...chatCompletionParams({
          model,
          effort,
          temperature: 0.2,
          maxOutputTokens: 1400,
        }),
      },
      assistantTimeout(config, effort, model),
    );

    const content = completion.choices[0]?.message?.content?.trim();
    if (!content) {
      throw new AssistantError('empty', 'لم تُنتج الخدمة إجابة. حاول مرة أخرى.', 502);
    }

    return {
      content,
      model: completion.model,
      promptTokens: completion.usage?.prompt_tokens,
      completionTokens: completion.usage?.completion_tokens,
    };
  } catch (error) {
    throw toAssistantError(error);
  }
}

/** استدعاء المحادثة متدفّقاً — يُعيد مقاطع النصّ تباعاً */
export async function* streamAssistantResponse(
  messages: ChatMessage[],
): AsyncGenerator<string, void, undefined> {
  const config = getAssistantConfig();
  try {
    const stream = await client().chat.completions.create(
      {
        model: config.assistantModel,
        messages,
        ...chatCompletionParams({
          model: config.assistantModel,
          effort: config.assistantEffort,
          temperature: 0.2,
          maxOutputTokens: 1400,
        }),
        stream: true,
      },
      assistantTimeout(config),
    );

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) yield delta;
    }
  } catch (error) {
    throw toAssistantError(error);
  }
}

/*
 * توليد المتّجهات.
 *
 * المتّجه يُعاد مُوحَّد الطول (L2). والسبب أن جيب التمام بين متّجهين
 * مُوحَّدين هو ضربُ النقطة نفسه — بلا جذور ولا قسمة. وبما أن القياس
 * سيجري في SQL على قاعدة بلا pgvector، فكلّ عملية حسابية تُحذف من
 * الاستعلام تُحذف مضروبةً في عدد المرشّحين.
 */
function normalize(vector: number[]): number[] {
  let sum = 0;
  for (const value of vector) sum += value * value;
  const norm = Math.sqrt(sum);
  if (!norm || !Number.isFinite(norm)) return vector;
  return vector.map((value) => value / norm);
}

export async function generateEmbedding(text: string): Promise<number[]> {
  const [first] = await generateEmbeddings([text]);
  if (!first) throw new AssistantError('empty', 'تعذّر تحليل السؤال. حاول مرة أخرى.', 502);
  return first;
}

/** توليد دفعة متّجهات — أرخص وأسرع من استدعاء لكل نصّ */
export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const config = getAssistantConfig();
  try {
    const response = await client().embeddings.create({
      model: config.embedModel,
      input: texts,
    });
    // الترتيب مضمون بالحقل `index` لا بترتيب الوصول
    const sorted = [...response.data].sort((a, b) => a.index - b.index);
    return sorted.map((item) => normalize(item.embedding));
  } catch (error) {
    throw toAssistantError(error);
  }
}

/**
 * اختبار اتصال خفيف — للمدير وحده، ولا يُعيد أي جزء من المفتاح.
 *
 * ★ ويختبر الإعداد كما سيُستعمل لا اتصالاً مجرّداً.
 *
 *   سؤال «هل المفتاح يعمل؟» وحده يُجيب بنعم ثمّ يفشل التصنيف كلّه: نموذجٌ
 *   متاحٌ للحساب قد يرفض عمق التفكير المضبوط، أو يقبل Chat Completions
 *   ويرفض Responses. فيُرسَل طلبان صغيران بالمعاملات نفسها التي يرسلها
 *   مسارا العمل: التصنيف (Chat Completions بعمق التحليل) والمساعد
 *   (Responses بعمق المساعد). وما رُفض منهما يُسمّى معامله.
 */
export async function pingOpenAI(): Promise<{
  chatModel: string;
  assistantModel: string;
  embedModel: string;
  analysisEffort: ReasoningEffort;
  assistantEffort: ReasoningEffort;
}> {
  const config = getAssistantConfig();
  try {
    await client().chat.completions.create(
      {
        model: config.chatModel,
        messages: [{ role: 'user', content: 'رد بكلمة: جاهز' }],
        ...chatCompletionParams({
          model: config.chatModel,
          effort: config.analysisEffort,
          maxOutputTokens: 16,
        }),
      },
      assistantTimeout(config, config.analysisEffort, config.chatModel),
    );
    await client().responses.create(
      {
        model: config.assistantModel,
        input: 'رد بكلمة: جاهز',
        ...responsesParams({
          model: config.assistantModel,
          effort: config.assistantEffort,
          // الحدّ الأدنى الذي تقبله Responses
          maxOutputTokens: 16,
        }),
      },
      assistantTimeout(config),
    );
    await client().embeddings.create({ model: config.embedModel, input: 'اختبار' });
    return {
      chatModel: config.chatModel,
      assistantModel: config.assistantModel,
      embedModel: config.embedModel,
      analysisEffort: config.analysisEffort,
      assistantEffort: config.assistantEffort,
    };
  } catch (error) {
    throw toAssistantError(error);
  }
}
