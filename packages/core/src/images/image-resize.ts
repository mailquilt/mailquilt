/** Maximum output width in pixels for resized email images. */
export const MAX_IMAGE_WIDTH = 1600;

/** Maximum output height in pixels for resized email images. */
export const MAX_IMAGE_HEIGHT = 4000;

/** Hard upper bound on any single image dimension before pixel decoding. */
export const MAX_IMAGE_DIMENSION = 10_000;

/** Hard upper bound on total pixel count before pixel decoding (decompression bomb guard). */
export const MAX_IMAGE_PIXELS = 25_000_000;

/** Default quality used when re-encoding JPEG uploads. */
export const JPEG_ENCODE_QUALITY = 82;

interface RgbaImage {
  readonly data: Uint8Array;
  readonly height: number;
  readonly width: number;
}

/** Validates image dimensions from headers before allocating pixel buffers. */
export const validateImageDimensions = (width: number, height: number) => {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return "Image has invalid or zero dimensions.";
  }

  if (width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION) {
    return `Image dimensions (${width}x${height}) exceed the maximum of ${MAX_IMAGE_DIMENSION} pixels per side.`;
  }

  if (width * height > MAX_IMAGE_PIXELS) {
    return `Image resolution (${width}x${height}) exceeds the maximum of ${MAX_IMAGE_PIXELS} pixels.`;
  }

  return null;
};

/** Computes aspect-ratio-preserving target dimensions within MAX_IMAGE_WIDTH x MAX_IMAGE_HEIGHT without upscaling. */
export const computeTargetDimensions = (width: number, height: number) => {
  if (width <= MAX_IMAGE_WIDTH && height <= MAX_IMAGE_HEIGHT) {
    return { height, resized: false, width };
  }

  const scale = Math.min(MAX_IMAGE_WIDTH / width, MAX_IMAGE_HEIGHT / height);

  return {
    height: Math.max(1, Math.min(MAX_IMAGE_HEIGHT, Math.round(height * scale))),
    resized: true,
    width: Math.max(1, Math.min(MAX_IMAGE_WIDTH, Math.round(width * scale))),
  };
};

const clampByte = (value: number) => {
  const rounded = Math.round(value);

  if (rounded <= 0) {
    return 0;
  }

  if (rounded >= 255) {
    return 255;
  }

  return rounded;
};

/**
 * Downscales an RGBA buffer using exact premultiplied-alpha area averaging so
 * downscaled images stay sharp without aliasing or dark transparency fringes.
 */
export const resizeRgba = (
  src: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
) => {
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return src;
  }

  const dst = new Uint8Array(dstWidth * dstHeight * 4);
  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  for (let dy = 0; dy < dstHeight; dy += 1) {
    const srcY0 = dy * scaleY;
    const srcY1 = (dy + 1) * scaleY;
    const syStart = Math.floor(srcY0);
    const syEnd = Math.min(srcHeight - 1, Math.ceil(srcY1) - 1);

    for (let dx = 0; dx < dstWidth; dx += 1) {
      const srcX0 = dx * scaleX;
      const srcX1 = (dx + 1) * scaleX;
      const sxStart = Math.floor(srcX0);
      const sxEnd = Math.min(srcWidth - 1, Math.ceil(srcX1) - 1);

      let redSum = 0;
      let greenSum = 0;
      let blueSum = 0;
      let alphaSum = 0;
      let weightSum = 0;

      for (let sy = syStart; sy <= syEnd; sy += 1) {
        const wy = Math.min(sy + 1, srcY1) - Math.max(sy, srcY0);
        const rowOffset = sy * srcWidth * 4;

        for (let sx = sxStart; sx <= sxEnd; sx += 1) {
          const wx = Math.min(sx + 1, srcX1) - Math.max(sx, srcX0);
          const weight = wx * wy;
          const idx = rowOffset + sx * 4;
          const alpha = src[idx + 3] ?? 0;
          const weightedAlpha = weight * alpha;

          redSum += (src[idx] ?? 0) * weightedAlpha;
          greenSum += (src[idx + 1] ?? 0) * weightedAlpha;
          blueSum += (src[idx + 2] ?? 0) * weightedAlpha;
          alphaSum += weightedAlpha;
          weightSum += weight;
        }
      }

      const dstIdx = (dy * dstWidth + dx) * 4;

      if (weightSum <= 0 || alphaSum <= 0) {
        dst[dstIdx] = 0;
        dst[dstIdx + 1] = 0;
        dst[dstIdx + 2] = 0;
        dst[dstIdx + 3] = 0;
        continue;
      }

      dst[dstIdx] = clampByte(redSum / alphaSum);
      dst[dstIdx + 1] = clampByte(greenSum / alphaSum);
      dst[dstIdx + 2] = clampByte(blueSum / alphaSum);
      dst[dstIdx + 3] = clampByte(alphaSum / weightSum);
    }
  }

  return dst;
};

const mapOrientedCoordinate = (
  x: number,
  y: number,
  width: number,
  height: number,
  orientation: number
) => {
  switch (orientation) {
    case 2: {
      return { dx: width - 1 - x, dy: y };
    }

    case 3: {
      return { dx: width - 1 - x, dy: height - 1 - y };
    }

    case 4: {
      return { dx: x, dy: height - 1 - y };
    }

    case 5: {
      return { dx: y, dy: x };
    }

    case 6: {
      return { dx: height - 1 - y, dy: x };
    }

    case 7: {
      return { dx: height - 1 - y, dy: width - 1 - x };
    }

    case 8: {
      return { dx: y, dy: width - 1 - x };
    }

    default: {
      return { dx: x, dy: y };
    }
  }
};

/** Applies EXIF Orientation tags (1-8) to RGBA pixels so images stay upright after EXIF stripping. */
export const applyExifOrientation = (image: RgbaImage, orientation: number) => {
  if (orientation < 2 || orientation > 8) {
    return image;
  }

  const swapsAxes = orientation >= 5;
  const dstWidth = swapsAxes ? image.height : image.width;
  const dstHeight = swapsAxes ? image.width : image.height;
  const dst = new Uint8Array(dstWidth * dstHeight * 4);

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const { dx, dy } = mapOrientedCoordinate(
        x,
        y,
        image.width,
        image.height,
        orientation
      );

      const srcIdx = (y * image.width + x) * 4;
      const dstIdx = (dy * dstWidth + dx) * 4;

      dst[dstIdx] = image.data[srcIdx] ?? 0;
      dst[dstIdx + 1] = image.data[srcIdx + 1] ?? 0;
      dst[dstIdx + 2] = image.data[srcIdx + 2] ?? 0;
      dst[dstIdx + 3] = image.data[srcIdx + 3] ?? 0;
    }
  }

  return { data: dst, height: dstHeight, width: dstWidth } satisfies RgbaImage;
};
