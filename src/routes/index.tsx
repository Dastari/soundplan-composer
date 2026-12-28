import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'
import { Spinner } from 'glass-ux/spinner'

// The studio needs Web Audio, IndexedDB and canvas, so all of it loads in the browser.
const Studio = lazy(() => import('~/studio/shell').then((m) => ({ default: m.Studio })))

export const Route = createFileRoute('/')({
  ssr: false,
  component: () => (
    <Suspense
      fallback={
        <div className="studio-wait">
          <Spinner label="Opening the studio" />
        </div>
      }
    >
      <Studio />
    </Suspense>
  ),
})
