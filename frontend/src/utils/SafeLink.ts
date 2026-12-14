/**
 * The URL of a source link if its scheme is safe to open, else undefined.
 * Source links come from tools and knowledge bases, not from the app.
 */
export const safeHref = (url: string | undefined): string | undefined => {
  if (!url) {return undefined;}
  try {
    const { protocol } = new URL(url);
    return ['http:', 'https:', 'mailto:'].includes(protocol) ? url : undefined;
  } catch {
    return undefined;
  }
};
