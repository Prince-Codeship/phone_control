import type { BufferedCameraFrame } from '../../types';

export interface InterpolatedFramePair {
  firstId: number;
  secondId: number;
  first: ImageData;
  second: ImageData;
  firstAt: number;
  secondAt: number;
  flowX: Float32Array;
  flowY: Float32Array;
  output: ImageData;
}

export async function decodeCameraFrame(frame: BufferedCameraFrame): Promise<ImageData> {
  const image = new Image();
  image.decoding = 'async';
  image.src = `data:image/jpeg;base64,${frame.dataBase64}`;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas image decoding is unavailable');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function makeLuma(image: ImageData, width: number, height: number): Uint8Array {
  const source = document.createElement('canvas');
  source.width = image.width;
  source.height = image.height;
  const sourceContext = source.getContext('2d', { willReadFrequently: true });
  if (!sourceContext) throw new Error('Canvas motion analysis is unavailable');
  sourceContext.putImageData(image, 0, 0);

  const scaled = document.createElement('canvas');
  scaled.width = width;
  scaled.height = height;
  const scaledContext = scaled.getContext('2d', { willReadFrequently: true });
  if (!scaledContext) throw new Error('Canvas motion analysis is unavailable');
  scaledContext.drawImage(source, 0, 0, width, height);
  const pixels = scaledContext.getImageData(0, 0, width, height).data;
  const luma = new Uint8Array(width * height);
  for (let pixel = 0, offset = 0; pixel < luma.length; pixel += 1, offset += 4) {
    luma[pixel] = (pixels[offset] * 77 + pixels[offset + 1] * 150 + pixels[offset + 2] * 29) >> 8;
  }
  return luma;
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)] ?? 0;
}

function estimateMotion(
  first: Uint8Array,
  second: Uint8Array,
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number
): { flowX: Float32Array; flowY: Float32Array } {
  const blockSize = 8;
  const searchRadius = 6;
  const columns = Math.ceil(width / blockSize);
  const rows = Math.ceil(height / blockSize);
  const rawX = new Float32Array(columns * rows);
  const rawY = new Float32Array(columns * rows);

  for (let blockY = 0; blockY < rows; blockY += 1) {
    for (let blockX = 0; blockX < columns; blockX += 1) {
      const originX = blockX * blockSize;
      const originY = blockY * blockSize;
      let bestCost = Number.POSITIVE_INFINITY;
      let bestMovement = Number.POSITIVE_INFINITY;
      let bestX = 0;
      let bestY = 0;

      for (let dy = -searchRadius; dy <= searchRadius; dy += 1) {
        for (let dx = -searchRadius; dx <= searchRadius; dx += 1) {
          let cost = 0;
          let samples = 0;
          for (let sampleY = 0; sampleY < blockSize; sampleY += 2) {
            const y = originY + sampleY;
            const otherY = y + dy;
            if (y >= height || otherY < 0 || otherY >= height) continue;
            for (let sampleX = 0; sampleX < blockSize; sampleX += 2) {
              const x = originX + sampleX;
              const otherX = x + dx;
              if (x >= width || otherX < 0 || otherX >= width) continue;
              cost += Math.abs(first[y * width + x] - second[otherY * width + otherX]);
              samples += 1;
            }
          }
          const meanCost = samples > 0 ? cost / samples : Number.POSITIVE_INFINITY;
          const movement = Math.abs(dx) + Math.abs(dy);
          if (meanCost < bestCost || (meanCost === bestCost && movement < bestMovement)) {
            bestCost = meanCost;
            bestMovement = movement;
            bestX = dx;
            bestY = dy;
          }
        }
      }

      const index = blockY * columns + blockX;
      rawX[index] = bestX;
      rawY[index] = bestY;
    }
  }

  const smoothX = new Float32Array(rawX.length);
  const smoothY = new Float32Array(rawY.length);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const neighborsX: number[] = [];
      const neighborsY: number[] = [];
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nearX = x + dx;
          const nearY = y + dy;
          if (nearX < 0 || nearX >= columns || nearY < 0 || nearY >= rows) continue;
          const index = nearY * columns + nearX;
          neighborsX.push(rawX[index]);
          neighborsY.push(rawY[index]);
        }
      }
      const index = y * columns + x;
      smoothX[index] = median(neighborsX);
      smoothY[index] = median(neighborsY);
    }
  }

  const flowX = new Float32Array(sourceWidth * sourceHeight);
  const flowY = new Float32Array(sourceWidth * sourceHeight);
  const scaleX = sourceWidth / width;
  const scaleY = sourceHeight / height;
  for (let y = 0; y < sourceHeight; y += 1) {
    const gridY = Math.max(0, Math.min(rows - 1, (y / scaleY + 0.5) / blockSize - 0.5));
    const y0 = Math.floor(gridY);
    const y1 = Math.min(rows - 1, y0 + 1);
    const fy = gridY - y0;
    for (let x = 0; x < sourceWidth; x += 1) {
      const gridX = Math.max(0, Math.min(columns - 1, (x / scaleX + 0.5) / blockSize - 0.5));
      const x0 = Math.floor(gridX);
      const x1 = Math.min(columns - 1, x0 + 1);
      const fx = gridX - x0;
      const topLeft = y0 * columns + x0;
      const topRight = y0 * columns + x1;
      const bottomLeft = y1 * columns + x0;
      const bottomRight = y1 * columns + x1;
      const index = y * sourceWidth + x;
      flowX[index] = (
        smoothX[topLeft] * (1 - fx) * (1 - fy) +
        smoothX[topRight] * fx * (1 - fy) +
        smoothX[bottomLeft] * (1 - fx) * fy +
        smoothX[bottomRight] * fx * fy
      ) * scaleX;
      flowY[index] = (
        smoothY[topLeft] * (1 - fx) * (1 - fy) +
        smoothY[topRight] * fx * (1 - fy) +
        smoothY[bottomLeft] * (1 - fx) * fy +
        smoothY[bottomRight] * fx * fy
      ) * scaleY;
    }
  }
  return { flowX, flowY };
}

export function createInterpolatedPair(
  first: ImageData,
  second: ImageData,
  firstId: number,
  secondId: number,
  firstAt: number,
  secondAt: number
): InterpolatedFramePair {
  const width = Math.min(160, first.width, second.width);
  const height = Math.max(1, Math.round(width * first.height / first.width));
  const firstLuma = makeLuma(first, width, height);
  const secondLuma = makeLuma(second, width, height);
  const motion = estimateMotion(firstLuma, secondLuma, width, height, first.width, first.height);
  return {
    firstId,
    secondId,
    first,
    second,
    firstAt,
    secondAt,
    ...motion,
    output: new ImageData(first.width, first.height),
  };
}

function sampleChannel(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  channel: number
): number {
  const clampedX = Math.max(0, Math.min(width - 1, x));
  const clampedY = Math.max(0, Math.min(height - 1, y));
  const x0 = Math.floor(clampedX);
  const y0 = Math.floor(clampedY);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = clampedX - x0;
  const fy = clampedY - y0;
  const top = data[(y0 * width + x0) * 4 + channel] * (1 - fx) + data[(y0 * width + x1) * 4 + channel] * fx;
  const bottom = data[(y1 * width + x0) * 4 + channel] * (1 - fx) + data[(y1 * width + x1) * 4 + channel] * fx;
  return top * (1 - fy) + bottom * fy;
}

export function drawInterpolatedFrame(pair: InterpolatedFramePair, context: CanvasRenderingContext2D, progress: number): void {
  const alpha = Math.max(0, Math.min(1, progress));
  const { first, second, output, flowX, flowY } = pair;
  const width = first.width;
  const height = first.height;
  const destination = output.data;
  const firstPixels = first.data;
  const secondPixels = second.data;

  if (alpha < 0.005 || alpha > 0.995) {
    context.putImageData(alpha < 0.5 ? first : second, 0, 0);
    return;
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      const motionX = flowX[pixel];
      const motionY = flowY[pixel];
      const firstX = x - alpha * motionX;
      const firstY = y - alpha * motionY;
      const secondX = x + (1 - alpha) * motionX;
      const secondY = y + (1 - alpha) * motionY;
      for (let channel = 0; channel < 3; channel += 1) {
        const firstValue = sampleChannel(firstPixels, width, height, firstX, firstY, channel);
        const secondValue = sampleChannel(secondPixels, width, height, secondX, secondY, channel);
        destination[offset + channel] = firstValue * (1 - alpha) + secondValue * alpha;
      }
      destination[offset + 3] = 255;
    }
  }
  context.putImageData(output, 0, 0);
}
