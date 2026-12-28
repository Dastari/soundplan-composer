import '~/appearance'
import { createRootRoute, HeadContent, Outlet, Scripts } from '@tanstack/react-router'
import { ActionProvider } from 'glass-ux/actions'
import { ConfirmHost } from 'glass-ux/alert-dialog'
import { AppearanceProvider, appearanceBootScript } from 'glass-ux/appearance'
import { PaletteProvider } from 'glass-ux/command-palette'
import { KeymapProvider, type Keymap } from 'glass-ux/keymap'
import { Toaster } from 'glass-ux/toast'
import { TooltipProvider } from 'glass-ux/tooltip'
import { site } from '~/model/files'
import { lookBootScript } from '~/studio/look'
import styles from '~/styles.css?url'

// Shortcuts a person changed. Everything else keeps its default.
const keymapKey = 'soundplan-composer.keymap.v1'
const savedKeymap = (): Keymap => {
  try {
    return JSON.parse(localStorage.getItem(keymapKey) ?? '{}') as Keymap
  } catch {
    return {}
  }
}
const saveKeymap = (keymap: Keymap) => {
  try {
    localStorage.setItem(keymapKey, JSON.stringify(keymap))
  } catch {
    // Private browsing. The changes last for this visit.
  }
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { title: 'Soundplan Composer' },
      { name: 'description', content: 'A tracker and studio for Soundplan scores.' },
    ],
    links: [
      { rel: 'stylesheet', href: styles },
      { rel: 'icon', type: 'image/svg+xml', href: site('icon.svg') },
    ],
  }),
  component: Root,
})

function Root() {
  return (
    <html lang="en-AU" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: appearanceBootScript() + ';' + lookBootScript }} />
        <HeadContent />
      </head>
      <body>
        <AppearanceProvider>
          <TooltipProvider>
            <KeymapProvider defaultKeymap={savedKeymap()} onKeymapChange={saveKeymap}>
              <ActionProvider>
                <PaletteProvider>
                  <Outlet />
                  <ConfirmHost />
                  <Toaster />
                </PaletteProvider>
              </ActionProvider>
            </KeymapProvider>
          </TooltipProvider>
        </AppearanceProvider>
        <Scripts />
      </body>
    </html>
  )
}
