import type { StudioIconName } from './StudioIcon';

export const gameTabs = [
  { id: 'actions', label: '按键映射', shortcut: '按键映射', icon: 'keybinds' },
  { id: 'gameActions', label: '游戏动作', shortcut: '游戏动作', icon: 'profiles' },
  { id: 'motion', label: '体感', shortcut: '体感调校', icon: 'gyro' },
  { id: 'sticks', label: '摇杆', shortcut: '摇杆设置', icon: 'games' },
  { id: 'flick', label: '快速转向', shortcut: '快速转向', icon: 'flick' },
  { id: 'compensation', label: '线性补偿', shortcut: '线性补偿', icon: 'curve' },
  { id: 'triggers', label: '扳机', shortcut: '扳机设置', icon: 'controllerStatus' },
  { id: 'touch', label: '触摸板', shortcut: '触摸板设置', icon: 'touchpad' },
  { id: 'feedback', label: '震动与灯光', shortcut: '震动与灯光', icon: 'feedback' },
] as const satisfies readonly { id: string; label: string; shortcut: string; icon: StudioIconName }[];

export type GameTab = (typeof gameTabs)[number]['id'];
