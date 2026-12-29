/**
 * 春水的变量替换（实测）：区分大小写，不认识的原样留着。
 * {{char}} 取的是作品名；{{user}} 在提示词里是 User、在世界书里是「你」；random / pick 几次都取第一项。
 */
const PROMPT_USER = 'User';
const WORLD_BOOK_USER = '你';
const TIME_ZONE = 'Asia/Shanghai';

export interface AdvancedMacroContext {
  title: string;
  now: Date;
}

export function applyAdvancedMacros(
  text: string,
  { title, now }: AdvancedMacroContext,
  place: 'prompt' | 'world_book' = 'prompt'
): string {
  if (!text.includes('{{') && !text.includes('<')) return text;
  const replaced = text
    .replace(/\{\{\/\/.*?\}\}|\{\{original\}\}|\{\{trim\}\}|\{\{roll:[^}]*\}\}/g, '')
    .replace(/\{\{newline\}\}/g, '\n')
    .replace(/\{\{(?:random|pick):([^}]*)\}\}/g, (_all, options: string) => options.split(',')[0]!)
    .replace(/\{\{user\}\}/g, place === 'world_book' ? WORLD_BOOK_USER : PROMPT_USER)
    .replace(/<user>/g, '你')
    .replace(/\{\{char\}\}|<char>|<bot>/g, () => title);
  return /\{\{(?:date|weekday|time)\}\}/.test(replaced) ? applyClock(replaced, now) : replaced;
}

function applyClock(text: string, now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('zh-CN', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map(({ type, value }) => [type, value])
  );
  return text
    .replace(/\{\{date\}\}/g, `${parts.year}年${parts.month}月${parts.day}日`)
    .replace(/\{\{weekday\}\}/g, parts.weekday ?? '')
    .replace(/\{\{time\}\}/g, `${parts.hour}:${parts.minute}`);
}
