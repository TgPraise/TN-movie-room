import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Maximize, Pause, Play, RotateCcw, RotateCw, Volume1, Volume2, VolumeX } from 'lucide-react'

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

export const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')
  return `${h ? h + ':' : ''}${m}:${String(s % 60).padStart(2, '0')}`
}

const SKIP = 10_000
const STEP = 0.05
const typing = (t) =>
  t instanceof HTMLElement && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range'))

/**
 * Shared player chrome: controls, keyboard shortcuts, toast, auto-hide.
 * Both the native and compatibility players plug in through `actions`:
 *   toggle(), seek(ms), skip(deltaMs), changeVolume(delta) -> volume,
 *   setVolume(v), toggleMute() -> muted, screenshot() -> Blob | dataURL | null
 *
 * Shortcuts: Space/K play-pause, ←/→ 10 s, ↑/↓ volume, M mute, F fullscreen, S screenshot.
 */
export default function PlayerUI({ children, ready = true, playing, time, dur, volume, muted, name, actions }) {
  const wrap = useRef(null)
  const live = useRef({})
  live.current = { ready, actions, time, name }
  const [flash, setFlash] = useState(null)
  const [idle, setIdle] = useState(false)
  const [scrub, setScrub] = useState(null)
  const flashT = useRef()
  const idleT = useRef()

  const say = useCallback((text) => {
    clearTimeout(flashT.current)
    setFlash({ text, id: Date.now() })
    flashT.current = setTimeout(() => setFlash(null), 900)
  }, [])

  const wake = useCallback(() => {
    setIdle(false)
    clearTimeout(idleT.current)
    idleT.current = setTimeout(() => setIdle(true), 2500)
  }, [])

  const run = useCallback(
    async (cmd) => {
      const { actions: a, ready, time, name } = live.current
      if (!ready) return
      wake()
      if (cmd === 'toggle') a.toggle()
      else if (cmd === 'fwd' || cmd === 'back') {
        a.skip(cmd === 'fwd' ? SKIP : -SKIP)
        say(cmd === 'fwd' ? '+10 s' : '−10 s')
      } else if (cmd === 'up' || cmd === 'down') {
        say(`Volume ${Math.round(a.changeVolume(cmd === 'up' ? STEP : -STEP) * 100)}%`)
      } else if (cmd === 'mute') say(a.toggleMute() ? 'Muted' : 'Sound on')
      else if (cmd === 'full') {
        document.fullscreenElement ? document.exitFullscreen() : wrap.current?.requestFullscreen()
      } else if (cmd === 'shot') {
        const out = await a.screenshot()
        if (!out) return say('Screenshot unavailable')
        const href = typeof out === 'string' ? out : URL.createObjectURL(out)
        const el = document.createElement('a')
        el.href = href
        el.download = `${name.replace(/\.[^.]+$/, '')} ${clock(time).replace(/:/g, '-')}.png`
        document.body.appendChild(el)
        el.click()
        el.remove()
        if (typeof out !== 'string') setTimeout(() => URL.revokeObjectURL(href), 10_000)
        say('Screenshot saved')
      }
    },
    [say, wake]
  )

  useEffect(() => {
    const keys = {
      ' ': 'toggle', k: 'toggle', ArrowRight: 'fwd', ArrowLeft: 'back',
      ArrowUp: 'up', ArrowDown: 'down', m: 'mute', f: 'full', s: 'shot',
    }
    const down = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      const cmd = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (!cmd) return
      e.preventDefault() // stops page scroll and Space re-clicking a focused button
      if (!e.repeat || cmd !== 'toggle') run(cmd)
    }
    const up = (e) => e.key === ' ' && !typing(e.target) && e.preventDefault()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      clearTimeout(flashT.current)
      clearTimeout(idleT.current)
    }
  }, [run])

  const commit = () => {
    if (scrub == null) return
    actions.seek(scrub)
    setScrub(null)
  }
  const hide = idle && playing
  const VolIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const btn = 'relative grid size-10 place-items-center rounded-full text-mist transition hover:bg-white/10 active:scale-90'

  return (
    <div
      ref={wrap}
      onMouseMove={wake}
      onTouchStart={wake}
      className={`relative h-full w-full overflow-hidden bg-black ${hide ? 'cursor-none' : ''}`}
    >
      <div className="h-full w-full" onClick={() => run('toggle')} onDoubleClick={() => run('full')}>
        {children}
      </div>

      {flash && (
        <div key={flash.id} className="animate-pop pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/65 px-5 py-3 text-sm font-semibold text-mist backdrop-blur">
          {flash.text}
        </div>
      )}

      {ready && (
        <div
          onPointerUp={(e) => e.target.closest?.('button')?.blur()}
          className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pb-3 pt-16 transition-opacity duration-300 ${
            hide ? 'pointer-events-none opacity-0' : 'opacity-100'
          }`}
        >
          <div className="flex items-center gap-3">
            <span className="w-12 text-right text-xs tabular-nums text-mist">{clock(scrub ?? time)}</span>
            <input
              type="range" min={0} max={dur || 1} step={250}
              value={scrub ?? Math.min(time, dur || 1)}
              onChange={(e) => setScrub(+e.target.value)}
              onPointerUp={commit} onKeyUp={commit}
              aria-label="Seek" className="h-1 flex-1 cursor-pointer accent-accent"
            />
            <span className="w-12 text-xs tabular-nums text-dim">{clock(dur)}</span>
          </div>

          <div className="mt-1 flex items-center gap-1">
            <button onClick={() => run('toggle')} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)" className={`${btn} bg-mist !text-ink-950 hover:!bg-white`}>
              {playing ? <Pause size={18} /> : <Play size={18} className="ml-0.5" />}
            </button>
            <button onClick={() => run('back')} aria-label="Back 10 seconds" title="Back 10 s (←)" className={btn}>
              <RotateCcw size={22} />
              <span className="absolute text-[8px] font-extrabold">10</span>
            </button>
            <button onClick={() => run('fwd')} aria-label="Forward 10 seconds" title="Forward 10 s (→)" className={btn}>
              <RotateCw size={22} />
              <span className="absolute text-[8px] font-extrabold">10</span>
            </button>

            <div className="group ml-1 flex items-center">
              <button onClick={() => run('mute')} aria-label="Mute" title="Mute (M)" className={btn}>
                <VolIcon size={20} />
              </button>
              <input
                type="range" min={0} max={1} step={0.01} value={muted ? 0 : volume}
                onChange={(e) => actions.setVolume(+e.target.value)}
                aria-label="Volume" className="hidden h-1 w-24 cursor-pointer accent-accent sm:block"
              />
            </div>

            <span className="flex-1" />
            <button onClick={() => run('shot')} aria-label="Screenshot" title="Screenshot (S)" className={btn}>
              <Camera size={20} />
            </button>
            <button onClick={() => run('full')} aria-label="Fullscreen" title="Fullscreen (F)" className={btn}>
              <Maximize size={20} />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
