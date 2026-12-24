import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "public", "tesseract");
const languageTarget = join(root, "public", "tessdata");

await mkdir(target, { recursive: true });
await mkdir(languageTarget, { recursive: true });

const files = [
  ["node_modules/tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["node_modules/tesseract.js-core/tesseract-core.wasm.js", "tesseract-core.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd.wasm.js", "tesseract-core-simd.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"],
  [
    "node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
    "tesseract-core-simd-lstm.wasm.js",
  ],
];

for (const [source, destination] of files) {
  await copyFile(join(root, source), join(target, destination));
}

const languageFiles = [
  ["node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "eng.traineddata.gz"],
  [
    "node_modules/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz",
    "chi_sim.traineddata.gz",
  ],
  ["assets/models/mrz.traineddata.gz", "mrz.traineddata.gz"],
];

for (const [source, destination] of languageFiles) {
  await copyFile(join(root, source), join(languageTarget, destination));
}

console.log(`Prepared ${files.length + languageFiles.length} local OCR assets.`);
