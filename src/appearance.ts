import { configureAppearance, definePalette } from 'glass-ux/appearance'

// The studio's own colours. Every glass-ux palette still works: panels only read tokens.
definePalette('console', 'Console')
configureAppearance({
  storageKey: 'soundplan-composer.appearance.v2',
  defaults: { style: 'flat', palette: 'console', mode: 'dark', density: 'compact', uiScale: 0.9375 },
  locked: { style: 'flat' },
})
