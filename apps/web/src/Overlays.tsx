import { thumbnailUrl, displayUrl } from './thumbnail.js';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Trash2, X, Maximize2 } from 'lucide-react';
import { PhotoDownload } from './PhotoDownload.js';
let locks = 0,
  previousOverflow = '';
export function useBodyScrollLock() {
  useEffect(() => {
    if (!locks++) {
      previousOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (!--locks) document.body.style.overflow = previousOverflow;
    };
  }, []);
}
function useDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  // Capture before React mounts an autoFocus child; showModal() alone can remember
  // that child instead of the real trigger, especially when it came from a menu.
  const returnFocus = useRef(
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  useBodyScrollLock();
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => {
      node.close();
      if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
    };
  }, []);
  return ref;
}
export function ConfirmDialog({
  title,
  description,
  onClose,
  onConfirm,
  confirmLabel = 'Xóa trang',
  busy = false,
}: {
  title: string;
  description: string;
  onClose: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
  busy?: boolean;
}) {
  const ref = useDialog();
  return (
    <dialog
      ref={ref}
      className="confirm-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="confirm-dialog-icon">
        <Trash2 size={24} />
      </div>
      <h2>{title}</h2>
      <p>{description}</p>
      <div className="confirm-dialog-actions">
        <button className="button quiet" autoFocus disabled={busy} onClick={onClose}>
          Giữ lại
        </button>
        <button className="button danger" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
export type LightboxMedia = {
  id: string;
  url: string;
  name: string;
  mediaType?: 'video';
  posterUrl?: string;
};
function LightboxImage({ url, name, active }: { url: string; name: string; active: boolean }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  return (
    <div
      className={'lightbox-image' + (active ? ' is-current' : '')}
      aria-hidden={!active}
      aria-busy={active && state === 'loading'}
    >
      {active && state === 'loading' && thumbnailUrl(url.replace(/\?preview=1$/, '')) !== url && (
        <img
          className="lightbox-placeholder"
          src={thumbnailUrl(url.replace(/\?preview=1$/, ''))}
          alt=""
        />
      )}
      <img
        src={url}
        alt={active ? name : ''}
        decoding="async"
        fetchPriority={active ? 'high' : 'low'}
        onLoad={() => setState('ready')}
        onError={() => setState('error')}
      />
      {active && state === 'loading' && (
        <p className="lightbox-loading" role="status">
          Đang mở ảnh…
        </p>
      )}
      {active && state === 'error' && (
        <p className="lightbox-loading" role="alert">
          Chưa mở được ảnh. Kiểm tra kết nối hoặc quyền xem.
        </p>
      )}
    </div>
  );
}
export function PhotoLightbox({
  photos,
  index,
  onIndex,
  onClose,
}: {
  photos: LightboxMedia[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const ref = useDialog(),
    photo = photos[index];
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const pause = () => {
      if (document.hidden) videoRef.current?.pause();
    };
    document.addEventListener('visibilitychange', pause);
    return () => document.removeEventListener('visibilitychange', pause);
  }, []);
  const [originalFor, setOriginalFor] = useState<string | null>(null);
  const original = !!photo && originalFor === photo.id + photo.url;
  if (!photo) return null;
  return (
    <dialog
      ref={ref}
      className="photo-lightbox"
      aria-label="Xem ảnh kỉ niệm"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLVideoElement) return;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          onIndex(Math.max(0, index - 1));
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          onIndex(Math.min(photos.length - 1, index + 1));
        }
      }}
    >
      <header>
        <span>
          {index + 1} / {photos.length}
        </span>
        <div className="lightbox-toolbar">
          {!photo.mediaType && displayUrl(photo.url) !== photo.url && (
            <button
              className="icon-button"
              aria-label={original ? 'Xem ảnh tối ưu' : 'Xem ảnh gốc'}
              aria-pressed={original}
              title="Ảnh gốc"
              onClick={() => setOriginalFor(original ? null : photo.id + photo.url)}
            >
              <Maximize2 size={18} />
            </button>
          )}
          <PhotoDownload url={photo.url} id={photo.id} video={photo.mediaType === 'video'} />
          <button className="icon-button" aria-label="Đóng ảnh" autoFocus onClick={onClose}>
            <X />
          </button>
        </div>
      </header>
      <div className="lightbox-stage">
        {photo.mediaType === 'video' ? (
          <video
            ref={videoRef}
            key={photo.id + photo.url}
            className="lightbox-video"
            src={photo.url}
            poster={photo.posterUrl}
            controls
            muted
            playsInline
            autoPlay
            preload="metadata"
          />
        ) : (
          photos
            .map((item, i) => ({ item, i }))
            .filter(
              ({ item, i }) =>
                item.mediaType !== 'video' &&
                (i === index ||
                  (!original && displayUrl(item.url) !== item.url && Math.abs(i - index) === 1)),
            )
            .map(({ item, i }) => (
              <LightboxImage
                key={item.id + item.url + (i === index && original ? ':original' : '')}
                url={i === index && original ? item.url : displayUrl(item.url)}
                name={item.name}
                active={i === index}
              />
            ))
        )}
        {
          <button
            disabled={index === 0}
            className="lightbox-side previous icon-button"
            aria-label="Ảnh trước"
            onClick={() => onIndex(index - 1)}
          >
            <ArrowLeft />
          </button>
        }
        {
          <button
            disabled={index === photos.length - 1}
            className="lightbox-side next icon-button"
            aria-label="Ảnh sau"
            onClick={() => onIndex(index + 1)}
          >
            <ArrowRight />
          </button>
        }
      </div>
      <footer className="lightbox-filmstrip" aria-label="Chọn khoảnh khắc">
        {photos
          .map((item, i) => ({ item, i }))
          .filter(({ i }) => Math.abs(i - index) <= 3)
          .map(({ item, i }) => (
            <button
              key={item.id + item.url}
              type="button"
              aria-label={'Xem khoảnh khắc ' + (i + 1)}
              aria-current={i === index ? 'true' : undefined}
              onClick={() => onIndex(i)}
            >
              <img src={item.posterUrl || thumbnailUrl(item.url)} alt="" loading="lazy" />
              {item.mediaType === 'video' && <span aria-hidden="true">▶</span>}
            </button>
          ))}
        <span className="lightbox-caption">
          Khoảnh khắc {index + 1} / {photos.length}
        </span>
      </footer>
    </dialog>
  );
}
