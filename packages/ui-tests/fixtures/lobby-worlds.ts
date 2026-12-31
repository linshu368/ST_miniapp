import type { CharacterDetail } from '@miniapp/shared';

// 长短照着真实的大世界卡来：名字多是一整句话，简介反而短，也有只写几个字的。内容都是编的。
const WORLDS: ReadonlyArray<readonly [name: string, intro: string, tags: string[]]> = [
  [
    '云海列岛：你有一条旧船、一张残缺的海图和一封写错地址的信，风向每天都在变，先去哪座岛由你决定',
    '群岛漂在云上，靠风帆往来。每座岛都有自己的规矩，也都有人在等一封迟到的信。',
    ['航海', '探索', '群像', '自由度高', '慢节奏'],
  ],
  [
    '【长夜边城】太阳落下以后再没有升起来，你接管了最后一座亮着灯的城',
    '粮食、守军和人心都要靠你安排。灯油只够烧四十天。',
    ['守城', '经营', '抉择'],
  ],
  ['雾港侦探社', '港口常年起雾，每位委托人都留了一句没说完的话。', ['推理', '群像']],
  [
    '星环货运，跑一趟环带航线，运费刚够修船，接什么货、走哪条航道、信不信同船的人都会留下后果',
    '一艘旧货船，三个各怀心事的船员，一条越来越不太平的航线。你是船长，也是欠债最多的那个人。',
    ['太空', '经营', '船员养成', '多结局'],
  ],
  ['山海茶馆', '两界岔路口的茶馆。', []],
  [
    '末班列车没有终点站，每到一站车上就少一个人，而时刻表的最后一行写着你的名字',
    '你可以在每一站下车看看，但要记得发车时间。车长从不说话，只在你迟到时回头看一眼。车厢里的每件行李都属于已经下车的人，打开它，就能知道这个人为什么上车。',
    ['悬疑', '循环', '解谜', '单线推进', '这是一个写得特别特别长的标签'],
  ],
  [
    '王都工坊：三个月内站稳脚跟',
    '继承了一间欠债的锻造工坊，订单、材料和对手都不等人。',
    ['经营', '冒险'],
  ],
  [
    '迷路的第七天，你发现这片森林会重复你说过的话，而且已经开始回答',
    '背包里还剩两天的干粮。别在夜里喊自己的名字。',
    ['求生', '探索', '氛围'],
  ],
];

/** 大世界分区的示例卡，一共 16 张，够往下翻两屏。 */
export function lobbyWorldCards(api: string): CharacterDetail[] {
  return Array.from({ length: 16 }, (_, index) => {
    const [name, description, tags] = WORLDS[index % WORLDS.length]!;
    return {
      id: `1a000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      name: index < WORLDS.length ? name : `${name}（续 ${index}）`,
      description,
      avatar_url: `${api}/assets/scene.svg?tone=${index % 3}`,
      personality_tags: tags,
      author_name: '',
      is_featured: false,
      card_format: 'advanced',
      greeting: '灯亮着，门没锁。',
      creator_notes: '',
    };
  });
}
