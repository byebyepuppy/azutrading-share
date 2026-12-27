// Strips an HTML note (now possibly containing images from NoteEditor) down
// to a short plain-text preview for cramped display spots (hover tooltip,
// table cell) that can't render rich content.
export function stripHtmlToText(html: string, maxLen: number): string {
  const text = html
    .replace(/<img[^>]*>/gi, '[图片]')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > maxLen ? `${text.slice(0, maxLen)}…` : text
}
