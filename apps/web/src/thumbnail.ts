let supported = false;
let previews = false;
export function configureThumbnails(enabled: boolean, display = false) {
  supported = enabled;
  previews = display;
}
const photoPath =
  /^\/api\/(albums|journal|journal-history|journal-trash)\/[\w:-]+\/assets\/[\w-]+$/;
export function thumbnailUrl(url: string) {
  return supported && photoPath.test(url) ? url + '?thumbnail=1' : url;
}
export const displayUrl = (url: string) =>
  previews && photoPath.test(url) ? url + '?preview=1' : url;
