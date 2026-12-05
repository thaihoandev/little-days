import { z } from 'zod';
export const MAX_CLIP_BYTES = 20 * 1048576;
export const MAX_STORED_CLIP_BYTES = 6 * 1048576;
export const MAX_CLIP_SECONDS = 10;
export const journalClipSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(150),
  width: z.number().int().positive().max(720),
  height: z.number().int().positive().max(720),
  duration: z.number().positive().max(10.1),
  bytes: z.number().int().positive().max(MAX_STORED_CLIP_BYTES),
  posterBytes: z.number().int().positive(),
  url: z.string().max(1000),
  posterUrl: z.string().max(1000),
});
export type JournalClip = z.infer<typeof journalClipSchema>;
export const clipKeys = (id: string) =>
  [`clips/${z.uuid().parse(id)}.mp4`, `clips/${id}.webp`] as const;
export function journalClipKeys(entry: { clips?: JournalClip[] }) {
  return (entry.clips || []).flatMap((c) => [...clipKeys(c.id)]);
}
export function clipUrls(entryId: string, clip: JournalClip, base = 'journal'): JournalClip {
  return {
    ...clip,
    url: `/api/${base}/${entryId}/clips/${clip.id}`,
    posterUrl: `/api/${base}/${entryId}/clips/${clip.id}?poster=1`,
  };
}
