import type {KeyboardEvent} from 'react';

export type SharedControlProps = {
  bound?: boolean
  onSelect?: () => void
  onHover?: (hovered: boolean) => void
  pressed?: boolean
  selected?: boolean
  title?: string
}

export function controlInteraction(onSelect?: () => void, title?: string, onHover?: (hovered: boolean) => void) {
  const hoverProps = onHover ? {onMouseEnter: () => onHover(true), onMouseLeave: () => onHover(false)} : {};
  if (!onSelect) return hoverProps;
  return {role: 'button', tabIndex: 0, 'aria-label': title, onClick: onSelect, ...hoverProps,
    onKeyDown: (event: KeyboardEvent<SVGGElement>) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(); }
    }};
}
