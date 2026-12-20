import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
const assets = {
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
