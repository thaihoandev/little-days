import type { Repository } from './database.js';
import type { TimelineGrant } from '../../../packages/domain/journal.js';
export const grantSpace = (grant: TimelineGrant) => grant.spaceId || grant.timelineOwner;
export const journalKinds = ['journal', 'space-journal'] as const;
export function spaceField(driver: string, alias = 'r') {
  return `COALESCE(${driver === 'postgresql' ? `${alias}.payload::jsonb->>'spaceId'` : `json_extract(${alias}.payload,'$.spaceId')`},${alias}.owner)`;
}
export async function spaceOwner(db: Repository, id: string) {
  return (await db.owner('timeline-space', id)) || id;
}
