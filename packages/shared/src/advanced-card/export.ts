import type { AdvancedCardContent, AdvancedOpening, AdvancedTextRule } from '../api/advanced-cards';

type Json = Record<string, unknown>;

/** 春水导出时省略零值（false、0、空串、空数组）；照样省略，两边的文件才能互相认。 */
function omitEmpty(value: Json): Json {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, item]) =>
        item !== null &&
        item !== undefined &&
        item !== '' &&
        item !== false &&
        item !== 0 &&
        !(Array.isArray(item) && !item.length)
    )
  );
}

/** 只有玩家那句就存普通文字；成对的、或文字本身像 JSON 的，存成春水的成对写法。 */
function exportOpening({ user, ai }: AdvancedOpening, index: number): string {
  return ai || user.trimStart().startsWith('{')
    ? JSON.stringify({ id: String(index + 1), user, ai })
    : user;
}

/** 默认写法带着 js 写法才有的字段会被春水整份拒收，所以没用上的就不写。 */
const exportRule = ({ dialect, flags, first_only, layer, ...rule }: AdvancedTextRule): Json => ({
  ...rule,
  ...omitEmpty(dialect === 'js' ? { layer, dialect, flags } : { layer, first_only }),
});

/**
 * 导出成春水的作品文件：能再导回来，也能带去认这种文件的平台。
 * 图片只能给出链接，由调用方把图片编号换成当下可访问的地址。
 */
export function exportAdvancedCard(
  content: AdvancedCardContent,
  options: { imageUrl: (ref: string) => string; now: Date }
): Json {
  const { info, prompt, display } = content;
  const image = (ref: string) => (ref ? options.imageUrl(ref) : '');
  const cover = image(display.cover);
  const card = omitEmpty({
    title: info.title,
    summary: info.summary,
    description: display.guide_html,
    language: info.language,
    contentRating: info.content_rating,
    targetAudience: info.target_audience,
    contentWarnings: info.content_warnings,
    tags: info.tags,
    systemPrompt: prompt.system_prompt,
    jailbreakPrompt: prompt.jailbreak_prompt,
    jailbreakEnabled: prompt.jailbreak_enabled,
    prePrompt: prompt.pre_prompt,
    postPrompt: prompt.post_prompt,
    outputFormat: prompt.output_format,
    cssCompatMode: display.css_compat_mode,
    openings: display.openings.map(exportOpening),
    suggestedQuestions: display.suggested_questions,
    shortcutCommands: display.shortcut_commands,
    embeddedWorldBook: prompt.world_book.map((entry) =>
      omitEmpty({
        ...entry,
        // 单数写法是旧字段，留给只认它的版本
        triggerArea: entry.triggerAreas[0] ?? 1,
        insertionPosition: entry.insertionPositions[0] ?? 1,
      })
    ),
    embeddedWorldBookCategories: prompt.world_book_groups,
    textRules: prompt.text_rules.map(exportRule),
  });
  const assets = omitEmpty({
    customCss: display.custom_css,
    ...(cover ? { cover: { desktop: cover, mobile: cover } } : {}),
    background: omitEmpty({
      desktop: image(display.background_desktop),
      mobile: image(display.background_mobile),
    }),
  });
  return {
    version: 2,
    ns: 'taberna',
    exportedAt: options.now.toISOString(),
    // 这几项春水的文件里没有（模型参数它另存），只有导回我们这里才用得上；参数为 0 也要写出来
    braindance: {
      ...card,
      ...omitEmpty({
        recommendedModel: display.recommended_model,
        displayOrigin: display.origin,
      }),
      modelParams: prompt.model_params,
      assets,
    },
  };
}
