import { Button } from 'glass-ux/button'
import { useCommandPalette } from 'glass-ux/command-palette'
import { EmptyState } from 'glass-ux/empty-state'
import { PaneLayout } from 'glass-ux/pane-layout'
import { Select } from 'glass-ux/select'
import { Spinner } from 'glass-ux/spinner'
import { StatusBar } from 'glass-ux/status-bar'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { site } from '~/model/files'
import { findProblems } from '~/model/validate'
import { DialogHost } from '~/dialogs/host'
import { ActionRegistry } from './actions'
import { IconSearch, IconUpload, IconWarning } from './icons'
import { useMidiInput, useTypingKeys } from './keys'
import { StudioMenus } from './menus'
import { panel, WORKSPACES } from './panels'
import { boot, useSession } from './session'
import { edit, useStudio } from './store'
import { importFiles } from './transfer'
import { TransportBar } from './transport-bar'
import { useSpaceBar } from './space'
import { openWorkspace, setLayout, showPanel, useUi } from './ui-state'

function Title() {
  const title = useStudio((s) => s.doc.title)
  const [text, setText] = useState<string | null>(null)
  const done = () => {
    const next = text?.trim()
    setText(null)
    if (next && next !== title) edit('Rename project', (doc) => void (doc.title = next))
  }
  return (
    <input
      className="studio-title"
      aria-label="Project name"
      value={text ?? title}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          setText(null)
          requestAnimationFrame(() => (document.activeElement as HTMLElement | null)?.blur())
        }
      }}
    />
  )
}

function Workspaces() {
  const layout = useUi((s) => s.layout)
  const ids = Object.keys(WORKSPACES)
  // A layout somebody changed by hand matches none of them.
  const current = ids.find((id) => JSON.stringify(WORKSPACES[id]!.layout()) === JSON.stringify(layout))
  return (
    <>
      <div className="workspaces" role="group" aria-label="Workspace">
        {ids.map((id) => (
          <button key={id} type="button" aria-pressed={id === current} onClick={() => openWorkspace(id)}>
            {WORKSPACES[id]!.label}
          </button>
        ))}
      </div>
      <div className="workspaces-small">
        <Select
          {...{ size: 'sm', width: 'short', value: current ?? null, placeholder: 'Custom' }}
          aria-label="Workspace"
          options={ids.map((id) => ({ value: id, label: WORKSPACES[id]!.label }))}
          onValueChange={(id) => id && openWorkspace(id)}
        />
      </div>
    </>
  )
}

/**
 * A field applies what was typed when it loses focus, which the browser does after the press that moves on.
 * If that press picks another note or pad, the value would land there. So let the field finish first.
 */
function useFieldsCommitFirst() {
  useEffect(() => {
    const finish = (event: globalThis.PointerEvent) => {
      const field = document.activeElement
      if (!(field instanceof HTMLInputElement) || field.getAttribute('role') === 'combobox') return
      if (!(field.closest('.fa-control') ?? field).contains(event.target as Node)) field.blur()
    }
    document.addEventListener('pointerdown', finish, true)
    return () => document.removeEventListener('pointerdown', finish, true)
  }, [])
}

const LIMITERS = { oversampled: 'True-peak limiter', 'soft ceiling': 'Soft ceiling' } as const

function Status() {
  const doc = useStudio((s) => s.doc)
  const saved = useStudio((s) => s.saved)
  const saveError = useStudio((s) => s.saveError)
  const { loading, error, limiter, playing } = useTransport()
  const storage = useSession((s) => s.storage)
  const [load, setLoad] = useState(engine.load)
  const [problems, setProblems] = useState({ errors: 0, warnings: 0 })
  useEffect(() => {
    const timer = setInterval(() => setLoad(engine.load), 400)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => {
      const found = findProblems(doc)
      const errors = found.filter((p) => p.tone === 'danger').length
      setProblems({ errors, warnings: found.length - errors })
    }, 300)
    return () => clearTimeout(timer)
  }, [doc])
  const { errors, warnings } = problems
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  return (
    <StatusBar aria-label="Studio status" className="studio-status">
      <StatusBar.Start>
        <StatusBar.Group>
          {error ? (
            <StatusBar.Item tone="danger" onClick={() => showPanel('problems')}>
              {error}
            </StatusBar.Item>
          ) : (
            <StatusBar.Item tone={errors ? 'danger' : warnings ? 'warning' : 'success'} onClick={() => showPanel('problems')} aria-description="Show problems">
              {errors ? count(errors, 'error') : warnings ? count(warnings, 'warning') : 'No problems'}
            </StatusBar.Item>
          )}
        </StatusBar.Group>
        {loading && <StatusBar.Item>{`${loading.done} of ${loading.total} samples`}</StatusBar.Item>}
      </StatusBar.Start>
      <StatusBar.End>
        <StatusBar.Item giveWay={1}>{`${load.voices} ${load.voices === 1 ? 'voice' : 'voices'}`}</StatusBar.Item>
        <StatusBar.Item giveWay={2}>{`${load.megabytes.toFixed(0)}\u2009MB samples`}</StatusBar.Item>
        {load.dropped > 0 && playing && <StatusBar.Item tone="warning">{`${count(load.dropped, 'note')} dropped`}</StatusBar.Item>}
        {limiter && <StatusBar.Item giveWay={3}>{LIMITERS[limiter]}</StatusBar.Item>}
        <StatusBar.Item {...(saveError || !storage ? { tone: 'danger' as const } : {})}>
          {saveError ?? (!storage ? 'Browser storage is off' : saved === doc ? 'Saved' : saved ? 'Saving' : 'Not changed')}
        </StatusBar.Item>
      </StatusBar.End>
    </StatusBar>
  )
}

/** Drop a file anywhere. Panels that take a file themselves stop the event first. */
function useWindowDrop() {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return {
    over,
    handlers: {
      onDragEnter(e: DragEvent) {
        if (!files(e)) return
        depth.current++
        setOver(true)
      },
      onDragLeave(e: DragEvent) {
        if (!files(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (!depth.current) setOver(false)
      },
      onDragOver(e: DragEvent) {
        if (files(e)) e.preventDefault()
      },
      onDrop(e: DragEvent) {
        depth.current = 0
        setOver(false)
        if (!files(e) || e.defaultPrevented) return
        e.preventDefault()
        void importFiles([...e.dataTransfer.files])
      },
    },
  }
}

export function Studio() {
  const { ready, failed } = useSession()
  const { layout, visit } = useUi()
  const palette = useCommandPalette()
  const drop = useWindowDrop()
  const title = useStudio((s) => s.doc.title)
  useMidiInput()
  useTypingKeys()
  useSpaceBar()
  useFieldsCommitFirst()
  useEffect(() => void boot(), [])
  useEffect(() => {
    document.title = ready ? `${title} · Soundplan Composer` : 'Soundplan Composer'
  }, [ready, title])
  if (failed)
    return (
      <div className="studio-wait">
        <EmptyState icon={<IconWarning />} action={<Button onClick={() => (useSession.setState({ failed: null }), void boot())}>Try again</Button>}>
          {`The studio did not open. ${failed}.`}
        </EmptyState>
      </div>
    )
  if (!ready)
    return (
      <div className="studio-wait">
        <Spinner label="Opening the studio" />
      </div>
    )
  return (
    <div className="studio" {...drop.handlers}>
      <ActionRegistry />
      <header className="studio-top">
        <img src={site('icon.svg')} alt="" className="studio-mark" />
        <h1 className="sr-only">Soundplan Composer</h1>
        <div className="studio-menus">
          <StudioMenus />
        </div>
        <Title />
        <div className="studio-top-end">
          <Workspaces />
          <Button size="sm" variant="ghost" icon={<IconSearch />} aria-label="Find a command, project or demo" tooltip="Find a command, project or demo" shortcut="mod+k" onClick={palette.open} />
        </div>
      </header>
      <TransportBar />
      <main className="studio-main">
        <PaneLayout key={visit} panel={panel} layout={layout} onLayoutChange={setLayout} collapseBelow="48rem" />
      </main>
      <Status />
      {drop.over && (
        <div className="studio-drop" aria-hidden>
          <IconUpload size="lg" />
          <span>Songs, MIDI files, bundles or audio</span>
        </div>
      )}
      <DialogHost />
    </div>
  )
}
