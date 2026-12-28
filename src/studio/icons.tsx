// Icons glass-ux does not have, made with its own frame so size, stroke and tint follow the theme.
import { createIcon } from 'glass-ux/icon'

export * from 'glass-ux/icons'
export const IconPiano = createIcon('piano', () => (
  <>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9.2 13v6.5M14.8 13v6.5M7.8 4.5V13h2.8V4.5M13.4 4.5V13h2.8V4.5" />
  </>
))
export const IconWaves = createIcon('waves', () => <path d="M3 12c1.5-6 3-6 4.5 0s3 6 4.5 0 3-6 4.5 0 3 6 4.5 0" />)
export const IconMetronome = createIcon('metronome', () => <path d="M9 3.5h6l3.5 17h-13zM6.4 15.5h11.2M12 15.5l6.5-9" />)
export const IconFollow = createIcon('follow', () => <path d="M12 3v18M3.5 8.5h4M3.5 15.5h4M16 9l4 3-4 3" />)
export const IconCountIn = createIcon('count-in', () => <path d="M5 9v6M9 7v10M13 9v6M17.5 6.5v11M17.5 12h4" />)
export const IconFit = createIcon('fit', () => <path d="M3.5 6v12M20.5 6v12M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5" />)
export const IconStaff = createIcon('staff', () => <path d="M3 6.5h18M3 11h18M3 15.5h18M9.5 17V5.5l6-1.5v11.5M9.5 17a2.2 1.7 0 1 1-4.4 0 2.2 1.7 0 0 1 4.4 0M15.5 15.500a2.200 1.700 0 1 1-4.400 0 2.200 1.700 0 0 1 4.400 0" />)
export const IconPads = createIcon('pads', () => (
  <path d="M4 4.5h6.5v6.5H4zM13.5 4.5H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z" />
))
