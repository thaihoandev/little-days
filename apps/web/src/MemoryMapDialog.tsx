import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Compass, Footprints, MapPin, Search, X } from 'lucide-react';
import type { JournalEntry, MilestoneLocation } from '../../../packages/domain/journal.js';
import type { ProvinceInfo } from '../../../packages/domain/vietnam-provinces.js';
import { useBodyScrollLock } from './Overlays.js';
import { isMapLocation } from '../../../packages/domain/map-geography.js';
const VietnamFootprintMap = lazy(() =>
  import('./VietnamFootprintMap.js').then((module) => ({ default: module.VietnamFootprintMap })),
);

const MemoryMap = lazy(() => import('./MemoryMap.js'));

export function MemoryMapDialog({
  entries,
  selected,
  onOpen,
  onClose,
  onAddAtProvince,
}: {
  entries: JournalEntry[];
  selected?: MilestoneLocation | null;
  onOpen: (entry: JournalEntry) => void;
  onClose: () => void;
  onAddAtProvince?: (province: ProvinceInfo) => void;
}) {
  useBodyScrollLock();
  const dialog = useRef<HTMLDialogElement>(null);
  const [activeTab, setActiveTab] = useState<'footprint' | 'satellite'>('satellite');
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(selected);
  const [focusRevision, setFocusRevision] = useState(0);
  const located = entries.filter((e) => isMapLocation(e.location));
  const normalized = (text: string) =>
    text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .toLocaleLowerCase('vi');
  const visible = located.filter((e) =>
    normalized(e.title + ' ' + e.location?.label).includes(normalized(query.trim())),
  );

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="memory-map-dialog"
      aria-label="Bản đồ kỉ niệm"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="memory-map-header">
        <div>
          <h2>Bản đồ kỉ niệm</h2>
          <div className="map-dialog-tabs" role="tablist" aria-label="Chế độ bản đồ">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'satellite'}
              className={`map-tab-btn ${activeTab === 'satellite' ? 'active' : ''}`}
              onClick={() => setActiveTab('satellite')}
            >
              <Compass size={15} />
              Bản đồ địa điểm
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'footprint'}
              className={`map-tab-btn ${activeTab === 'footprint' ? 'active' : ''}`}
              onClick={() => setActiveTab('footprint')}
            >
              <Footprints size={15} />
              Dấu chân Việt Nam
            </button>
          </div>
        </div>
        <button className="icon-button" aria-label="Đóng bản đồ kỉ niệm" onClick={onClose}>
          <X />
        </button>
      </header>

      {activeTab === 'footprint' ? (
        <Suspense fallback={<p role="status">Đang mở bản đồ địa phương…</p>}>
          <VietnamFootprintMap
            entries={entries}
            onOpenEntry={onOpen}
            onAddAtProvince={onAddAtProvince}
          />
        </Suspense>
      ) : (
        <div className="memory-map-world">
          <Suspense fallback={<p>Đang mở bản đồ…</p>}>
            <MemoryMap
              entries={entries}
              selected={focused}
              focusRevision={focusRevision}
              onOpen={onOpen}
            />
          </Suspense>
          <aside className="world-map-places" aria-label="Địa điểm kỉ niệm trên thế giới">
            <header>
              <Compass size={18} />
              <strong>Đi qua cùng nhau</strong>
              <small>{located.length} dấu mốc · Toàn thế giới</small>
            </header>
            <label className="world-map-search">
              <Search size={16} />
              <input
                aria-label="Tìm kỉ niệm trên bản đồ"
                placeholder="Tìm trong các ghim đã lưu…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="world-map-place-list">
              {visible.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className="world-map-place"
                  onClick={() => {
                    setFocused(entry.location);
                    setFocusRevision((value) => value + 1);
                  }}
                >
                  <MapPin size={16} />
                  <span>
                    <strong>{entry.title}</strong>
                    <small>
                      {entry.location?.label || 'Địa điểm đã ghim'} · {entry.date}
                    </small>
                  </span>
                </button>
              ))}
              {!visible.length && (
                <p className="muted small">
                  {located.length
                    ? 'Không thấy ghim phù hợp.'
                    : 'Chọn một điểm trên bản đồ khi thêm dấu mốc. Tên địa điểm không tự tạo ghim.'}
                </p>
              )}
            </div>
          </aside>
        </div>
      )}
    </dialog>
  );
}
