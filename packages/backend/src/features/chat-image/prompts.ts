/**
 * 送给 DeepSeek 的两段消息。可调的部分在运营平台（chat_image_gate_prompt / chat_image_writer_prompt），
 * 这里固定输出格式和材料的拼法：格式要和解析代码一一对应，运营改坏了会全部画不出来。
 */

export interface ChatImageScene {
  characterName: string;
  /** 角色卡的设定、性格、场景、人设与文风 */
  card: string;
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

const GATE_OUTPUT = `## 输出
只输出一个 JSON 对象：
{"reason": "一句中文，说依据", "minor": true 或 false}`;

const WRITER_OUTPUT = `## 输出
只输出一个 JSON 对象，不要任何解释：
{"moment": "用一句中文说你选的瞬间", "people": [...], "pov": false, "appearance": [...], "outfit": [...], "expression": [...], "action": [...], "scene": [...], "camera": [...], "light": [...], "rating": "..."}
expression 3–4 个，action 2–5 个，scene 3–6 个，camera 2–3 个，light 2–4 个。

## 示例
角色卡：艾琳，吸血鬼女仆，银色长发，红瞳，尖耳，身材高挑，常穿黑白女仆装。
回复：……她把红茶轻轻放在你手边，月光从阳台照进来，落在她微微泛红的脸上。「主人，今晚……要我陪您多待一会儿吗？」她垂下眼，指尖不安地绞着围裙的花边。
输出：
{"moment": "月光下她红着脸垂眼，问主人要不要她多陪一会儿", "people": ["1girl"], "pov": true, "appearance": ["silver hair", "long hair", "red eyes", "pointy ears", "vampire", "tall female", "pale skin", "medium breasts"], "outfit": ["maid", "maid headdress", "black dress", "white apron", "frills"], "expression": ["blush", "averting eyes", "half-closed eyes", "parted lips"], "action": ["standing", "clutching clothes", "head tilt", "floating hair"], "scene": ["balcony", "night", "teacup", "table", "curtains"], "camera": ["portrait", "from above", "pov"], "light": ["moonlight", "backlighting", "light particles", "depth of field"], "rating": "general"}`;

export const gateSystemPrompt = (editable: string) => `${editable}\n\n${GATE_OUTPUT}`;
export const writerSystemPrompt = (editable: string) => `${editable}\n\n${WRITER_OUTPUT}`;

/** 判断要看全：聊天模型读到的设定这里都要有，截断放得比写画面词宽。 */
export function gateMessage(scene: ChatImageScene): string {
  const history = scene.history
    .map((turn) => `玩家：${turn.user.slice(0, 800)}\n角色：${turn.reply.slice(0, 800)}`)
    .join('\n');
  return [
    '【角色卡】',
    `名字：${scene.characterName || '未命名'}`,
    scene.card.slice(0, 8000),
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

export function writerMessage(scene: ChatImageScene): string {
  const previous = scene.history.at(-1)?.reply ?? '';
  return [
    '【角色卡】',
    `名字：${scene.characterName || '未命名'}`,
    scene.card.slice(0, 4000),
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
    '【要画的回复】',
    scene.reply.slice(0, 3000),
    '',
    '【玩家要求】',
    scene.customText ?? '无',
  ].join('\n');
}
