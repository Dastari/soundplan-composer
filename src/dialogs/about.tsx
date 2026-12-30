import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { useEffect, useState } from 'react'
import dspNotice from 'soundplan/dsp/NOTICE?raw'
import { version as soundplanVersion } from '../../node_modules/soundplan/package.json'
import { version } from '../../package.json'
import digitsLicence from '~/assets/dseg/LICENSE.txt?url'
import { site } from '~/model/files'

interface Entry {
  file: string
  author: string
  licence: string
  source?: string
  licenceUrl?: string
  terms?: string
}
/** Who made each bundled sound, from the ledgers that ship with it. */
export function AboutDialog() {
  const [groups, setGroups] = useState<{ author: string; licence: string; url: string | undefined; count: number }[]>([])
  useEffect(() => {
    let live = true
    void Promise.all(['bank/ledger.json', 'demos/ledger.json'].map((p) => fetch(site(p)).then((r) => r.json() as Promise<Entry[]>))).then((lists) => {
      if (!live) return
      const map = Map.groupBy(lists.flat(), (e) => `${e.author}\n${e.licence}`)
      setGroups([...map.values()].map((list) => ({ author: list[0]!.author, licence: list[0]!.licence, url: list[0]!.licenceUrl ?? list[0]!.terms, count: list.length })).sort((a, b) => b.count - a.count))
    }, () => {})
    return () => void (live = false)
  }, [])
  return (
    <Dialog.Popup size="md">
      <Dialog.Header title="Samples and rights" />
      <Dialog.Body>
        <p className="device-note">Soundplan Composer {version} · Soundplan {soundplanVersion}</p>
        <table className="rights">
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">Files</th>
              <th scope="col">Terms</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.author + g.licence}>
                <td>{g.author}</td>
                <td>{g.count}</td>
                <td>
                  {g.url ? (
                    <a href={g.url} target="_blank" rel="noreferrer">
                      {g.licence}
                    </a>
                  ) : (
                    g.licence
                  )}
                </td>
              </tr>
            ))}
            <tr>
              <td>Soundplan scores and code</td>
              <td />
              <td>MIT</td>
            </tr>
            <tr>
              <td>VexFlow, for sheet music and tab</td>
              <td />
              <td>MIT</td>
            </tr>
            <tr>
              <td>Bravura and Academico, the music fonts</td>
              <td />
              <td>SIL OFL 1.1</td>
            </tr>
            <tr>
              <td>DSEG7 Classic by keshikan, the display digits</td>
              <td />
              <td>
                <a href={digitsLicence} target="_blank" rel="noreferrer">
                  SIL OFL 1.1
                </a>
              </td>
            </tr>
            <tr>
              <td>LAME, the MP3 encoder</td>
              <td />
              <td>LGPL 2.0</td>
            </tr>
            <tr>
              <td>libvorbis, the Ogg encoder</td>
              <td />
              <td>BSD</td>
            </tr>
          </tbody>
        </table>
        <details>
          <summary>NAM re-amping · MIT licence and credits</summary>
          <pre className="code">{dspNotice}</pre>
        </details>
        <p className="device-note">A bundle you export carries the ledger entry of every sample in it.</p>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Close render={<Button>Close</Button>} />
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
