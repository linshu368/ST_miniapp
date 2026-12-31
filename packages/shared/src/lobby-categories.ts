export interface LobbyCategoryDefinition {
  readonly id: string;
  readonly label: string;
  readonly tier: 'primary' | 'secondary';
  readonly matchTags: readonly string[];
}

/**
 * 顶栏常驻快捷分类：严格按线上推荐榜真实热度排位，统一 2～3 字短词保持视觉整洁，
 * 内部通过 matchTags 自动归并同义标签。
 */
export const LOBBY_PRIMARY_CATEGORIES: readonly LobbyCategoryDefinition[] = [
  {
    id: 'tiaojiao',
    label: '调教',
    tier: 'primary',
    matchTags: [
      '调教',
      '可调教',
      '被调教',
      'S向(攻/抖S)',
      'M向(受)',
      '女王',
      '恶堕',
      '强制',
      '精神控制',
      '催眠',
      '常识修改',
      '监禁',
      '禁锢',
      '凌辱',
      '调教开发',
      '雌小鬼',
    ],
  },
  {
    id: 'ntr',
    label: 'NTR',
    tier: 'primary',
    matchTags: ['NTR', 'NTL', '绿帽', '出轨', '寝取'],
  },
  {
    id: 'luanlun',
    label: '乱伦',
    tier: 'primary',
    matchTags: [
      '乱伦',
      '妈妈',
      '妹妹',
      '姐姐',
      '女儿',
      '继母',
      '继女',
      '母子',
      '兄妹',
      '姐弟',
      '父女',
      '小姨',
      '嫂子',
      '姑姑',
    ],
  },
  {
    id: 'chunai',
    label: '纯爱',
    tier: 'primary',
    matchTags: [
      '纯爱',
      '恋爱',
      '可纯爱',
      '纯爱向',
      '青梅竹马',
      '救赎',
      '养成',
      '日常',
      '甜宠',
      '治愈',
      '温柔',
      '温暖',
      '双向奔赴',
    ],
  },
  {
    id: 'zukong',
    label: '足控',
    tier: 'primary',
    matchTags: ['足控', '黑丝', '白丝', '丝袜', '美腿', '玉足'],
  },
  {
    id: 'world',
    // 不叫「大世界」：那是大厅另一个分区的名字，这里收的是玩法偏冒险的纯文本卡
    label: '冒险',
    tier: 'primary',
    matchTags: [
      '大世界',
      '开放世界',
      '自由探索',
      '高自由度',
      '超高自由度',
      '游戏',
      '模拟器',
      '模拟经营',
      '系统',
      '无限流',
      '沙盒',
      'RPG',
      '冒险',
      '战斗',
    ],
  },
  {
    id: 'hougong',
    label: '后宫',
    tier: 'primary',
    matchTags: ['后宫', '多角色', '多个攻略对象', '多人', '3P', '群像'],
  },
  {
    id: 'yujie',
    label: '御姐',
    tier: 'primary',
    matchTags: [
      '御姐',
      '人妻',
      '熟女',
      '女上司',
      '女总裁',
      '未亡人',
      '寡妇',
      '少妇',
      '老师',
      '护士',
      '医生',
    ],
  },
  {
    id: 'xiaoyuan',
    label: '校园',
    tier: 'primary',
    matchTags: ['校园', '学姐', '学妹', '校花', '同桌', '学生', '青春期'],
  },
  {
    id: 'fancha',
    label: '反差',
    tier: 'primary',
    matchTags: ['反差', '反差婊', '外冷内热'],
  },
  {
    id: 'gufeng',
    label: '古风',
    tier: 'primary',
    matchTags: [
      '古风',
      '仙侠古风',
      '古风历史',
      '修仙',
      '仙侠',
      '武侠',
      '玄幻',
      '师尊',
      '古代',
      '宫廷',
      '江湖',
    ],
  },
  {
    id: 'dushi',
    label: '都市',
    tier: 'primary',
    matchTags: ['现代都市', '都市', '现代', '职场', '办公室', '都市传说', '合租', '邻家'],
  },
  {
    id: 'female',
    label: '女性向',
    tier: 'primary',
    matchTags: [
      '女性向',
      '女性视角',
      '耽美',
      '男同',
      '乙女',
      'BL',
      'GB',
      '可bg/gb/bl',
      'bl/bg都行',
    ],
  },
];

/**
 * 展开面板下半区的更多细分标签：名称与顶栏第一行完全不重复。
 */
export const LOBBY_SECONDARY_CATEGORIES: readonly LobbyCategoryDefinition[] = [
  { id: 'juru', label: '巨乳', tier: 'secondary', matchTags: ['巨乳', '丰乳肥臀', '爆乳', '大胸'] },
  { id: 'heisi', label: '黑丝', tier: 'secondary', matchTags: ['黑丝', '白丝', '丝袜'] },
  {
    id: 'renqi',
    label: '人妻',
    tier: 'secondary',
    matchTags: ['人妻', '熟女', '未亡人', '寡妇', '少妇'],
  },
  { id: 'gaoleng', label: '高冷', tier: 'secondary', matchTags: ['高冷', '冷酷', '冰山', '三无'] },
  { id: 'fuhei', label: '腹黑', tier: 'secondary', matchTags: ['腹黑', '小恶魔'] },
  { id: 'aojiao', label: '傲娇', tier: 'secondary', matchTags: ['傲娇', '毒舌'] },
  {
    id: 'nvwang',
    label: '女王',
    tier: 'secondary',
    matchTags: ['女王', 'S向(攻/抖S)', '女上司', '女总裁', '逆推'],
  },
  { id: 'eduo', label: '恶堕', tier: 'secondary', matchTags: ['恶堕', '堕落', '痴女'] },
  { id: 'cuimian', label: '催眠', tier: 'secondary', matchTags: ['催眠', '精神控制', '常识修改'] },
  { id: 'louchu', label: '露出', tier: 'secondary', matchTags: ['露出', '羞耻'] },
  { id: 'luoli', label: '萝莉', tier: 'secondary', matchTags: ['萝莉', '雌小鬼', '小马拉大车'] },
  { id: 'bingjiao', label: '病娇', tier: 'secondary', matchTags: ['病娇', '监禁', '禁锢', '疯狂'] },
  { id: 'qingmei', label: '青梅竹马', tier: 'secondary', matchTags: ['青梅竹马'] },
  {
    id: 'duojuese',
    label: '多角色',
    tier: 'secondary',
    matchTags: ['多角色', '多个攻略对象', '群像'],
  },
  { id: 'danren', label: '单人卡', tier: 'secondary', matchTags: ['单人卡'] },
  {
    id: 'xihuan',
    label: '西幻',
    tier: 'secondary',
    matchTags: [
      '西幻',
      '异世界',
      '奇幻',
      '末世',
      '异能',
      '赛博朋克',
      '克苏鲁',
      '精灵',
      '魅魔',
      '吸血鬼',
      '恶魔',
      '天使',
      '魔法',
    ],
  },
  { id: 'tongren', label: '同人', tier: 'secondary', matchTags: ['同人'] },
  { id: 'baihe', label: '百合', tier: 'secondary', matchTags: ['百合'] },
  { id: 'nanniang', label: '男娘', tier: 'secondary', matchTags: ['男娘', '伪娘'] },
  { id: 'futa', label: '扶她', tier: 'secondary', matchTags: ['扶她', '扶他'] },
  { id: 'yiban', label: '一般向', tier: 'secondary', matchTags: ['一般向', '剧情向'] },
];

/** 「续章」不按标签筛，选中时列表换成玩家分享的续章；放进分类里是为了返回、切分区时一样记得住。 */
export const LOBBY_CONTINUATION_CATEGORY: LobbyCategoryDefinition = {
  id: 'continuation',
  label: '续章',
  tier: 'primary',
  matchTags: [],
};

export const ALL_LOBBY_CATEGORIES: readonly LobbyCategoryDefinition[] = [
  LOBBY_CONTINUATION_CATEGORY,
  ...LOBBY_PRIMARY_CATEGORIES,
  ...LOBBY_SECONDARY_CATEGORIES,
];

function normalizeTagKey(tag: string): string {
  return tag
    .replace(/^[#＃\s]+/, '')
    .trim()
    .toLowerCase();
}

const CATEGORY_MAP = new Map<
  string,
  { definition: LobbyCategoryDefinition; normalizedTags: ReadonlySet<string> }
>(
  ALL_LOBBY_CATEGORIES.map((definition) => [
    definition.id,
    {
      definition,
      normalizedTags: new Set(definition.matchTags.map(normalizeTagKey).filter(Boolean)),
    },
  ])
);

export function isLobbyCategoryId(value: unknown): value is string {
  return typeof value === 'string' && CATEGORY_MAP.has(value);
}

export function normalizeLobbyCategoryId(value: unknown): string | null {
  return isLobbyCategoryId(value) ? value : null;
}

export function getLobbyCategory(
  categoryId: string | null | undefined
): LobbyCategoryDefinition | null {
  if (!categoryId) return null;
  return CATEGORY_MAP.get(categoryId)?.definition ?? null;
}

export function matchesLobbyCategory(
  personalityTags: readonly string[] | null | undefined,
  categoryId: string | null | undefined
): boolean {
  if (!categoryId) return true;
  const entry = CATEGORY_MAP.get(categoryId);
  if (!entry) return true;
  if (!Array.isArray(personalityTags) || personalityTags.length === 0) return false;
  for (const rawTag of personalityTags) {
    if (typeof rawTag !== 'string') continue;
    const key = normalizeTagKey(rawTag);
    if (key && entry.normalizedTags.has(key)) return true;
  }
  return false;
}
