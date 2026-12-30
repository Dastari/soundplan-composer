// Keep the audio versioned alongside the engine, outside the repository and song files.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const folder = join(root, 'public/bank')
const archive = 'soundplan-bank-0.21.0.tgz'
const sha = (data) => createHash('sha256').update(data).digest('hex')
const indexes = {
  'instruments.json': 'd98d4de2092e118098e77ecc8ee1f9872ff5447bed0a8961febf3c31dc49f5e4',
  'aliases.json': '588e6423fba0874affe27425078c60dd8cb696f106e8b6014993ca48c674a5fb',
  'ledger.json': '0e756f09f61a45dc6d8e1bab2e529296ec3816f1949921f4c6d4031db206ef9c',
}

async function download() {
  const url = 'https://github.com/Dastari/soundplan/releases/download/v0.21.0/' + archive
  const response = await fetch(url)
  if (!response.ok) throw Error('Cannot fetch ' + archive + ' (HTTP ' + response.status + ')')
  return Buffer.from(await response.arrayBuffer())
}

if (!existsSync(folder) || !readdirSync(folder).length) {
  const data = process.env.SOUNDPLAN_BANK_ARCHIVE ? readFileSync(process.env.SOUNDPLAN_BANK_ARCHIVE) : await download()
  if (sha(data) !== '1d46fbd0eee54c98c4d4e96fd1b2dd627de59fca4c3e7796e0ffa0db560d3fb9') throw Error('Wrong checksum for ' + archive)
  execFileSync('tar', ['-xzf', '-', '-C', join(root, 'public')], { input: data })
}

// Refuse a mixed or edited bank instead of deleting a developer's files.
const files = new Set(readdirSync(folder))
function verify(file, digest) {
  if (!files.delete(file) || sha(readFileSync(join(folder, file))) !== digest)
    throw Error('Unexpected or missing ' + file + '. Move public/bank aside and run pnpm bank again.')
}
for (const [file, digest] of Object.entries(indexes)) verify(file, digest)
const ledger = JSON.parse(readFileSync(join(folder, 'ledger.json'), 'utf8'))
for (const row of ledger) verify(row.file, row.sha256)
if (files.size) throw Error('Unlisted bank entries: ' + [...files].join(', '))
console.log('Soundplan 0.21.0 shared bank verified,', ledger.length, 'takes')
