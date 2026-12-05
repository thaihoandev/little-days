import type { MediaStore } from './storage.js';
import { HttpException } from '@nestjs/common';
/** Bytes are not authorization. Call only after current access/existence checks. */
export class MediaBytes {
  private cache = new Map<string, { bytes: Buffer; until: number }>();
  private pending = new Map<string, Promise<Buffer>>();
  private active = 0;
  private waiting: (() => void)[] = [];
  constructor(
    private store: MediaStore,
    private limit = 8 * 1048576,
    private ttl = 2000,
    private maxRead = 20 * 1048576,
  ) {}
  async get(key: string): Promise<Buffer> {
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached.bytes;
    }
    this.cache.delete(key);
    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.pending.size >= 16) throw new HttpException('Media đang bận. Hãy thử lại.', 503);
    const work = this.read(key);
    this.pending.set(key, work);
    try {
      const bytes = await work;
      if (bytes.length <= this.limit) {
        this.cache.set(key, { bytes, until: Date.now() + this.ttl });
        let size = [...this.cache.values()].reduce((n, x) => n + x.bytes.length, 0);
        while (size > this.limit || this.cache.size > 32) {
          const oldest = this.cache.keys().next().value!;
          size -= this.cache.get(oldest)!.bytes.length;
          this.cache.delete(oldest);
        }
      }
      return bytes;
    } finally {
      this.pending.delete(key);
    }
  }
  private async read(key: string) {
    if (this.active >= 2) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await this.store.read(key, this.maxRead);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.active--;
    }
  }
}
