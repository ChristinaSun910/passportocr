type PaddleLine = {
  text: string;
  confidence: number;
  box: { x: number; y: number; width: number; height: number };
};

type PaddleService = {
  recognize: (
    image: ArrayBuffer,
    options?: {
      strategy?: "per-line" | "per-box" | "cross-line";
      minimumConfidence?: number;
      spaceRecovery?: boolean;
      noCache?: boolean;
    },
  ) => Promise<{ text: string; confidence: number; lines: PaddleLine[][] }>;
  recognizeBoxes: (
    image: ArrayBuffer,
    boxes: Array<PaddleLine["box"]>,
  ) => Promise<PaddleLine[]>;
};

let paddleServicePromise: Promise<PaddleService> | null = null;

async function getPaddleService() {
  if (!paddleServicePromise) {
    paddleServicePromise = (async () => {
      const [ort, paddle] = await Promise.all([
        import("onnxruntime-web"),
        import("ppu-paddle-ocr/web"),
      ]);

      // Keep OCR runtime, models, and WASM on the same origin as the app.
      ort.env.wasm.wasmPaths = "/ort/";
      ort.env.wasm.numThreads = 1;

      const service = new paddle.PaddleOcrService({
        model: {
          detection: "/ppocrv5/detection/PP-OCRv5_mobile_det_infer.ort",
          recognition: "/ppocrv5/recognition/PP-OCRv5_mobile_rec_infer.onnx",
          charactersDictionary: "/ppocrv5/recognition/ppocrv5_dict.txt",
        },
        processing: { engine: "canvas-native" },
        detection: {
          maxSideLength: 1920,
          paddingVertical: 0.35,
          paddingHorizontal: 0.45,
          minimumAreaThreshold: 8,
        },
        recognition: {
          strategy: "per-line",
          imageHeight: 48,
          minimumConfidence: 0.25,
          spaceRecovery: true,
          mainThreadYieldMs: 20,
          charactersDictionary: [],
        },
        session: {
          executionProviders: ["wasm"],
          graphOptimizationLevel: "all",
        },
      });
      await service.initialize();
      return service as PaddleService;
    })().catch((error) => {
      paddleServicePromise = null;
      throw error;
    });
  }
  return paddleServicePromise;
}

export async function recognizeImageWithPaddle(image: Blob) {
  const service = await getPaddleService();
  const result = await service.recognize(await image.arrayBuffer(), {
    strategy: "per-line",
    minimumConfidence: 0.25,
    spaceRecovery: true,
  });
  return {
    text: result.text.trim(),
    confidence: Math.round(Math.max(0, Math.min(1, result.confidence)) * 100),
    lines: result.lines.flat(),
  };
}

export async function recognizeFullPageWithPaddle(image: Blob) {
  return recognizeImageWithPaddle(image);
}

export async function recognizeBoxWithPaddle(
  image: Blob,
  width: number,
  height: number,
) {
  const service = await getPaddleService();
  const results = await service.recognizeBoxes(await image.arrayBuffer(), [
    { x: 0, y: 0, width, height },
  ]);
  return results[0] || { text: "", confidence: 0, box: { x: 0, y: 0, width, height } };
}
