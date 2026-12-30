/** Ask iOS to route the studio like a music player, including when the ringer is muted. */
export function requestPlaybackSession() {
  try {
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (session && session.type !== 'playback') session.type = 'playback'
  } catch {
    // Session selection is optional. Some hosts expose a read-only session.
  }
}

export const AUDIO_PAUSED = 'Audio paused. Tap Play or a key to retry.'

/** Call directly from the input event. A blocked resume can remain pending until another gesture. */
export async function resumePlayback(context: AudioContext, retryOnLift = false) {
  const running = () => context.state === 'running'
  if (running()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let lift: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(resolve, 3000)
      const attempt = (waitForLift: boolean) => {
        if (running()) return resolve()
        context.resume().then(
          () => { if (running() || !waitForLift) resolve() },
          (error: unknown) => {
            if (!(error instanceof DOMException && error.name === 'NotAllowedError')) reject(error)
            else if (!waitForLift) resolve()
          },
        )
      }
      // Touch input can grant activation on pointerup. Try immediately for low latency
      // and retry on the lift if the initial request was blocked or left pending.
      if (retryOnLift && typeof window !== 'undefined') {
        lift = () => attempt(false)
        window.addEventListener('pointerup', lift, { once: true, capture: true })
      }
      attempt(!!lift)
    })
  } finally {
    clearTimeout(timer)
    if (lift) window.removeEventListener('pointerup', lift, true)
  }
  if (!running()) throw Error(AUDIO_PAUSED)
}
