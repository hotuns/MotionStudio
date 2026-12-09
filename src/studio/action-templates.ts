export type PresetAction = {name: string; output: string};

export const actionTemplates: readonly {id: string; label: string; items: readonly PresetAction[]}[] = [
  {
    id: 'fps',
    label: '射击游戏常用',
    items: [
      {name: '开火', output: 'mouse:left'},
      {name: '瞄准', output: 'mouse:right'},
      {name: '换弹', output: 'key:R'},
      {name: '跳跃', output: 'key:SPACE'},
      {name: '蹲伏', output: 'key:C'},
      {name: '冲刺', output: 'key:SHIFT'},
      {name: '互动', output: 'key:F'},
      {name: '近战', output: 'key:V'},
      {name: '投掷物', output: 'key:G'},
      {name: '背包', output: 'key:TAB'},
      {name: '地图', output: 'key:M'},
    ],
  },
  {
    id: 'arpg',
    label: '动作 / RPG 常用',
    items: [
      {name: '轻攻击', output: 'mouse:left'},
      {name: '重攻击', output: 'mouse:right'},
      {name: '闪避', output: 'key:SPACE'},
      {name: '格挡', output: 'key:SHIFT'},
      {name: '互动', output: 'key:E'},
      {name: '使用道具', output: 'key:Q'},
      {name: '锁定目标', output: 'mouse:middle'},
      {name: '技能 1', output: 'key:1'},
      {name: '技能 2', output: 'key:2'},
      {name: '地图', output: 'key:M'},
      {name: '菜单', output: 'key:ESC'},
    ],
  },
];
