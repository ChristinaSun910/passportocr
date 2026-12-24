import {
  cropImageForChineseName,
  preparePassportImages,
  rotateImageBlob,
} from "@/lib/image-processing";
import { parseMrz } from "@/lib/mrz";
import {
  recognizeBoxWithPaddle,
  recognizeFullPageWithPaddle,
  recognizeImageWithPaddle,
} from "@/lib/paddle-ocr";
import type { ParsedMrz, PassportFields } from "@/lib/passport-types";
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
type RecognitionAttempt = {
  name: string;
  text: string;
  confidence: number;
  parsed: ParsedMrz | null;
  requiresAlignment: boolean;
  priority: number;
};

let fullWorkerPromise: Promise<TesseractWorker> | null = null;
let mrWorkerPromise: Promise<TesseractWorker> | null = null;
let englishWorkerPromise: Promise<TesseractWorker> | null = null;
let progressListener: ((update: ProgressUpdate) => void) | null = null;

const STATUS_LABELS: Record<string, string> = {
  "loading tesseract core": "加载本地识别引擎",
  "initializing tesseract": "启动识别引擎",
  "loading language traineddata": "加载护照识别模型",
  "initializing api": "准备识别模型",
  "recognizing text": "正在识别",
};

function reportProgress(prefix: string, status: string, progress: number) {
  const label = STATUS_LABELS[status] || "正在处理";
  const isLoading = status.includes("loading") || status.includes("initializing");
  progressListener?.({
    stage: isLoading ? "loading" : "reading",
    progress: Math.max(0, Math.min(1, progress)),
    label: `${prefix}${label}`,
  });
}

async function createModelWorker(
  languages: string,
  prefix: string,
  reset: () => void,
) {
  try {
    const tesseract = await import("tesseract.js");
    return await tesseract.createWorker(languages, tesseract.OEM.LSTM_ONLY, {
      workerPath: "/tesseract/worker.min.js",
      corePath: "/tesseract",
      langPath: "/tessdata",
      logger: (message) => reportProgress(prefix, message.status, message.progress),
    });
  } catch (error) {
    reset();
    throw error;
  }
}

async function getFullWorker() {
  if (!fullWorkerPromise) {
    fullWorkerPromise = createModelWorker("eng+chi_sim", "全文 · ", () => {
      fullWorkerPromise = null;
    });
  }
  return fullWorkerPromise;
}

async function getMrzWorker() {
  if (!mrWorkerPromise) {
    mrWorkerPromise = createModelWorker("mrz", "机读码 · ", () => {
      mrWorkerPromise = null;
    }).then(async (worker) => {
      const tesseract = await import("tesseract.js");
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
        preserve_interword_spaces: "1",
      });
      return worker;
    });
  }
  return mrWorkerPromise;
}

async function getEnglishWorker() {
  if (!englishWorkerPromise) {
    englishWorkerPromise = createModelWorker("eng", "英文校验 · ", () => {
      englishWorkerPromise = null;
    }).then(async (worker) => {
      const tesseract = await import("tesseract.js");
      await worker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
        preserve_interword_spaces: "1",
      });
      return worker;
    });
  }
  return englishWorkerPromise;
}

function sourcePriority(name: string) {
  if (name.startsWith("paddle-")) return 1000;
  if (name.startsWith("mrz-")) return 500;
  if (name.startsWith("eng-")) return 300;
  return 100;
}

function parsedScore(parsed: ParsedMrz | null, confidence: number, priority = 0) {
  if (!parsed) return Number.NEGATIVE_INFINITY;
  let score = parsed.score * 100 + confidence + priority;
  if (parsed.fields.passportNumber) score += 20;
  if (parsed.fields.surname) score += 12;
  if (parsed.fields.givenNames) score += 8;
  if (parsed.fields.birthDate) score += 8;
  if (parsed.fields.expiryDate) score += 8;
  return score;
}

function hasExactPassportLine2(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.toUpperCase().replace(/[^A-Z0-9<]/g, ""))
    .some((line) =>
      /^[A-Z0-9<]{9}[0-9][A-Z]{3}\d{6}[0-9][MFX<]\d{6}[0-9][A-Z0-9<]{14}[0-9]{2}$/.test(line) &&
      line.length === 44,
    );
}

function combinedParse(attempts: RecognitionAttempt[]) {
  return parseMrz(attempts.map((attempt) => attempt.text).join("\n"));
}

function selectBestAttempt(attempts: RecognitionAttempt[]) {
  let best = attempts.reduce<RecognitionAttempt | null>((current, attempt) => {
    if (!current) return attempt;
    return parsedScore(attempt.parsed, attempt.confidence, attempt.priority) >
      parsedScore(current.parsed, current.confidence, current.priority)
      ? attempt
      : current;
  }, null);

  const combined = combinedParse(attempts);
  const highestPriority = Math.max(0, ...attempts.map((attempt) => attempt.priority));
  if (
    combined &&
    (!best ||
      parsedScore(combined, 0, highestPriority) >
        parsedScore(best.parsed, best.confidence, best.priority))
  ) {
    const bestConfidence = best?.confidence || 0;
    best = {
      name: "combined",
      text: attempts.map((attempt) => attempt.text).join("\n"),
      confidence: bestConfidence,
      parsed: combined,
      requiresAlignment: attempts.every((attempt) => attempt.requiresAlignment),
      priority: highestPriority,
    };
  }
  return best;
}

function attemptedRecognize(
  attempts: RecognitionAttempt[],
  name: string,
  text: string,
  confidence: number,
) {
  const attempt: RecognitionAttempt = {
    name,
    text: text.trim(),
    confidence,
    parsed: parseMrz(text),
    requiresAlignment: !hasExactPassportLine2(text),
    priority: sourcePriority(name),
  };
  attempts.push(attempt);
  return selectBestAttempt(attempts);
}

function hasReliableResult(attempt: RecognitionAttempt | null) {
  return Boolean(
    attempt?.parsed?.valid &&
      attempt.parsed.score === 5 &&
      !attempt.requiresAlignment,
  );
}

function repairNamesFromPage(fields: PassportFields, rawText: string) {
  if (!fields.surname || fields.surname.length > 4) return fields;
  const pageWords = rawText.toUpperCase().match(/[A-Z]{3,}/g) || [];
  const candidates = [...new Set(
    pageWords.filter(
      (word) =>
        word.startsWith(fields.surname) &&
        word.length > fields.surname.length &&
        word.length <= fields.surname.length + 1,
    ),
  )];
  if (candidates.length !== 1) return fields;
  const surname = candidates[0];
  return {
    ...fields,
    surname,
    fullName: [fields.givenNames, surname].filter(Boolean).join(" "),
  };
}

const COMPOUND_CHINESE_SURNAMES = [
  "欧阳",
  "上官",
  "司马",
  "诸葛",
  "东方",
  "皇甫",
  "尉迟",
  "公孙",
  "慕容",
  "夏侯",
];

function splitChineseName(name: string) {
  const clean = name.replace(/[^\u3400-\u9fff]/g, "");
  if (clean.length < 2 || clean.length > 5) return null;
  const compound = COMPOUND_CHINESE_SURNAMES.find(
    (surname) => clean.startsWith(surname) && clean.length > surname.length,
  );
  const surnameLength = compound?.length || 1;
  return {
    surname: clean.slice(0, surnameLength),
    givenNames: clean.slice(surnameLength),
  };
}

async function recognizeChineseNameFromPage(
  fullPageGray: Blob,
  lines: Array<{
    text: string;
    confidence: number;
    box: { x: number; y: number; width: number; height: number };
  }>,
  expected: PassportFields,
) {
  const compactLetters = (text: string) => text.toUpperCase().replace(/[^A-Z]/g, "");
  const surname = compactLetters(expected.surname);
  const givenNames = compactLetters(expected.givenNames);
  const matchingLines = (value: string) =>
    value.length < 2
      ? []
      : lines
          .filter((line) => {
            const text = compactLetters(line.text);
            return (
              text === value ||
              (text.includes(value) && text.length <= value.length + 3)
            );
          })
          .sort((left, right) => right.confidence - left.confidence);
  const combinedName =
    surname && givenNames ? `${surname}${givenNames}` : "";
  const combinedLine =
    combinedName.length < 4
      ? undefined
      : lines
          .filter((line) => {
            const text = compactLetters(line.text);
            return (
              text === combinedName ||
              (text.includes(surname) &&
                text.includes(givenNames) &&
                text.length <= combinedName.length + 4)
            );
          })
          .sort((left, right) => right.confidence - left.confidence)[0];
  const surnameLine = matchingLines(surname)[0];
  const givenLine = matchingLines(givenNames)[0];
  const anchor = combinedLine || surnameLine || givenLine;
  if (!anchor) return "";

  const { box } = anchor;
  const nameBoxes = combinedLine
    ? [combinedLine.box]
    : [surnameLine?.box, givenLine?.box].filter(
    (item): item is NonNullable<typeof item> => Boolean(item),
      );
  const left = Math.min(...nameBoxes.map((item) => item.x));
  const lineHeight = Math.max(...nameBoxes.map((item) => item.height));
  const lineSpan =
    nameBoxes.length > 1
      ? Math.max(...nameBoxes.map((item) => item.x + item.width)) - left
      : box.width;
  const crop = await cropImageForChineseName(fullPageGray, {
    x: Math.max(0, left),
    y: Math.max(0, box.y - lineHeight * 1.25),
    width: Math.max(lineHeight * 3.5, lineSpan * 0.58),
    height: lineHeight * 1.25,
  });
  if (!crop) return "";

  const result = await recognizeBoxWithPaddle(crop.blob, crop.width, crop.height);
  const text = result.text.replace(/[^\u3400-\u9fff]/g, "");
  return text.length >= 2 && text.length <= 5 ? text : "";
}

export async function recognizePassport(
  image: Blob,
  rotation: number,
  onProgress: (update: ProgressUpdate) => void,
): Promise<OcrOutcome> {
  progressListener = onProgress;
  onProgress({ stage: "preparing", progress: 0.03, label: "校正护照画面" });
  const images = await preparePassportImages(image, rotation);
  const attempts: RecognitionAttempt[] = [];

  onProgress({ stage: "mrz", progress: 0.1, label: "加载专用机读码模型" });
  const mrzWorker = await getMrzWorker();
  const tesseract = await import("tesseract.js");
  let best: RecognitionAttempt | null = null;

  if (images.mrzLines.length === 2) {
    onProgress({ stage: "mrz", progress: 0.16, label: "逐行读取自动扶正的机读码" });
    await mrzWorker.setParameters({
      tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE,
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
      preserve_interword_spaces: "1",
    });
    const first = await mrzWorker.recognize(images.mrzLines[0]);
    const second = await mrzWorker.recognize(images.mrzLines[1]);
    best = attemptedRecognize(
      attempts,
      "mrz-lines",
      `${first.data.text}\n${second.data.text}`,
      (first.data.confidence + second.data.confidence) / 2,
    );

    if (!hasReliableResult(best)) {
      const englishWorker = await getEnglishWorker();
      await englishWorker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_LINE,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
        preserve_interword_spaces: "1",
      });
      const englishFirst = await englishWorker.recognize(images.mrzLines[0]);
      const englishSecond = await englishWorker.recognize(images.mrzLines[1]);
      best = attemptedRecognize(
        attempts,
        "eng-lines",
        `${englishFirst.data.text}\n${englishSecond.data.text}`,
        (englishFirst.data.confidence + englishSecond.data.confidence) / 2,
      );
      await englishWorker.setParameters({
        tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
        preserve_interword_spaces: "1",
      });
    }

    await mrzWorker.setParameters({
      tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<",
      preserve_interword_spaces: "1",
    });
  }

  if (!hasReliableResult(best)) {
    const initialMrz = await mrzWorker.recognize(images.mrzGray);
    best = attemptedRecognize(
      attempts,
      "mrz-gray",
      initialMrz.data.text,
      initialMrz.data.confidence,
    );
  }

  if (!hasReliableResult(best)) {
    onProgress({ stage: "mrz", progress: 0.28, label: "增强对比后重读机读码" });
    const recognition = await mrzWorker.recognize(images.mrzBinary);
    best = attemptedRecognize(
      attempts,
      "mrz-binary",
      recognition.data.text,
      recognition.data.confidence,
    );
  }

  if (!hasReliableResult(best)) {
    onProgress({ stage: "mrz", progress: 0.42, label: "使用英文模型交叉校验" });
    const englishWorker = await getEnglishWorker();
    const recognition = await englishWorker.recognize(images.mrzBinary);
    best = attemptedRecognize(
      attempts,
      "eng-binary",
      recognition.data.text,
      recognition.data.confidence,
    );
  }

  if (!hasReliableResult(best)) {
    const angles = [-1.6, 1.6];
    for (let index = 0; index < angles.length; index += 1) {
      onProgress({
        stage: "mrz",
        progress: 0.48 + index * 0.08,
        label: `倾斜校正 ${angles[index] > 0 ? "+" : ""}${angles[index]}°`,
      });
      const rotatedGray = await rotateImageBlob(images.mrzGray, angles[index]);
      const custom = await mrzWorker.recognize(rotatedGray);
      best = attemptedRecognize(
        attempts,
        `mrz-${angles[index]}`,
        custom.data.text,
        custom.data.confidence,
      );
      if (hasReliableResult(best)) break;

      const rotatedBinary = await rotateImageBlob(images.mrzBinary, angles[index]);
      const englishWorker = await getEnglishWorker();
      const english = await englishWorker.recognize(rotatedBinary);
      best = attemptedRecognize(
        attempts,
        `eng-${angles[index]}`,
        english.data.text,
        english.data.confidence,
      );
      if (hasReliableResult(best)) break;
    }
  }

  onProgress({ stage: "reading", progress: 0.68, label: "加载 PP-OCRv5 多语言模型" });
  let rawText = "";
  let fullPageConfidence = 0;
  let usedPaddleFullPage = false;
  let paddlePageLines: Array<{
    text: string;
    confidence: number;
    box: { x: number; y: number; width: number; height: number };
  }> = [];

  try {
    onProgress({ stage: "reading", progress: 0.76, label: "识别护照资料页中英文全文" });
    const paddleResult = await recognizeFullPageWithPaddle(images.fullPageGray);
    rawText = paddleResult.text;
    fullPageConfidence = paddleResult.confidence;
    usedPaddleFullPage = true;
    paddlePageLines = paddleResult.lines;
    attemptedRecognize(
      attempts,
      "paddle-full-page",
      rawText,
      fullPageConfidence,
    );
    if (images.mrzLines.length === 2) {
      const firstLine = await recognizeImageWithPaddle(images.mrzLines[0]);
      const secondLine = await recognizeImageWithPaddle(images.mrzLines[1]);
      attemptedRecognize(
        attempts,
        "paddle-mrz-lines",
        `${firstLine.text}\n${secondLine.text}`,
        (firstLine.confidence + secondLine.confidence) / 2,
      );
    }
  } catch {
    // Keep the scan usable on devices that cannot initialize WebAssembly OCR.
    onProgress({ stage: "reading", progress: 0.78, label: "PP-OCRv5 不可用，切换本地备用模型" });
    const fullWorker = await getFullWorker();
    await fullWorker.setParameters({
      tessedit_pageseg_mode: tesseract.PSM.AUTO,
      preserve_interword_spaces: "1",
    });
    let fullResult = await fullWorker.recognize(images.fullPage);
    if (fullResult.data.confidence < 78) {
      const enhancedResult = await fullWorker.recognize(images.fullPageGray);
      if (enhancedResult.data.confidence > fullResult.data.confidence + 2) {
        fullResult = enhancedResult;
      }
      attemptedRecognize(
        attempts,
        "full-page-enhanced",
        enhancedResult.data.text,
        enhancedResult.data.confidence,
      );
    }
    rawText = fullResult.data.text.trim();
    fullPageConfidence = fullResult.data.confidence;
    attemptedRecognize(attempts, "full-page", rawText, fullPageConfidence);
  }
  best = selectBestAttempt(attempts);

  onProgress({ stage: "parsing", progress: 0.96, label: "合并校验并整理文字" });
  const parsed = best?.parsed || null;
  const resolvedFields =
    parsed && usedPaddleFullPage
      ? repairNamesFromPage(parsed.fields, rawText)
      : parsed?.fields || emptyPassportFields();
  const chineseNameText =
    usedPaddleFullPage && paddlePageLines.length
      ? await recognizeChineseNameFromPage(
          images.fullPageGray,
          paddlePageLines,
          resolvedFields,
        ).catch(() => "")
      : "";
  const chineseName = splitChineseName(chineseNameText);
  if (chineseName) {
    resolvedFields.chineseSurname = chineseName.surname;
    resolvedFields.chineseGivenNames = chineseName.givenNames;
  }
  const reliableMrzConfidence = parsed ? Math.max(best?.confidence || 0, parsed.score * 19) : 0;
  const confidence = parsed
    ? Math.round(fullPageConfidence * 0.35 + reliableMrzConfidence * 0.65)
    : Math.round(fullPageConfidence);

  return {
    fields: resolvedFields,
    rawText,
    mrzText: parsed?.mrzText || best?.text.trim() || "",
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
