type Pending = { controller: AbortController; value: Promise<unknown>; users: number };

// Coalesce only unfinished reads. No private response is retained after settlement.
export class PendingGets {
  private pending = new Map<string, Pending>();
  clear() {
    // Existing consumers own their responses; a new actor/write cannot join them.
    this.pending.clear();
  }
  read<T>(
    key: string,
    load: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    let group = this.pending.get(key);
    if (!group || group.controller.signal.aborted) {
      const controller = new AbortController();
      group = {
        controller,
        users: 0,
        value: Promise.resolve().then(() => {
          controller.signal.throwIfAborted();
          return load(controller.signal);
        }),
      };
      if (this.pending.size < 64) this.pending.set(key, group);
    }
    const current = group;
    current.users++;
    return new Promise<T>((resolve, reject) => {
      let finished = false;
      const clean = () => {
        if (finished) return false;
        finished = true;
        signal?.removeEventListener('abort', abort);
        current.users--;
        if (current.users === 0) {
          if (this.pending.get(key) === current) this.pending.delete(key);
          current.controller.abort();
        }
        return true;
      };
      const abort = () => {
        if (clean()) reject(signal?.reason || new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      current.value.then(
        (value) => {
          if (clean()) resolve(structuredClone(value) as T);
        },
        (error) => {
          if (clean()) reject(error);
        },
      );
    });
  }
}
