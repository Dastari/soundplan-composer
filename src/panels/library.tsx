import { Button } from 'glass-ux/button'
import { confirm } from 'glass-ux/alert-dialog'
import { EmptyState } from 'glass-ux/empty-state'
import { SearchField } from 'glass-ux/input'
import { Tabs } from 'glass-ux/tabs'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { SongChannel } from 'soundplan'
import { engine } from '~/audio/engine'
import { assetList, bankInstruments, secondsOf, useAssetVersion, type DemoInfo } from '~/model/files'
import { soundName } from '~/model/song'
import { PATCH_NAMES, soundGroups } from '~/model/sounds'
import { addChannel, addClip, editChannel } from '~/studio/commands'
import { IconFileAudio, IconFilePlus, IconMusic, IconPlay, IconPlus, IconStop, IconTrash, IconUpload } from '~/studio/icons'
import { openDemo, openProject, removeAsset, removeProject, useSession } from '~/studio/session'
import { useStudio } from '~/studio/store'
import { importFiles } from '~/studio/transfer'
import { ACTIONS, pickFiles } from '~/studio/actions'

const length = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** One line of the browser. Its buttons show on hover and on focus, and never move the text. */
function Row({ title, meta, icon, selected, onOpen, actions, label }: { title: string; meta?: ReactNode; icon?: ReactNode; selected?: boolean; onOpen: () => void; actions?: ReactNode; label?: string }) {
  return (
    <li className="browser-row" data-selected={selected || undefined}>
      <button type="button" onClick={onOpen} {...(label ? { 'aria-label': label } : {})} {...(selected ? { 'aria-current': true } : {})}>
        {icon}
        <span className="browser-title">{title}</span>
        <span className="browser-meta">{meta}</span>
      </button>
      {actions && <span className="browser-actions">{actions}</span>}
    </li>
  )
}
function List({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="browser-group">
      <h3>{title}</h3>
      <ul>{children}</ul>
    </section>
  )
}
/** Up and Down walk the visible rows, as in a file browser. */
function walk(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.browser-row > button')]
  const at = rows.indexOf(document.activeElement?.closest('.browser-row')?.querySelector('button') as HTMLButtonElement)
  rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus()
  e.preventDefault()
  e.stopPropagation()
}

const matches = (text: string, query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.toLowerCase().includes(word))

export function LibraryPanel() {
  const [tab, setTab] = useState('demos')
  const [query, setQuery] = useState('')
  const placeholders: Record<string, string> = { demos: 'Find a demo', projects: 'Find a project', sounds: 'Find a sound', files: 'Find a file' }
  return (
    <Tabs.Root value={tab} onValueChange={(v) => setTab(v)} className="studio-panel library">
      <Tabs.List
        aria-label="Library"
        items={[
          { value: 'demos', label: 'Demos' },
          { value: 'projects', label: 'Projects' },
          { value: 'sounds', label: 'Sounds' },
          { value: 'files', label: 'Audio' },
        ]}
      />
      <div className="library-search">
        <SearchField {...{ size: 'sm', width: 'full', placeholder: placeholders[tab]!, value: query }} aria-label={placeholders[tab]!} onValueChange={setQuery} />
      </div>
      <Tabs.Panel value="demos" className="studio-scroll" onKeyDown={walk}>
        <Demos query={query} />
      </Tabs.Panel>
      <Tabs.Panel value="projects" className="studio-scroll" onKeyDown={walk}>
        <Projects query={query} />
      </Tabs.Panel>
      <Tabs.Panel value="sounds" className="studio-scroll" onKeyDown={walk}>
        <Sounds query={query} />
      </Tabs.Panel>
      <Tabs.Panel value="files" className="studio-scroll" onKeyDown={walk}>
        <Files query={query} />
      </Tabs.Panel>
    </Tabs.Root>
  )
}

function Demos({ query }: { query: string }) {
  const demos = useSession((s) => s.demos)
  const origin = useStudio((s) => s.origin)
  const found = demos.filter((d) => matches(`${d.title} ${d.group} ${d.source}`, query))
  const groups = Map.groupBy(found, (d: DemoInfo) => d.group)
  if (!found.length) return <EmptyState icon={<IconMusic />}>No demo matches.</EmptyState>
  return [...groups].map(([group, list]) => (
    <List key={group} title={group}>
      {list.map((d) => (
        <Row
          key={d.id}
          title={d.title}
          label={`${d.title}, ${d.source}, ${Math.round(d.bpm)} BPM, ${length(d.seconds)}`}
          meta={`${d.layers && !d.notes ? 'audio ' : ''}${length(d.seconds)}`}
          selected={origin === d.id}
          onOpen={() => void openDemo(d.id)}
        />
      ))}
    </List>
  ))
}

function Projects({ query }: { query: string }) {
  const projects = useSession((s) => s.projects)
  const id = useStudio((s) => s.id)
  const found = projects.filter((p) => matches(p.title, query))
  if (!found.length)
    return (
      <EmptyState icon={<IconFilePlus />} action={<Button size="sm" onClick={() => void ACTIONS['file.new']!.run()}>New project</Button>}>
        {projects.length ? 'No project matches.' : 'A song you change is kept here, in this browser.'}
      </EmptyState>
    )
  const remove = async (p: (typeof found)[number]) => {
    if (await confirm({ title: `Delete ${p.title}?`, description: 'This cannot be undone.', confirmLabel: 'Delete project', tone: 'danger' })) await removeProject(p.id)
  }
  return (
    <List title="In this browser">
      {found.map((p) => (
        <Row
          key={p.id}
          title={p.title}
          meta={when.format(p.updated)}
          selected={p.id === id}
          onOpen={() => void openProject(p.id)}
          actions={
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete project' }} aria-label={`Delete ${p.title}`} {...(p.id === id ? { disabledReason: 'This project is open' } : {})} onClick={() => void remove(p)} />
          }
        />
      ))}
    </List>
  )
}

function Sounds({ query }: { query: string }) {
  const own = useStudio((s) => s.doc.instruments)
  const channel = useStudio((s) => s.doc.song.channels[s.channel])
  const groups = soundGroups(own)
  const middle = (name: string) => {
    const zones = engine.instrument(name)?.zones ?? bankInstruments[name]?.zones ?? []
    const roots = zones.map((z) => z.root).sort((a, b) => a - b)
    return roots[roots.length >> 1] ?? 60
  }
  const hear = (sound: Pick<SongChannel, 'sample' | 'patch'>, midi: number) => void engine.tap({ ...sound, vol: 0.8, pan: 0, patterns: [] }, midi, 0.8, 0.9)
  const tools = (label: string, play: () => void, add: () => void) => (
    <>
      <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlay />, tooltip: 'Hear it' }} aria-label={`Hear ${label}`} onClick={play} />
      <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus />, tooltip: 'Add a channel' }} aria-label={`Add a ${label} channel`} onClick={add} />
    </>
  )
  return (
    <>
      {groups.map(([label, list]) => {
        const found = list.filter((n) => matches(`${soundName(n)} ${n} ${label}`, query))
        return (
          found.length > 0 && (
            <List key={label} title={label}>
              {found.map((n) => (
                <Row
                  key={n}
                  title={soundName(n)}
                  meta={engine.instrument(n)?.zones?.length ?? bankInstruments[bankInstruments[n]?.alias ?? n]?.zones?.length}
                  selected={channel?.sample === n}
                  onOpen={() => {
                    if (channel) editChannel('Change sound', (c) => void (c.sample = n))
                    else addChannel({ sample: n })
                    hear({ sample: n, patch: 'strings' }, middle(n))
                  }}
                  actions={tools(soundName(n), () => hear({ sample: n, patch: 'strings' }, middle(n)), () => addChannel({ sample: n }))}
                />
              ))}
            </List>
          )
        )
      })}
      <List title="Synths">
        {PATCH_NAMES.filter((p) => matches(`${soundName(p)} synth`, query)).map((p) => (
          <Row
            key={p}
            title={soundName(p)}
            selected={!!channel && !channel.sample && channel.patch === p}
            onOpen={() => {
              if (channel)
                editChannel('Change sound', (c) => {
                  delete c.sample
                  c.patch = p
                })
              else addChannel({ patch: p })
              hear({ patch: p }, 60)
            }}
            actions={tools(soundName(p), () => hear({ patch: p }, 60), () => addChannel({ patch: p }))}
          />
        ))}
      </List>
    </>
  )
}

function Files({ query }: { query: string }) {
  useAssetVersion()
  const song = useStudio((s) => s.doc.song)
  const [playing, setPlaying] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => (clearTimeout(timer.current), engine.stopFile()), [])
  const play = async (file: string) => {
    clearTimeout(timer.current)
    if (playing === file) {
      engine.stopFile()
      return setPlaying(null)
    }
    setPlaying(file)
    const buffer = await engine.playFile(file)
    timer.current = setTimeout(() => setPlaying(null), buffer.duration * 1000)
  }
  const own = assetList().filter((a) => matches(a.name, query))
  const used = [...new Set((song.recording ?? []).flatMap((l) => l.clips.flatMap((c) => [c.file, ...(c.takes ?? []).map((t) => t.file)])))].filter((f) => matches(f, query) && !own.some((a) => a.file === f))
  const bring = async () => void importFiles(await pickFiles('audio/*'))
  const tools = (file: string, name: string, more?: ReactNode) => (
    <>
      <Button {...{ size: 'sm', variant: 'ghost', icon: playing === file ? <IconStop /> : <IconPlay />, tooltip: playing === file ? 'Stop' : 'Hear it' }} aria-label={`${playing === file ? 'Stop' : 'Hear'} ${name}`} onClick={() => void play(file)} />
      <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus />, tooltip: 'Add as a recorded layer' }} aria-label={`Add ${name} as a recorded layer`} onClick={() => addClip(file, secondsOf(file) ?? 1)} />
      {more}
    </>
  )
  const remove = async (file: string, name: string) => {
    if (!(await confirm({ title: `Delete ${name}?`, description: 'Projects that use it lose this audio.', confirmLabel: 'Delete audio', tone: 'danger' }))) return
    if (playing === file) setPlaying(null)
    await removeAsset(file)
  }
  if (!own.length && !used.length)
    return (
      <EmptyState icon={<IconFileAudio />} action={<Button size="sm" icon={<IconUpload />} onClick={() => void bring()}>Import audio</Button>}>
        {query ? 'No file matches.' : 'Drop recordings or samples anywhere in the studio.'}
      </EmptyState>
    )
  return (
    <>
      <List title="Imported">
        {own.map((a) => (
          <Row
            key={a.file}
            title={a.name}
            meta={length(a.seconds)}
            onOpen={() => void play(a.file)}
            actions={tools(a.file, a.name, <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete' }} aria-label={`Delete ${a.name}`} onClick={() => void remove(a.file, a.name)} />)}
          />
        ))}
        <li className="browser-import">
          <Button size="sm" variant="ghost" icon={<IconUpload />} onClick={() => void bring()}>
            Import audio
          </Button>
        </li>
      </List>
      {used.length > 0 && (
        <List title="In this song">
          {used.map((file) => (
            <Row key={file} title={file.replace(/\.[^.]+$/, '')} meta={secondsOf(file) === undefined ? '' : length(secondsOf(file)!)} onOpen={() => void play(file)} actions={tools(file, file)} />
          ))}
        </List>
      )}
    </>
  )
}
