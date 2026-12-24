type PreparedImages = {
  fullPage: Blob;
  mrzStrip: Blob;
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

    const stripTop = Math.floor(fullCanvas.height * 0.54);
    const stripHeight = fullCanvas.height - stripTop;
    const scale = Math.min(2.2, 2200 / fullCanvas.width);
    const stripCanvas = document.createElement("canvas");
    stripCanvas.width = Math.max(1, Math.round(fullCanvas.width * scale));
    stripCanvas.height = Math.max(1, Math.round(stripHeight * scale));
    const stripContext = stripCanvas.getContext("2d", { alpha: false });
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
      stripCanvas.width,
      stripCanvas.height,
    );
    adaptiveThreshold(stripCanvas);
    const mrzStrip = await canvasToBlob(stripCanvas);

    return {
      fullPage,
      mrzStrip,
      fullPageDataUrl: await blobToDataUrl(fullPage),
      fullPageSize: { width: fullCanvas.width, height: fullCanvas.height },
    };
  } finally {
    loaded.close();
  }
}

export async function captureVideoFrame(video: HTMLVideoElement, rotation = 0) {
  if (!video.videoWidth || !video.videoHeight) throw new Error("摄像头画面尚未准备好");

  let source: CanvasImageSource = video;
  let sourceWidth = video.videoWidth;
  let sourceHeight = video.videoHeight;

  let bitmap: ImageBitmap | null = null;
  if ("createImageBitmap" in window) {
    bitmap = await createImageBitmap(video);
    source = bitmap;
    sourceWidth = bitmap.width;
    sourceHeight = bitmap.height;
  }

  try {
    const canvas = rotateToCanvas(source, sourceWidth, sourceHeight, rotation);
    return await canvasToBlob(canvas);
  } finally {
    bitmap?.close();
  }
}
