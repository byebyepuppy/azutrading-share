// Marker attribute on ImageLightbox's portaled overlay, so popups with
// outside-click-to-close logic can treat clicks inside it as "inside".
export const IMAGE_LIGHTBOX_ATTR = 'data-image-lightbox'

export function isInsideImageLightbox(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${IMAGE_LIGHTBOX_ATTR}]`) !== null
}
