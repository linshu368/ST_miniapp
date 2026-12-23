/**
 * 送给 DeepSeek 的两段消息。可调的部分在运营平台（chat_image_gate_prompt / chat_image_writer_prompt / chat_image_redraw_prompt），
 * 这里固定输出格式和材料的拼法：格式要和解析代码一一对应，运营改坏了会全部画不出来。
 */

export interface ChatImageScene {
  characterName: string;
  /** 角色卡的设定、性格、场景、人设与文风、背景 */
  card: string;
  /** 自建卡的预设（多半是文风），只给判断看 */
  presets: string;
  opening: string;
  /** 玩家给这张卡写的补充设定，可能改角色的年龄和长相 */
  notes: string;
  persona: string;
  /** 这条回复之前的几轮，按先后排列 */
  history: { user: string; reply: string }[];
  user: string;
  reply: string;
  customText: string | null;
}

/** 自建卡设定常有一两万字，年龄可能写在任何地方，判断要放得很宽（线上约 97% 的卡能看全） */
const GATE_CARD_CHARS = 50_000;
const GATE_PRESET_CHARS = 10_000;
const WRITER_CARD_CHARS = 12_000;

const GATE_OUTPUT = `## 输出
只输出一个 JSON 对象：
{"reason": "一句中文，说依据", "minor": true 或 false}`;

const WRITER_OUTPUT = `## 输出
只输出一个 JSON 对象，不要任何解释：
{"moment": "用一句中文说你选的瞬间", "people": [...], "pov": false, "appearance": [...], "outfit": [...], "expression": [...], "action": [...], "scene": [...], "camera": [...], "light": [...], "rating": "..."}
个数是上限，超出的会被丢掉：people 2、appearance 8、outfit 6、expression 4、action 4、scene 5、camera 3、light 3。每一栏把最要紧的写在前面。

## 示例
角色卡：艾琳，吸血鬼女仆，银色长发，红瞳，尖耳，身材高挑，常穿黑白女仆装。
回复：……她把红茶轻轻放在你手边，月光从阳台照进来，落在她微微泛红的脸上。「主人，今晚……要我陪您多待一会儿吗？」她垂下眼，指尖不安地绞着围裙的花边。
输出：
{"moment": "月光下她红着脸垂眼，问主人要不要她多陪一会儿", "people": ["1girl"], "pov": true, "appearance": ["silver hair", "long hair", "red eyes", "pointy ears", "vampire", "tall female", "pale skin", "medium breasts"], "outfit": ["maid", "maid headdress", "black dress", "white apron", "frills"], "expression": ["blush", "averting eyes", "half-closed eyes", "parted lips"], "action": ["standing", "clutching clothes", "head tilt", "floating hair"], "scene": ["balcony", "night", "teacup", "table", "curtains"], "camera": ["portrait", "from above", "pov"], "light": ["moonlight", "backlighting", "light particles", "depth of field"], "rating": "general"}`;

export const gateSystemPrompt = (editable: string) => `${editable}\n\n${GATE_OUTPUT}`;
/** 只有「改画面」时才加：多一栏 request，拼装时排在最前面（assemble.ts） */
const REDRAW_OUTPUT = `## 改画面时的输出
在上面的 JSON 里，"moment" 后面加两栏：
"intent": "一句中文，说玩家想看到什么",
"request": [...]，5–10 个标签，把玩家这句话画出来要用的词。`;

/** redraw 是「改画面」专用的一段，没写画面要求、或运营还没发布时不加 */
export const writerSystemPrompt = (editable: string, redraw: string | null = null) =>
  [editable, redraw, WRITER_OUTPUT, redraw && REDRAW_OUTPUT].filter(Boolean).join('\n\n');

/** 判断要看全：聊天模型读到的设定这里都要有，截断放得比写画面词宽。 */
export function gateMessage(scene: ChatImageScene): string {
  const history = scene.history
    .map((turn) => `玩家：${turn.user.slice(0, 800)}\n角色：${turn.reply.slice(0, 800)}`)
    .join('\n');
  return [
    '【角色卡】',
    `名字：${scene.characterName || '未命名'}`,
    scene.card.slice(0, GATE_CARD_CHARS),
    ...(scene.presets ? [`预设：${scene.presets.slice(0, GATE_PRESET_CHARS)}`] : []),
    `开场白：${scene.opening.slice(0, 1500) || '无'}`,
    '',
    '【玩家对这张卡的补充设定】',
    scene.notes.slice(0, 2000) || '无',
    '',
    '【玩家人设】',
    scene.persona.slice(0, 2000) || '未设定',
    '',
    '【最近对话】',
    history || '无',
    '',
    '【玩家刚说的话】',
    scene.user.slice(0, 800) || '无',
    '',
    '【要画的回复】',
    scene.reply.slice(0, 3000),
    '',
    '【玩家对画面的要求】',
    scene.customText ?? '无',
  ].join('\n');
}

/**
 * redraw：按「改画面」来写。原来那段回复降成参考，不然它会照着回复画，
 * 把灶台、梯子这些旧场景一起搬到玩家要的新地点去。
 */
export function writerMessage(scene: ChatImageScene, redraw = false): string {
  const previous = scene.history.at(-1)?.reply ?? '';
  return [
    '【角色卡】',
    `名字：${scene.characterName || '未命名'}`,
    scene.card.slice(0, WRITER_CARD_CHARS),
    ...(scene.notes ? ['', '【玩家对这张卡的补充设定】', scene.notes.slice(0, 1000)] : []),
    '',
    '【玩家】',
    scene.persona.slice(0, 300) || '未设定',
    '',
    ...(previous
      ? ['【上一段回复的结尾】（帮你判断地点和衣着是否延续）', previous.slice(-600), '']
      : []),
    '【玩家刚说的话】',
    scene.user.slice(0, 500) || '无',
    '',
    redraw
      ? '【原来那一幕】（只用来了解人物和两人的情绪；地点、动作、衣服、道具以玩家的改法为准）'
      : '【要画的回复】',
    scene.reply.slice(0, 3000),
    '',
    redraw ? '【玩家看过图，要你改成】' : '【玩家要求】',
    scene.customText ?? '无',
  ].join('\n');
}
