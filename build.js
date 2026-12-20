import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
const assets = {
  "node_modules/tesseract.js/dist/worker.min.js": "ocr-worker.js",
  "node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js": "ocr-core.js",
  "node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz": "eng.traineddata.gz",
  "node_modules/@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz": "rus.traineddata.gz",
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs": "pdf-worker.mjs",
  "node_modules/highlight.js/styles/github-dark.min.css": "code.css",
  "node_modules/@fontsource-variable/onest/LICENSE": "OFL.txt",
};
for (const subset of ["latin", "cyrillic"]) {
  assets[`node_modules/@fontsource-variable/onest/files/onest-${subset}-wght-normal.woff2`] = `${subset}.woff2`;
}
for (const name of ["index.html", "styles.css", "faq.json", "knowledge.json", "milo.svg"]) {
  assets[name] = name;
}
await Promise.all(Object.entries(assets).map(([from, to]) => copyFile(from, `dist/${to}`)));
await build({
  entryPoints: ["script.js"],
  format: "esm",
  splitting: true,
  minify: true,
  bundle: true,
  target: "es2022",
  outdir: "dist",
  logLevel: "info",
});
