export function responsiveImage(src: string, avatar = false, zoom = 1) {
  const match = /^\/api\/uploads\/([\w.-]+\.(?:png|jpe?g|webp))$/i.exec(src);
  if (!match) return { src };
  const widths = avatar ? [48, 96, 144] : [180, 224, 300, 360, 540];
  const url = (width: number) => `/api/image-variants/${width}/${match[1]}`;
  const scale = Number.isFinite(zoom) ? Math.min(3, Math.max(1, zoom)) : 1;
  return { ref: avatar ? undefined : revealImage, src: url(widths[0]), srcSet: widths.map(width => `${url(width)} ${width}w`).join(', '), sizes: avatar ? '26px' : `(max-width: 760px) ${112*scale}px, ${180*scale}px` };
}

// Attach after hydration so cached images and no-script readers keep the original image.
export function revealImage(image: HTMLImageElement | null) {
  if (!image || image.complete) return;
  image.classList.add('skeleton-shimmer');
  const finish = () => {
    image.removeEventListener('load', finish);
    image.removeEventListener('error', finish);
    image.classList.remove('skeleton-shimmer');
    if (image.naturalWidth && image.ownerDocument.documentElement.dataset.reducedMotion !== 'true') {
      image.animate?.([{opacity:0}, {opacity:1}], {duration:180, easing:'ease-out'});
    }
  };
  image.addEventListener('load', finish);
  image.addEventListener('error', finish);
}
