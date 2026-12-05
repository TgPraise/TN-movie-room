import { useRef, useState } from 'react'
import PlayerUI, { clamp } from './PlayerUI'

// Browser-native playback (hardware decoded) with our own controls.
export default function NativePlayer({ url, file, onFail }) {
  const ref = useRef(null)
  const [s, setS] = useState({ playing: false, time: 0, dur: 0, volume: 1, muted: false })

  const sync = () => {
    const v = ref.current
    if (!v) return
    setS({ playing: !v.paused && !v.ended, time: v.currentTime * 1000, dur: (v.duration || 0) * 1000, volume: v.volume, muted: v.muted })
  }

  // A black picture with working sound means the video codec isn't supported.
  const checkFrames = (e) => {
    const v = e.currentTarget
    setTimeout(() => {
      const q = v.getVideoPlaybackQuality?.()
      if (!v.paused && q && q.totalVideoFrames === 0) onFail()
    }, 1500)
  }

  const actions = {
    toggle: () => { const v = ref.current; v.paused ? v.play() : v.pause() },
    seek: (ms) => { ref.current.currentTime = ms / 1000 },
    skip: (d) => { const v = ref.current; v.currentTime = clamp(v.currentTime + d / 1000, 0, v.duration || 0) },
    setVolume: (x) => { const v = ref.current; v.muted = false; v.volume = clamp(x, 0, 1) },
    changeVolume: (d) => { const v = ref.current; v.muted = false; v.volume = clamp(v.volume + d, 0, 1); return v.volume },
    toggleMute: () => { const v = ref.current; v.muted = !v.muted; return v.muted },
    screenshot: async () => {
      const v = ref.current
      if (!v.videoWidth) return null
      const c = document.createElement('canvas')
      c.width = v.videoWidth
      c.height = v.videoHeight
      c.getContext('2d').drawImage(v, 0, 0)
      return new Promise((res) => c.toBlob(res, 'image/png'))
    },
  }

  return (
    <PlayerUI {...s} name={file.name} actions={actions}>
      <video
        ref={ref}
        src={url}
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => (e.currentTarget.videoWidth === 0 ? onFail() : sync())}
        onPlaying={checkFrames}
        onPlay={sync} onPause={sync} onEnded={sync} onSeeked={sync}
        onTimeUpdate={sync} onDurationChange={sync} onVolumeChange={sync}
        onError={onFail}
        className="h-full w-full bg-black object-contain"
      />
    </PlayerUI>
  )
}
