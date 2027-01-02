export type StudioIconName = 'monitor' | 'eye' | 'listen' | 'hidden' | 'bell' | 'power' | 'panel' | 'add' | 'editProfile' | 'book' | 'pin' | 'overview' | 'flick' | 'curve' | 'games' | 'controllerStatus' | 'gyro' | 'keybinds' | 'touchpad' | 'feedback' | 'profiles' | 'communityProfiles' | 'settings' | 'help' | 'search' | 'code' | 'folder' | 'refresh' | 'arrow' | 'more' | 'check' | 'close' | 'play' | 'stop' | 'heart' | 'alert'

const paths: Record<StudioIconName, string> = {
  monitor: 'M3 4h18v13H3z M12 17v4 M8 21h8',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  listen: 'M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14',
  hidden: 'M3 3l18 18 M9 5.5a10 10 0 0 1 3-.5c6 0 10 7 10 7s-1 2-3.5 4.1 M6 7C3.5 9 2 12 2 12s4 7 10 7c1.7 0 3.1-.4 4.4-1 M10 10a3 3 0 0 0 4 4',
  bell: 'M5 10a7 7 0 0 1 14 0c0 5 2 5 2 7H3c0-2 2-2 2-7 M10 20a2.5 2.5 0 0 0 4 0',
  power: 'M12 2v9 M6.5 5.5a9 9 0 1 0 11 0',
  panel: 'M3 4h18v16H3z M9 4v16 M16 9l-3 3 3 3',
  add: 'M12 5v14 M5 12h14',
  editProfile: 'M3 6h3m4 0h11M3 12h10m4 0h4M3 18h5m4 0h9 M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  pin: 'M8 3h8l-1 8 4 3v1H5v-1l4-3z M12 15v7',
  alert: 'M10.3 4a2 2 0 0 1 3.4 0l8.1 14a2 2 0 0 1-1.7 3H3.9a2 2 0 0 1-1.7-3z M12 9v5 M12 17h.01',
  feedback: 'M3 10v4 M7.5 6v12 M12 3v18 M16.5 7v10 M21 10v4',
  flick: 'M3 15a9 9 0 1 1 17-1 M16 10l4 4 3-5 M12 18l-4 3 4-14 4 14z',
  curve: 'M3 3v18h18 M6 17L19 4 M6 17c9 0 13-5 13-13',
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z',
  communityProfiles: 'M8 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-3a6 6 0 0 1 12 0v3 M17 3a4 4 0 0 1 0 8 M18 15a5 5 0 0 1 4 5v1',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  games: 'M7 7h10c3 0 4 3 5 10 .3 3-2 4-4 1l-2-2H8l-2 2c-2 3-4 2-4-1 1-7 2-10 5-10z M7 10v5 M4.5 12.5h5 M16 11h.01 M19 14h.01',
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  controllerStatus: 'M7 7h10c3 0 4 3 5 10 .3 3-2 4-4 1l-2-2H8l-2 2c-2 3-4 2-4-1 1-7 2-10 5-10z M7 10v5 M4.5 12.5h5 M16 11h.01 M19 14h.01',
  gyro: 'M12 3v3 M12 18v3 M3 12h3 M18 12h3 M15 9a4.3 4.3 0 1 0 1 5 M15 5v4h4',
  keybinds: 'M4 5h16v14H4z M7 9h2 M11 9h2 M15 9h2 M7 13h2 M11 13h2 M15 13h2 M8 16h8',
  touchpad: 'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M4 16h16 M12 16v5 M8 8h8 M12 5v6',
  profiles: 'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11H3z M3 11h18',
  book: 'M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1ZM12 6v14',
  help: 'M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3 M12 17h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  search: 'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  code: 'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  folder: 'M3 7V4h7l2 3h9v13H3z',
  refresh: 'M20 11a8 8 0 0 0-14-5L3 9 M3 3v6h6 M4 13a8 8 0 0 0 14 5l3-3 M21 21v-6h-6',
  arrow: 'M5 12h14 M14 7l5 5-5 5', more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  check: 'M5 12l4 4L19 6', close: 'M6 6l12 12 M18 6L6 18',
  play: 'M8 5l12 7-12 7z', stop: 'M6 6h12v12H6z',
}

export function StudioIcon({ name, size = 20 }: { name: StudioIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>
}
