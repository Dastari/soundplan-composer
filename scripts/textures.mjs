// Draws the metal of the hardware look: node scripts/textures.mjs. The result is checked in.
// Each file is a seamless tile of white and black at low opacity, so it lies over any colour.
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
const crc = (bytes) => (bytes.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc(body), body.length + 4)
  return out
}
/** Grey with alpha. A value above nothing is light, below it shade. */
function png(file, size, value, strength, levels) {
  const rows = Buffer.alloc(size * (size * 2 + 1))
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = Math.max(-1, Math.min(1, value[y * size + x]))
      const at = y * (size * 2 + 1) + 1 + x * 2
      // Few steps of opacity look the same and pack far smaller.
      const alpha = Math.round((Math.round(Math.abs(v) * levels) / levels) * strength * 255)
      rows[at] = v > 0 && alpha ? 255 : 0
      rows[at + 1] = alpha
    }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 4, 0, 0, 0], 8)
  writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]))
}
let seed = 7
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1
}
const noise = (size) => Float32Array.from({ length: size * size }, random)
/** A running mean along x or y that wraps round, so the tile has no seam. */
function smear(source, size, reach, along) {
  const out = new Float32Array(source.length)
  const at = along === 'x' ? (line, i) => line * size + (((i % size) + size) % size) : (line, i) => (((i % size) + size) % size) * size + line
  for (let line = 0; line < size; line++) {
    let sum = 0
    for (let i = -reach; i <= reach; i++) sum += source[at(line, i)]
    for (let i = 0; i < size; i++) {
      out[at(line, i)] = sum / (reach * 2 + 1)
      sum += source[at(line, i + reach + 1)] - source[at(line, i - reach)]
    }
  }
  return out
}
const even = (v) => {
  const spread = Math.sqrt(v.reduce((s, x) => s + x * x, 0) / v.length)
  return v.map((x) => x / spread / 2.6)
}

// Brushed metal: scratches of three lengths, each one pixel high.
{
  const size = 512
  const long = even(smear(smear(noise(size), size, 200, 'x'), size, 80, 'x'))
  const middle = even(smear(smear(noise(size), size, 90, 'x'), size, 30, 'x'))
  const short = even(smear(noise(size), size, 6, 'x'))
  png('src/assets/brushed.png', size, even(long.map((v, i) => v + middle[i] * 0.45 + short[i] * 0.16)), 0.11, 9)
}
// Powder coat: small bumps lit from above.
{
  const size = 256
  const bumps = smear(smear(noise(size), size, 1, 'x'), size, 1, 'y')
  const lit = bumps.map((v, i) => v - bumps[(i + size) % bumps.length])
  png('src/assets/grain.png', size, even(lit), 0.15, 8)
}
