import { useEffect, useRef, useState } from 'react';
import { Play, Pause, Volume2, VolumeX, Expand } from 'lucide-react';
import type { JournalClip as Clip } from '../../../packages/domain/journal-clips.js';
import type { JournalEntry } from '../../../packages/domain/journal.js';

export function journalMedia(entry: JournalEntry) {
  return [
    ...entry.assets,
    ...(entry.clips || []).map((c) => ({ ...c, mediaType: 'video' as const })),
  ];
}

// Only the most recently visible clip may play. No persistent private-media cache.
let playing: HTMLVideoElement | null = null;
export function JournalClip({ clip, onOpen }: { clip: Clip; onOpen: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false),
    [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(true),
    [failed, setFailed] = useState(false);
  const manual = useRef(false);
  const userPaused = useRef(false);
  const resync = useRef(() => {});
  useEffect(() => {
    const video = ref.current!;
    let visible = false;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
        ?.saveData;
      const allowed =
        visible &&
        !userPaused.current &&
        !document.hidden &&
        !document.querySelector('dialog[open]') &&
        (manual.current || (!motion.matches && !saveData));
      if (!allowed) {
        video.pause();
        return;
      }
      if (video.getAttribute('src') !== clip.url) {
        setActive(true);
        return;
      }
      if (playing && playing !== video) playing.pause();
      playing = video;
      void video.play().catch(() => setPaused(true));
    };
    resync.current = sync;
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting && entry.intersectionRatio >= 0.6;
        sync();
      },
      { threshold: [0, 0.6] },
    );
    observer.observe(video);
    const dialogs = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            r.type === 'attributes' ||
            [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)].some(
              (n) => n instanceof Element && (n.matches('dialog') || n.querySelector('dialog')),
            ),
        )
      )
        sync();
    });
    dialogs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    document.addEventListener('visibilitychange', sync);
    const motionChanged = () => {
      manual.current = false;
      sync();
    };
    motion.addEventListener('change', motionChanged);
    return () => {
      observer.disconnect();
      dialogs.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion.removeEventListener('change', motionChanged);
      video.pause();
      if (playing === video) playing = null;
    };
  }, [clip.url]);
  useEffect(() => {
    if (active) resync.current();
  }, [active]);
  return (
    <div className="journal-clip">
      <video
        ref={ref}
        src={active ? clip.url : undefined}
        poster={clip.posterUrl}
        muted={muted}
        loop
        playsInline
        preload="none"
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onError={() => setFailed(true)}
        aria-label={'Clip ' + clip.name}
      />
      <span className="clip-duration">{Math.ceil(clip.duration)}s</span>
      {paused && (
        <button
          className="clip-play"
          type="button"
          aria-label={failed ? 'Thử phát lại clip' : 'Phát clip'}
          onClick={() => {
            manual.current = true;
            userPaused.current = false;
            setFailed(false);
            setActive(true);
            resync.current();
          }}
        >
          <Play size={22} fill="currentColor" />
        </button>
      )}
      <div className="clip-controls">
        <button
          type="button"
          aria-label={paused ? 'Tiếp tục phát clip' : 'Tạm dừng clip'}
          onClick={() => {
            if (!paused) {
              userPaused.current = true;
              ref.current?.pause();
            } else {
              manual.current = true;
              userPaused.current = false;
              setActive(true);
              resync.current();
            }
          }}
        >
          {paused ? <Play size={17} /> : <Pause size={17} />}
        </button>
        <button
          type="button"
          aria-label={muted ? 'Bật tiếng clip' : 'Tắt tiếng clip'}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <button type="button" aria-label="Mở clip" onClick={onOpen}>
          <Expand size={17} />
        </button>
      </div>
    </div>
  );
}
