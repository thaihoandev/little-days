import type { MilestoneLocation } from './journal.js';
export function isMapLocation(
  value: MilestoneLocation | null | undefined,
): value is MilestoneLocation {
  return (
    !!value &&
    Number.isFinite(value.latitude) &&
    Math.abs(value.latitude) <= 85 &&
    Number.isFinite(value.longitude) &&
    Math.abs(value.longitude) <= 180
  );
}
export const longitudeNear = (longitude: number, center: number) =>
  longitude + 360 * Math.round((center - longitude) / 360);
// Use the shortest longitude arc, so Fiji/Samoa are neighbours rather than a world apart.
export function mapCoordinates(locations: MilestoneLocation[]): [number, number][] {
  const valid = locations.filter(isMapLocation);
  if (!valid.length) return [];
  const sorted = valid.map((p) => p.longitude).sort((a, b) => a - b);
  let gap = -1,
    start = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const next = sorted[(i + 1) % sorted.length] + (i === sorted.length - 1 ? 360 : 0);
    if (next - sorted[i] > gap) {
      gap = next - sorted[i];
      start = next % 360;
      if (start > 180) start -= 360;
    }
  }
  let points = valid.map(
    (p) => [p.latitude, p.longitude < start ? p.longitude + 360 : p.longitude] as [number, number],
  );
  const middle = (Math.min(...points.map((p) => p[1])) + Math.max(...points.map((p) => p[1]))) / 2;
  const shift = 360 * Math.floor((middle + 180) / 360);
  points = points.map(([lat, lng]) => [lat, lng - shift]);
  return points;
}
