/**
 * 和春水实测结果的比对：只做提醒，不报错、不拦合并（用户 2026-12-28 定）。
 * 我们以后会有自己的逻辑，到时整份删掉，做法见 packages/shared/src/advanced-card/parity/README.md。
 */
import { readFileSync } from 'node:fs';
import {
  advancedRuleStep,
  advancedRuleSteps,
  assembleAdvancedPrompt,
  directRegexRunner,
  runAdvancedRules,
  splitAdvancedReply,
} from '../packages/shared/src/index.js';
import { convertCard } from '../packages/backend/src/features/advanced-card/convert/index.js';

const DIR = new URL('../packages/shared/src/advanced-card/parity/', import.meta.url);
const read = (name: string) =>
  JSON.parse(readFileSync(new URL(name, DIR), 'utf8')) as Record<string, unknown>;

let checked = 0;
const reminders: string[] = [];
function same(label: string, ours: unknown, theirs: unknown): void {
  checked += 1;
  if (JSON.stringify(ours) !== JSON.stringify(theirs)) reminders.push(label);
}

/** 酒馆卡：我们转出来的，和春水导入后再导出的，应当是同一份内容。 */
function tavernConversion(): void {
  const ours = convertCard(read('tavern-card.json')).content;
  const theirs = convertCard(read('tavern-card.chunshui.json')).content;
  same('酒馆卡转换：基本信息', { ...ours.info }, { ...theirs.info });
  for (const key of ['system_prompt', 'output_format', 'pre_prompt', 'post_prompt'] as const)
    same(`酒馆卡转换：${key}`, ours.prompt[key], theirs.prompt[key]);
  same('酒馆卡转换：开场白', ours.display.openings, theirs.display.openings);
  same('酒馆卡转换：世界书条数', ours.prompt.world_book.length, theirs.prompt.world_book.length);
  ours.prompt.world_book.forEach((entry, index) => {
    const other = theirs.prompt.world_book[index];
    const fields = [
      'name',
      'content',
      'enabled',
      'constant',
      'keys',
      'secondaryKeys',
      'logic',
      'useRegex',
      'triggerAreas',
      'scanDepth',
      'probability',
      'insertionOrder',
      'insertionPositions',
    ] as const;
    for (const field of fields)
      same(`酒馆卡转换：世界书第 ${index + 1} 条的 ${field}`, entry[field], other?.[field]);
  });
  same('酒馆卡转换：文本规则条数', ours.prompt.text_rules.length, theirs.prompt.text_rules.length);
  ours.prompt.text_rules.forEach((rule, index) => {
    const other = theirs.prompt.text_rules[index];
    const fields = ['name', 'enabled', 'target', 'layer', 'pattern', 'replacement'] as const;
    for (const field of fields)
      same(`酒馆卡转换：文本规则第 ${index + 1} 条的 ${field}`, rule[field], other?.[field]);
    // 两边写法可以不同（我们一律按浏览器正则存），只看替换全部还是第一处
    const all = (item: typeof rule | undefined) =>
      item && advancedRuleStep(item).flags.includes('g');
    same(`酒馆卡转换：文本规则第 ${index + 1} 条替换几处`, all(rule), all(other));
  });
}

interface PromptCase {
  name: string;
  card: Record<string, unknown>;
  turns: Array<{ user: string; assistant: string }>;
  input: string;
  /** 玩家给这段对话单独加的提示词 */
  chat?: { system_prompt: string; pre_prompt: string; post_prompt: string };
  /** 续写时已经写出来的回复 */
  continues?: string;
  /** 让模型逐个抄出来的【编号】，按出现先后 */
  expected: string[];
  /** 模型列清单时漏抄的编号，不参与比对 */
  ignore: string[];
}

/** 每轮发给模型的内容：卡里到处埋了【编号】，出现的先后应当和春水实测的一样。 */
function promptAssembly(): void {
  const cases = JSON.parse(readFileSync(new URL('prompt-cases.json', DIR), 'utf8')) as PromptCase[];
  for (const { name, card, turns, input, chat, continues, expected, ignore } of cases) {
    const { prompt, info } = convertCard(card).content;
    const { messages } = assembleAdvancedPrompt({
      prompt: { ...prompt, title: info.title },
      turns,
      userInput: input,
      chat,
      continues,
      // 春水默认带 3 轮；我们自己带多少由会话记忆决定，不在比对范围
      historyRounds: 3,
      now: new Date(),
      regex: directRegexRunner,
      splitAdvancedReply,
      // 实测时概率低于 100 的条目都没抽中
      random: () => 0.999999,
    });
    const markers = messages.flatMap(({ content }) =>
      [...content.matchAll(/【([^】]+)】/g)].flatMap(([, mark]) => mark!.trim().split(/\s+/)[0]!)
    );
    same(
      `提示词拼装：${name}`,
      markers.filter((mark) => mark && !ignore.includes(mark)),
      expected
    );
  }
}

interface RuleCase {
  name: string;
  rules: unknown[];
  subject: 'ai' | 'user';
  input: string;
  saved?: string;
  display?: string;
  prompt?: string;
}

/** 文本规则：和春水编辑页测试台的三种结果比。 */
function textRules(): void {
  const cases = JSON.parse(readFileSync(new URL('rule-cases.json', DIR), 'utf8')) as RuleCase[];
  for (const { name, rules, subject, input, ...expected } of cases) {
    const card = { braindance: { title: '规则', textRules: rules } };
    const { text_rules } = convertCard(card).content.prompt;
    const run = (text: string, surface: 'persist' | 'display' | 'prompt') =>
      runAdvancedRules(text, advancedRuleSteps(text_rules, subject, surface), directRegexRunner);
    const saved = run(input, 'persist');
    const actual = { saved, display: run(saved, 'display'), prompt: run(saved, 'prompt') };
    for (const key of ['saved', 'display', 'prompt'] as const)
      if (expected[key] !== undefined)
        same(`文本规则：${name}（${key}）`, actual[key], expected[key]);
  }
}

/** 一条回复分成哪几段显示。 */
function replyDisplay(): void {
  const cases = JSON.parse(readFileSync(new URL('display-cases.json', DIR), 'utf8')) as Array<{
    name: string;
    reply: string;
    kinds: string[];
  }>;
  for (const { name, reply, kinds } of cases)
    same(
      `回复分段：${name}`,
      splitAdvancedReply(reply).map(({ kind }) => kind),
      kinds
    );
}

function report(message: string): void {
  console.log(
    process.env.GITHUB_ACTIONS ? `::notice title=和春水的比对::${message}` : `提醒：${message}`
  );
}

for (const check of [tavernConversion, promptAssembly, textRules, replyDisplay]) {
  try {
    check();
  } catch (error) {
    report(`${check.name} 没能运行：${error instanceof Error ? error.message : String(error)}`);
  }
}
for (const label of reminders) report(`${label} 和春水不一样`);
console.log(`和春水的比对：${checked} 项，${reminders.length} 项不一样（只提醒，不影响合并）。`);
