import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores([
    ".next/**",
    "node_modules/**",
    "public/tesseract/**",
    "public/tessdata/**",
    "public/ort/**",
    "public/ppocrv5/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
