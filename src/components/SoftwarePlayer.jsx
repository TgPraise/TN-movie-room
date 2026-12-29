import { useEffect, useRef, useState } from 'react'
import AVPlayer from '@libmedia/avplayer'
import { Loader2 } from 'lucide-react'
import PlayerUI, { clamp } from './PlayerUI'

// Compatibility player: demuxes the local File and decodes video/audio with
// WebCodecs when the browser supports the codec, or WebAssembly decoders
// (bundled in /public/libmedia) when it doesn't, e.g. HEVC, AC3, DTS, AVI, WMV.
// Same capability test the decoder library uses to choose its .wasm variant.
const ok = (b64) => WebAssembly.validate(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
const SIMD = ok('AGFzbQEAAAABBQFgAAF7AhIBA2VudgZtZW1vcnkCAwGAgAIDAgEACgoBCABBAP0ABAAL')
const ATOMIC = ok('AGFzbQEAAAABBgFgAX8BfwISAQNlbnYGbWVtb3J5AgMBgIACAwIBAAcJAQVsb2FkOAAACgoBCAAgAP4SAAAL')
const VARIANT = SIMD ? '-simd' : ATOMIC ? '-atomic' : ''
const CORE = ['decode/h264', 'decode/hevc', 'decode/aac', 'decode/ac3', 'decode/eac3', 'resample/resample']

// A missing decoder file makes the player wait forever with no error, so check up front.
async function missingDecoders(base) {
  const bad = []
  await Promise.all(
    CORE.map(async (name) => {
      const path = `${name}${VARIANT}.wasm`
      try {
        const r = await fetch(`${base}/${path}`, { headers: { Range: 'bytes=0-3' } })
        const head = new Uint8Array(await r.arrayBuffer()).slice(0, 4)
        if (!r.ok || head[1] !== 97 || head[2] !== 115 || head[3] !== 109) bad.push(`/libmedia/${path}`)
      } catch {
        bad.push(`/libmedia/${path}`)
      }
    })
  )
  return bad
}

const BUILD = 'cp-7' // shown while loading so you can tell which version is deployed

export default function SoftwarePlayer({ file }) {
  const box = useRef(null)
  const player = useRef(null)
  const timeRef = useRef(0)
  const durRef = useRef(0)
  const volRef = useRef(1)
  const mutedRef = useRef(false)
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [error, setError] = useState('')
  const [ui, setUi] = useState({ playing: false, time: 0, dur: 0, volume: 1, muted: false })
  const [attempt, setAttempt] = useState(0) // 0: hardware + WebCodecs, 1: pure software
  const [run, setRun] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [missing, setMissing] = useState([])
  const patch = (p) => setUi((u) => ({ ...u, ...p }))

  useEffect(() => {
    let dead = false
    let loaded = false
    let p
    let ro
    setStatus('loading')
    setError('')
    setMissing([])
    box.current?.replaceChildren()
    // Deferred so React StrictMode's immediate remount doesn't build two players.
    const t = setTimeout(async () => {
      try {
        const base = new URL(`${import.meta.env.BASE_URL}libmedia`, location.href).href.replace(/\/$/, '')
        const bad = await missingDecoders(base)
        if (dead) return
        if (bad.length) {
          setMissing(bad)
          setStatus('error')
          return
        }
        // On a retry, reset the shared decoder workers in case the previous attempt left one stuck.
        if (attempt > 0 || run > 0) {
          await Promise.race([AVPlayer.stopPipelines().catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
          if (dead) return
        }
        p = new AVPlayer({
          container: box.current,
          wasmBaseUrl: base,
          // Attempt 1 avoids GPU/WebCodecs paths in case one of them stalls on this machine.
          enableHardware: attempt === 0,
          enableWebCodecs: attempt === 0,
          enableWorker: true,
          enableAudioWorklet: true,
        })
        player.current = p
        p.on(AVPlayer.Events.TIME, (pts) => {
          if (dead) return
          timeRef.current = Number(pts)
          patch({ time: timeRef.current })
        })
        p.on(AVPlayer.Events.PLAYED, () => !dead && patch({ playing: true }))
        p.on(AVPlayer.Events.PAUSED, () => !dead && patch({ playing: false }))
        p.on(AVPlayer.Events.ENDED, () => !dead && patch({ playing: false }))
        p.on(AVPlayer.Events.ERROR, (e) => {
          if (dead) return
          if (!loaded && attempt === 0) return setAttempt(1)
          setError(e?.message || 'Playback failed')
          setStatus('error')
        })
        ro = new ResizeObserver(() => {
          const r = box.current?.getBoundingClientRect()
          if (r && r.width && r.height) p.resize(Math.round(r.width), Math.round(r.height))
        })
        ro.observe(box.current)

        await p.load(file)
        if (dead) return
        loaded = true
        durRef.current = Number(p.getDuration())
        patch({ dur: durRef.current })
        setStatus('ready')
        await p.play()
      } catch (e) {
        if (dead) return
        if (!loaded && attempt === 0) return setAttempt(1)
        setError(e?.message || 'This file could not be opened')
        setStatus('error')
      }
    }, 60)

    // If opening stalls, retry once in pure-software mode, then report instead of spinning forever.
    const giveUp = setTimeout(() => {
      if (dead || loaded) return
      if (attempt === 0) return setAttempt(1)
      setError('Opening this file took too long')
      setStatus('error')
    }, 15_000)
    const tick = setInterval(() => !dead && !loaded && setElapsed(Math.round((performance.now() - start) / 1000)), 1000)
    const start = performance.now()
    setElapsed(0)

    return () => {
      dead = true
      clearTimeout(t)
      clearTimeout(giveUp)
      clearInterval(tick)
      ro?.disconnect()
      try {
        Promise.resolve(p?.destroy()).catch(() => {})
      } catch {}
      player.current = null
    }
  }, [file, attempt, run])

  const actions = {
    toggle: () => (status === 'ready' ? (ui.playing ? player.current?.pause() : player.current?.play()) : undefined),
    seek: (ms) => {
      timeRef.current = ms
      patch({ time: ms })
      player.current?.seek(BigInt(Math.round(ms)))
    },
    skip: (d) => actions.seek(clamp(timeRef.current + d, 0, durRef.current)),
    setVolume: (v) => {
      volRef.current = v
      mutedRef.current = false
      player.current?.setVolume(v, true)
      patch({ volume: v, muted: false })
    },
    changeVolume: (d) => {
      const v = clamp(volRef.current + d, 0, 1)
      actions.setVolume(v)
      return v
    },
    toggleMute: () => {
      const m = !mutedRef.current
      mutedRef.current = m
      player.current?.setVolume(m ? 0 : volRef.current, true)
      patch({ muted: m })
      return m
    },
    screenshot: async () => {
      try {
        return player.current?.snapshot('png')
      } catch {
        return null
      }
    },
  }

  return (
    <PlayerUI {...ui} ready={status === 'ready'} name={file.name} actions={actions}>
      <div className="relative h-full w-full bg-black">
        <div ref={box} className="h-full w-full" />

        {status === 'loading' && (
          <div className="absolute inset-0 grid place-items-center text-sm text-dim">
            <div className="flex items-center gap-3">
              <Loader2 size={18} className="animate-spin" />
              {attempt === 0 ? 'Preparing compatibility player…' : 'Still working, trying software mode…'} {elapsed}s
              <span className="text-xs opacity-50">{BUILD}</span>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-x-4 top-1/2 mx-auto max-w-md -translate-y-1/2 rounded-2xl bg-ink-900 p-5 text-center text-sm leading-relaxed ring-1 ring-ink-700">
            {missing.length ? (
              <>
                <p className="font-semibold">The video decoder files aren’t on this website.</p>
                <p className="mt-1 break-words text-dim">
                  These return an error: {missing.join(', ')}. Add the <code>public/libmedia</code> folder from the project to your repo, then redeploy.
                </p>
              </>
            ) : (
              <>
                <p className="font-semibold">This file couldn’t be played in the browser.</p>
                <p className="mt-1 text-dim">{error} ({BUILD}). Use the download button in the file panel and open it in VLC.</p>
              </>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation()
                setAttempt(0)
                setRun((r) => r + 1)
              }}
              className="mt-4 rounded-full bg-mist px-5 py-2 text-xs font-semibold text-ink-950 transition hover:bg-white active:scale-95"
            >
              Try again
            </button>
          </div>
        )}

        {status === 'ready' && !self.crossOriginIsolated && (
          <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full bg-ink-900/85 px-4 py-2 text-xs text-dim ring-1 ring-ink-700 backdrop-blur">
            Single-thread decoding: HD/4K may stutter. Enable the site headers for smoother playback.
          </div>
        )}
      </div>
    </PlayerUI>
  )
}