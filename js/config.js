export const CONFIG = {
  factions: ['A', 'B'],
  factionNames: { A: '蓝方', B: '赤方', REBEL: '叛军', INDEP: '机动部队', INDEPENDENT: '机动部队', '?': '机动部队' },
  roles: { chief: '参谋长', general: '将军' },

  terrain: {
    plain: { name: '平原', icon: '🌾' },
    forest: { name: '森林', icon: '🌲' },
    mountain: { name: '山地', icon: '⛰' },
    river: { name: '河流', icon: '🌊' },
    capital: { name: '首都', icon: '🏰' },
  },

  stats: {
    states: {
      rest: '休整', guard: '守备', march: '行军', transport: '运输',
      fieldTight: '野战·严整', fieldLoose: '野战·散乱', raid: '掠袭',
    },
    movableStates: ['fieldTight', 'fieldLoose', 'march'],
  },

  economy: {
    yield: {
      farm: { food: 2 },
      mine: { equipment: 1 },
      village: { manpower: 1 },
      horseRanch: { horses: 1 },
    },
    livestockProducts: { horse: '军马', cattle: '耕牛' },
  },

  equipment: {
    sword: { name: '刀', weight: 1 },
    bow: { name: '弓', weight: 1 },
    shield: { name: '盾', weight: 1 },
    armor: { name: '甲', weight: 2 },
    horse: { name: '军马', weight: 0 },
    cattle: { name: '耕牛', weight: 0 },
  },

  production: {
    sword: { eq: 1 }, bow: { eq: 1 }, shield: { eq: 1 }, armor: { eq: 2 },
  },

  unitSkills: {
    '山地作战': '山地地形防御 +1',
    '盾阵': '被打击时防御 +1',
    '大炮也不过如此': '免疫炮击减员与士气损失',
    '骑乘': '剩余额外体力计入移动力',
  },

  stacking: { scatterChanceBase: 0.25 },

  training: {
    '休整>身强力壮': 0.4, '休整>虎背熊腰': 0.25,
    '休整>阵法不乱': 0.4, '休整>军纪森严': 0.25,
    '休整>萎靡不振': 0.15, '休整>昂首挺胸': 0.4, '休整>斗志昂扬': 0.25,
  },
  trainingNames: {
    '休整>身强力壮': '训练体力', '休整>虎背熊腰': '训练体力（高）',
    '休整>阵法不乱': '训练纪律', '休整>军纪森严': '训练纪律（高）',
    '休整>萎靡不振': '降低士气', '休整>昂首挺胸': '提升士气', '休整>斗志昂扬': '提升士气（高）',
  },
  instructorMultiplier: 1.5,

  combat: { crossRiverPenalty: -2 },

  rebellion: {
    earliestTurn: 3,
    deadTilCount: 2,
    subordinateFollowOn: 3,
    ambitionMoraleBonus: 1,
  },

  skills: {
    chief: ['马政', '鬼才', '炼金术师', '好为人师', '韬略'],
    general: ['白骑士', '魔王', '入阵讨', '铁壁', '先锋'],
  },
  skillDesc: {
    '马政': '马场产出与骑兵补充提升',
    '鬼才': '参谋长命令阶段可刺杀己方将军（每回合 1 次）',
    '炼金术师': '装备生产效率提升',
    '好为人师': '训练成功率提升',
    '韬略': '可额外获得一次命令机会',
    '白骑士': '对攻士气判定防御 -1',
    '魔王': '对攻士气判定防御 -1',
    '入阵讨': '击破阵型后追加免费打击',
    '铁壁': '被打击时防御 +1',
    '先锋': '进攻时攻击 +1',
  },
};
