import type { AdvancedTextRule } from '../api/advanced-cards';
import type { AdvancedRuleStep } from './regex-runner';

/**
 * 文本规则有两种正则写法（春水实测）：
 *   默认写法是 RE2：没有修饰符，用开头的 (?i) (?s) (?m)；^ $ 不跨行；\s 不含全角空格；默认全部替换。
 *   dialect 为 js 时就是浏览器的正则，修饰符写在 flags 里，没有 g 只换第一处。
 * 我们两边都用 JS 执行，所以默认写法要先翻译；翻译结果按码点匹配（u），和 RE2 一致。
 */
const SPACE = '\\t\\n\\f\\r ';
const SYNTAX = /[\^$\\.*+?()[\]{}|/]/;
const CATEGORY = /^(?:[CLMNPSZ][a-z]?|Any)$/;

interface Translated {
  pattern: string;
  flags: string;
  groups: number;
  names: Set<string>;
}

/** 反斜杠开头的一段；返回翻译后的写法和用掉的长度。 */
function translateEscape(source: string, at: number, inClass: boolean): [string, number] {
  const next = source[at + 1] ?? '';
  const property = /^\\([pP])(?:\{(\^?)(\w+)\}|(\w))/.exec(source.slice(at));
  if (property) {
    const [whole, letter, negated, long, short] = property;
    const name = long ?? short!;
    const kind = negated ? (letter === 'p' ? 'P' : 'p') : letter;
    return [`\\${kind}{${CATEGORY.test(name) ? name : `Script=${name}`}}`, whole.length];
  }
  const code = /^\\x\{([0-9A-Fa-f]{1,6})\}/.exec(source.slice(at));
  if (code) return [`\\u{${code[1]}}`, code[0].length];
  if (next === 's') return [inClass ? SPACE : `[${SPACE}]`, 2];
  if (next === 'S' && !inClass) return [`[^${SPACE}]`, 2];
  if (next === 'A') return ['(?<![\\s\\S])', 2];
  if (next === 'z') return ['(?![\\s\\S])', 2];
  if (/[\w\u0080-\uffff]/.test(next) && next !== '_') return [`\\${next}`, 2];
  // u 模式下只有语法字符能加反斜杠，其余标点去掉反斜杠意思不变
  return [SYNTAX.test(next) || (inClass && next === '-') ? `\\${next}` : next, 2];
}

/** RE2 写法翻成 JS 写法。世界书的触发词也是 RE2。 */
export function translateRulePattern(source: string): Translated {
  const lead = /^\(\?([a-zA-Z]*)(?:-[a-zA-Z]+)?\)/.exec(source);
  const flags = [...(lead?.[1] ?? '')].filter((flag) => 'ims'.includes(flag)).join('');
  const body = lead ? source.slice(lead[0].length) : source;
  const names = new Set<string>();
  let groups = 0;
  let pattern = '';
  let inClass = false;
  for (let at = 0; at < body.length; ) {
    const char = body[at]!;
    if (char === '\\') {
      const [text, length] = translateEscape(body, at, inClass);
      pattern += text;
      at += length;
    } else if (inClass) {
      if (char === ']') inClass = false;
      pattern += char;
      at += 1;
    } else if (char === '[') {
      // 紧跟在开头的 ] 是普通字符
      const open = /^\[\^?(\]?)/.exec(body.slice(at))!;
      pattern += open[1] ? `${open[0].slice(0, -1)}\\]` : open[0];
      inClass = true;
      at += open[0].length;
    } else if (char === '(') {
      const named = /^\(\?P?<(\w+)>/.exec(body.slice(at));
      if (named) names.add(named[1]!);
      if (named || body[at + 1] !== '?') groups += 1;
      pattern += named ? `(?<${named[1]}>` : char;
      at += named ? named[0].length : 1;
    } else if (char === '{') {
      const repeat = /^\{\d+(?:,\d*)?\}/.exec(body.slice(at));
      pattern += repeat ? repeat[0] : '\\{';
      at += repeat ? repeat[0].length : 1;
    } else {
      const literal = char === '}' || char === ']';
      pattern += literal ? `\\${char}` : char === '.' && !flags.includes('s') ? '[^\\n]' : char;
      at += 1;
    }
  }
  return { pattern, flags: `u${flags}`, groups, names };
}

/** 替换内容里引用不存在的分组得到空，`$<名称>` 不是引用（实测）。 */
function translateReplacement(text: string, { groups, names }: Translated): string {
  return text.replace(
    /\$(?:\$|&|<|\{(\w+)\}|(\d)(\d?))/g,
    (whole, name: string | undefined, first: string | undefined, second: string) => {
      if (whole === '$<') return '$$<';
      if (name !== undefined) {
        if (names.has(name)) return `$<${name}>`;
        return /^[1-9]\d?$/.test(name) && Number(name) <= groups ? `$${name.padStart(2, '0')}` : '';
      }
      if (first === undefined || first === '0') return first ? `$${whole}` : whole;
      if (second && Number(first + second) <= groups) return whole;
      return (Number(first) <= groups ? `$0${first}` : '') + second;
    }
  );
}

/** js 写法改成默认写法：修饰符写到开头，没有 g 就是只替换第一处（和春水转酒馆卡的做法一样）。 */
export function plainRulePattern(
  pattern: string,
  flags: string
): Pick<AdvancedTextRule, 'pattern' | 'dialect' | 'flags' | 'first_only'> {
  const lead = flags.replace(/[^ims]/g, '');
  return {
    pattern: pattern && lead ? `(?${lead})${pattern}` : pattern,
    dialect: '',
    flags: '',
    first_only: !flags.includes('g'),
  };
}

const compiled = new WeakMap<AdvancedTextRule, AdvancedRuleStep>();

/** 规则翻译成一步可以直接执行的替换；写错的表达式照样返回，由执行器跳过。 */
export function advancedRuleStep(rule: AdvancedTextRule): AdvancedRuleStep {
  const known = compiled.get(rule);
  if (known) return known;
  let step: AdvancedRuleStep;
  if (rule.dialect === 'js') {
    step = { pattern: rule.pattern, flags: rule.flags, replacement: rule.replacement };
  } else {
    const translated = translateRulePattern(rule.pattern);
    step = {
      pattern: translated.pattern,
      flags: translated.flags + (rule.first_only ? '' : 'g'),
      replacement: translateReplacement(rule.replacement, translated),
    };
  }
  compiled.set(rule, step);
  return step;
}

/** 编辑页用来提示写错了。只检查写法，不执行。 */
export function advancedRuleBroken(rule: AdvancedTextRule): boolean {
  const { pattern, flags } = advancedRuleStep(rule);
  try {
    new RegExp(pattern, flags);
    return false;
  } catch {
    return true;
  }
}
