import { preparePassportImages } from "@/lib/image-processing";
import { parseMrz } from "@/lib/mrz";
import type { PassportFields, ParsedMrz } from "@/lib/passport-types";
import { emptyPassportFields } from "@/lib/passport-types";

type ProgressUpdate = {
  stage: "preparing" | "loading" | "reading" | "mrz" | "parsing";
  progress: number;
  label: string;
};

type OcrOutcome = {
  fields: PassportFields;
  rawText: string;
  mrzText: string;
  mrzValid: boolean;
  mrzScore: number;
  checks: ParsedMrz["checks"];
  ocrConfidence: number;
  previewDataUrl: string;
};

type TesseractModule = typeof import("tesseract.js");
type TesseractWorker = Awaited<ReturnType<TesseractModule["createWorker"]>>;

let workerPromise: Promise<TesseractWorker> | null = null;
let progressListener: ((update: ProgressUpdate) => void) | null = null;

const STATUS_LABELS: Record<string, string> = {
  "loading tesseract core": "加载本地识别引擎",
  "initializing tesseract": "启动识别引擎",
  "loading language traineddata": "加载中英文模型",
  "initializing api": "准备中文识别",
  "recognizing text": "正在识别护照",
};

function reportProgress(status: string, progress: number) {
  const label = STATUS_LABELS[status] || "正在处理";
  const isLoading = status.includes("loading") || status.includes("initializing");
  progressListener?.({
    stage: isLoading ? "loading" : "reading",
    progress: Math.max(0, Math.min(1, progress)),
    label,
  });
}

async function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const tesseract = await import("tesseract.js");
      return tesseract.createWorker("eng+chi_sim", tesseract.OEM.LSTM_ONLY, {
        workerPath: "/tesseract/worker.min.js",
        corePath: "/tesseract",
        langPath: "/tessdata",
        logger: (message) => reportProgress(message.status, message.progress),
      });
    })().catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

export async function recognizePassport(
  image: Blob,
  rotation: number,
  onProgress: (update: ProgressUpdate) => void,
): Promise<OcrOutcome> {
  progressListener = onProgress;
  onProgress({ stage: "preparing", progress: 0.04, label: "优化护照画面" });
  const images = await preparePassportImages(image, rotation);

  onProgress({ stage: "loading", progress: 0.1, label: "加载本地识别模型" });
  const worker = await getWorker();
  const tesseract = await import("tesseract.js");

  await worker.setParameters({
    tessedit_pageseg_mode: tesseract.PSM.AUTO,
    preserve_interword_spaces: "1",
  });
  const fullResult = await worker.recognize(images.fullPage);

  onProgress({ stage: "mrz", progress: 0.78, label: "读取护照机读码" });
  await worker.setParameters({
    tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
    preserve_interword_spaces: "1",
  });
  const mrzResult = await worker.recognize(images.mrzStrip);

  onProgress({ stage: "parsing", progress: 0.95, label: "整理全部文字" });
  const rawText = fullResult.data.text.trim();
  const mrzCandidateText = `${mrzResult.data.text}\n${rawText}`.trim();
  const parsed = parseMrz(mrzCandidateText);
  const confidence = parsed
    ? Math.round(fullResult.data.confidence * 0.55 + mrzResult.data.confidence * 0.45)
    : Math.round(fullResult.data.confidence);

  return {
    fields: parsed?.fields || emptyPassportFields(),
    rawText,
    mrzText: parsed?.mrzText || mrzResult.data.text.trim(),
    mrzValid: parsed?.valid || false,
    mrzScore: parsed?.score || 0,
    checks: parsed?.checks || {
      passportNumber: false,
      birthDate: false,
      expiryDate: false,
      personalNumber: false,
      composite: false,
    },
    ocrConfidence: confidence,
    previewDataUrl: images.fullPageDataUrl,
  };
}
