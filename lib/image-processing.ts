type PreparedImages = {
  fullPage: Blob;
  fullPageGray: Blob;
  mrzGray: Blob;
  mrzBinary: Blob;
  mrzLines: Blob[];
  fullPageDataUrl: string;
  fullPageSize: { width: number; height: number };
};

function canvasToBlob(canvas: HTMLCanvasElement, quality = 0.92) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("图片处理失败，请重新拍摄"));
      },
      "image/jpeg",
      quality,
    );
  });
}

async function loadImage(blob: Blob) {
  if ("createImageBitmap" in window) {
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    return {
      source: bitmap as CanvasImageSource,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("无法读取这张图片"));
  });
  return {
    source: image as CanvasImageSource,
    width: image.naturalWidth,
    height: image.naturalHeight,
    close: () => URL.revokeObjectURL(url),
  };
}

function rotateToCanvas(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  rotation: number,
) {
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const swapped = normalizedRotation === 90 || normalizedRotation === 270;
  const rotatedWidth = swapped ? sourceHeight : sourceWidth;
  const rotatedHeight = swapped ? sourceWidth : sourceHeight;
  const scale = Math.min(1.8, 2400 / Math.max(rotatedWidth, rotatedHeight));
  const width = Math.max(1, Math.round(rotatedWidth * scale));
  const height = Math.max(1, Math.round(rotatedHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("当前浏览器不支持图片处理");

  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.translate(width / 2, height / 2);
  context.rotate((normalizedRotation * Math.PI) / 180);
  context.drawImage(
    source,
    (-sourceWidth * scale) / 2,
    (-sourceHeight * scale) / 2,
    sourceWidth * scale,
    sourceHeight * scale,
  );
  return canvas;
}

function adaptiveThreshold(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return;
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const gray = new Uint8Array(width * height);

  for (let index = 0, offset = 0; index < gray.length; index += 1, offset += 4) {
    gray[index] = Math.round(
      pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114,
    );
  }

  const integralWidth = width + 1;
  const integral = new Float64Array(integralWidth * (height + 1));
  const integralSquared = new Float64Array(integralWidth * (height + 1));

  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    let rowSquaredSum = 0;
    for (let x = 1; x <= width; x += 1) {
      const value = gray[(y - 1) * width + (x - 1)];
      rowSum += value;
      rowSquaredSum += value * value;
      const index = y * integralWidth + x;
      integral[index] = integral[index - integralWidth] + rowSum;
      integralSquared[index] = integralSquared[index - integralWidth] + rowSquaredSum;
    }
  }

  const radius = Math.max(12, Math.round(width / 110));
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      const count = (right - left) * (bottom - top);
      const sum =
        integral[bottom * integralWidth + right] -
        integral[top * integralWidth + right] -
        integral[bottom * integralWidth + left] +
        integral[top * integralWidth + left];
      const squaredSum =
        integralSquared[bottom * integralWidth + right] -
        integralSquared[top * integralWidth + right] -
        integralSquared[bottom * integralWidth + left] +
        integralSquared[top * integralWidth + left];
      const mean = sum / count;
      const variance = Math.max(0, squaredSum / count - mean * mean);
      const deviation = Math.sqrt(variance);
      const threshold = mean * (1 + 0.22 * (deviation / 128 - 1));
      const pixelIndex = y * width + x;
      const binary = gray[pixelIndex] < threshold * 0.96 ? 0 : 255;
      const offset = pixelIndex * 4;
      pixels[offset] = binary;
      pixels[offset + 1] = binary;
      pixels[offset + 2] = binary;
    }
  }

  context.putImageData(image, 0, 0);
}

function normalizeGrayscale(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return;
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const pixels = image.data;
  const histogram = new Uint32Array(256);

  for (let offset = 0; offset < pixels.length; offset += 4) {
    const gray = Math.round(
      pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114,
    );
    histogram[gray] += 1;
  }

  const pixelCount = canvas.width * canvas.height;
  const findPercentile = (fraction: number) => {
    const target = pixelCount * fraction;
    let accumulated = 0;
    for (let value = 0; value < histogram.length; value += 1) {
      accumulated += histogram[value];
      if (accumulated >= target) return value;
    }
    return 255;
  };
  const low = findPercentile(0.02);
  const high = Math.max(low + 24, findPercentile(0.98));

  for (let offset = 0; offset < pixels.length; offset += 4) {
    const gray = Math.round(
      pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114,
    );
    const normalized = Math.max(0, Math.min(255, Math.round(((gray - low) * 255) / (high - low))));
    pixels[offset] = normalized;
    pixels[offset + 1] = normalized;
    pixels[offset + 2] = normalized;
  }
  context.putImageData(image, 0, 0);
}

function rotateCanvasFlat(source: HTMLCanvasElement, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  const padding = Math.ceil(Math.max(source.width, source.height) * 0.06);
  const canvas = document.createElement("canvas");
  canvas.width = source.width + padding * 2;
  canvas.height = source.height + padding * 2;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return source;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(radians);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

async function extractMrzLineBlobs(source: HTMLCanvasElement) {
  const scale = Math.min(1, 900 / source.width);
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(source.width * scale));
  small.height = Math.max(1, Math.round(source.height * scale));
  const smallContext = small.getContext("2d", { alpha: false });
  if (!smallContext) return [];
  smallContext.drawImage(source, 0, 0, small.width, small.height);
  const { data, width, height } = smallContext.getImageData(0, 0, small.width, small.height);
  const rows: number[] = [];

  for (let y = 0; y < height; y += 1) {
    let ink = 0;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4] < 105) ink += 1;
    }
    rows.push(ink);
  }

  const smoothed = rows.map((_, index) => {
    const start = Math.max(0, index - 2);
    const end = Math.min(rows.length, index + 3);
    return rows.slice(start, end).reduce((sum, value) => sum + value, 0) / (end - start);
  });
  const active = smoothed.map((value) => value > width * 0.035 && value < width * 0.62);
  type Band = { start: number; end: number; peak: number; left: number; right: number };
  const bands: Band[] = [];
  let bandStart = -1;

  const finishBand = (end: number) => {
    const bandHeight = end - bandStart + 1;
    if (bandHeight < Math.max(5, height * 0.012) || bandHeight > height * 0.16) {
      bandStart = -1;
      return;
    }
    let left = width;
    let right = 0;
    for (let y = bandStart; y <= end; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (data[(y * width + x) * 4] < 105) {
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
      }
    }
    const coverage = (right - left) / width;
    if (coverage >= 0.58) {
      bands.push({
        start: bandStart,
        end,
        peak: Math.max(...smoothed.slice(bandStart, end + 1)),
        left,
        right,
      });
    }
    bandStart = -1;
  };

  for (let index = 0; index < active.length; index += 1) {
    if (active[index] && bandStart < 0) bandStart = index;
    if (bandStart >= 0 && (!active[index] || index === active.length - 1)) {
      finishBand(active[index] ? index : index - 1);
    }
  }

  const selected = bands
    .filter(
      (band) =>
        band.peak > width * 0.12 &&
        band.peak < width * 0.58 &&
        band.end < height * 0.94,
    )
    .slice(-2);
  if (selected.length !== 2) return [];

  const lineBlobs: Blob[] = [];
  for (const band of selected) {
    const verticalPadding = Math.max(
      5,
      Math.round((band.end - band.start + 1) * 0.34),
    );
    const horizontalPadding = Math.max(12, Math.round(width * 0.012));
    const sourceScale = source.width / width;
    const sourceHeightScale = source.height / height;
    const left = Math.max(0, Math.floor((band.left - horizontalPadding) * sourceScale));
    const right = Math.min(
      source.width,
      Math.ceil((band.right + horizontalPadding) * sourceScale),
    );
    const top = Math.max(
      0,
      Math.floor((band.start - verticalPadding) * sourceHeightScale),
    );
    const bottom = Math.min(
      source.height,
      Math.ceil((band.end + verticalPadding) * sourceHeightScale),
    );
    const crop = document.createElement("canvas");
    crop.width = Math.max(1, right - left);
    crop.height = Math.max(1, bottom - top);
    const cropContext = crop.getContext("2d", { alpha: false });
    if (!cropContext) return [];
    cropContext.drawImage(source, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);

    const output = document.createElement("canvas");
    const outputWidth = 2400;
    const outputHeight = Math.max(1, Math.round((crop.height / crop.width) * outputWidth));
    output.width = outputWidth;
    output.height = outputHeight;
    const outputContext = output.getContext("2d", { alpha: false });
    if (!outputContext) return [];
    outputContext.imageSmoothingEnabled = true;
    outputContext.imageSmoothingQuality = "high";
    outputContext.drawImage(crop, 0, 0, output.width, output.height);
    lineBlobs.push(await canvasToBlob(output, 0.96));
  }
  return lineBlobs;
}

async function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("无法生成图片预览"));
    reader.readAsDataURL(blob);
  });
}

export async function preparePassportImages(image: Blob, rotation = 0): Promise<PreparedImages> {
  const loaded = await loadImage(image);
  try {
    const fullCanvas = rotateToCanvas(loaded.source, loaded.width, loaded.height, rotation);
    const fullPage = await canvasToBlob(fullCanvas);
    const fullGrayCanvas = document.createElement("canvas");
    fullGrayCanvas.width = fullCanvas.width;
    fullGrayCanvas.height = fullCanvas.height;
    fullGrayCanvas.getContext("2d", { alpha: false })?.drawImage(fullCanvas, 0, 0);
    normalizeGrayscale(fullGrayCanvas);
    const fullPageGray = await canvasToBlob(fullGrayCanvas, 0.94);

    const stripTop = Math.floor(fullCanvas.height * 0.65);
    const stripHeight = fullCanvas.height - stripTop;
    const scale = Math.min(2.8, 2400 / fullCanvas.width);
    const rawGrayCanvas = document.createElement("canvas");
    rawGrayCanvas.width = Math.max(1, Math.round(fullCanvas.width * scale));
    rawGrayCanvas.height = Math.max(1, Math.round(stripHeight * scale));
    const stripContext = rawGrayCanvas.getContext("2d", { alpha: false });
    if (!stripContext) throw new Error("当前浏览器不支持图片处理");
    stripContext.imageSmoothingEnabled = true;
    stripContext.imageSmoothingQuality = "high";
    stripContext.drawImage(
      fullCanvas,
      0,
      stripTop,
      fullCanvas.width,
      stripHeight,
      0,
      0,
      rawGrayCanvas.width,
      rawGrayCanvas.height,
    );
    normalizeGrayscale(rawGrayCanvas);
    let grayCanvas = rawGrayCanvas;
    let mrzLines: Blob[] = [];
    const angleCandidates = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5];
    for (const angle of angleCandidates) {
      const candidateCanvas =
        angle === 0 ? rawGrayCanvas : rotateCanvasFlat(rawGrayCanvas, angle);
      const candidateLines = await extractMrzLineBlobs(candidateCanvas);
      if (candidateLines.length === 2) {
        grayCanvas = candidateCanvas;
        mrzLines = candidateLines;
        break;
      }
    }
    const mrzGray = await canvasToBlob(grayCanvas, 0.95);

    const binaryCanvas = document.createElement("canvas");
    binaryCanvas.width = grayCanvas.width;
    binaryCanvas.height = grayCanvas.height;
    binaryCanvas.getContext("2d", { alpha: false })?.drawImage(grayCanvas, 0, 0);
    adaptiveThreshold(binaryCanvas);
    const mrzBinary = await canvasToBlob(binaryCanvas, 0.95);

    return {
      fullPage,
      fullPageGray,
      mrzGray,
      mrzBinary,
      mrzLines,
      fullPageDataUrl: await blobToDataUrl(fullPage),
      fullPageSize: { width: fullCanvas.width, height: fullCanvas.height },
    };
  } finally {
    loaded.close();
  }
}

export async function rotateImageBlob(image: Blob, degrees: number) {
  const loaded = await loadImage(image);
  try {
    const radians = (degrees * Math.PI) / 180;
    const padding = Math.ceil(Math.max(loaded.width, loaded.height) * 0.05);
    const canvas = document.createElement("canvas");
    canvas.width = loaded.width + padding * 2;
    canvas.height = loaded.height + padding * 2;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("当前浏览器不支持图片处理");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(radians);
    context.drawImage(loaded.source, -loaded.width / 2, -loaded.height / 2);
    return canvasToBlob(canvas, 0.95);
  } finally {
    loaded.close();
  }
}

export async function cropImageForChineseName(
  image: Blob,
  region: { x: number; y: number; width: number; height: number },
) {
  const loaded = await loadImage(image);
  try {
    const left = Math.max(0, Math.floor(region.x));
    const top = Math.max(0, Math.floor(region.y));
    const width = Math.min(loaded.width - left, Math.ceil(region.width));
    const height = Math.min(loaded.height - top, Math.ceil(region.height));
    if (width < 8 || height < 8) return null;

    const crop = document.createElement("canvas");
    crop.width = width;
    crop.height = height;
    const cropContext = crop.getContext("2d", { alpha: false });
    if (!cropContext) return null;
    cropContext.drawImage(loaded.source, left, top, width, height, 0, 0, width, height);

    const scale = Math.min(10, Math.max(4, 1600 / Math.max(1, width)));
    const output = document.createElement("canvas");
    output.width = Math.max(1, Math.round(width * scale));
    output.height = Math.max(1, Math.round(height * scale));
    const outputContext = output.getContext("2d", { alpha: false });
    if (!outputContext) return null;
    outputContext.imageSmoothingEnabled = true;
    outputContext.imageSmoothingQuality = "high";
    outputContext.drawImage(crop, 0, 0, output.width, output.height);
    normalizeGrayscale(output);
    return {
      blob: await canvasToBlob(output, 0.97),
      width: output.width,
      height: output.height,
    };
  } finally {
    loaded.close();
  }
}

export async function captureVideoFrame(video: HTMLVideoElement, rotation = 0) {
  if (!video.videoWidth || !video.videoHeight) throw new Error("摄像头画面尚未准备好");

  const bounds = video.getBoundingClientRect();
  const elementRatio =
    bounds.width > 0 && bounds.height > 0 ? bounds.width / bounds.height : video.videoWidth / video.videoHeight;
  const sourceRatio = video.videoWidth / video.videoHeight;
  let visibleX = 0;
  let visibleY = 0;
  let visibleWidth = video.videoWidth;
  let visibleHeight = video.videoHeight;

  if (sourceRatio > elementRatio) {
    visibleWidth = video.videoHeight * elementRatio;
    visibleX = (video.videoWidth - visibleWidth) / 2;
  } else if (sourceRatio < elementRatio) {
    visibleHeight = video.videoWidth / elementRatio;
    visibleY = (video.videoHeight - visibleHeight) / 2;
  }

  // Match the on-screen passport guide so backgrounds do not pollute OCR.
  const cropX = visibleX + visibleWidth * 0.07;
  const cropY = visibleY + visibleHeight * 0.17;
  const cropWidth = visibleWidth * 0.86;
  const cropHeight = visibleHeight * 0.66;
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = Math.max(1, Math.round(cropWidth));
  cropCanvas.height = Math.max(1, Math.round(cropHeight));
  const cropContext = cropCanvas.getContext("2d", { alpha: false });
  if (!cropContext) throw new Error("当前浏览器不支持摄像头裁剪");
  cropContext.imageSmoothingEnabled = true;
  cropContext.imageSmoothingQuality = "high";
  cropContext.drawImage(
    video,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    0,
    0,
    cropCanvas.width,
    cropCanvas.height,
  );

  const rotatedCanvas = rotateToCanvas(cropCanvas, cropCanvas.width, cropCanvas.height, rotation);
  return canvasToBlob(rotatedCanvas);
}
