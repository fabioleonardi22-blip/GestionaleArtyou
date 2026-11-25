// Genera la preview offline (dati fittizi) dagli stessi sorgenti della piattaforma.
//   node scripts/build-preview.mjs                 -> public/demo-bundle.js + public/demo.html
//   node scripts/build-preview.mjs uscita.html     -> un unico file HTML autonomo
//   node scripts/build-preview.mjs --check         -> verifica che i file pubblicati siano aggiornati
//
// Il bundle parte da public/demo.js, che sostituisce fetch con il motore offline e poi carica app.js.
// esbuild risolve davvero gli import (prima i file venivano concatenati togliendo gli import con
// espressioni regolari, e la copia pubblicata poteva restare indietro rispetto ai sorgenti).
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, join, dirname } from "node:path";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const publicDir = join(root, "public");

// Gli import con ?v=… (per forzare l'aggiornamento della cache del browser) puntano allo stesso file.
const stripVersionQuery = {
  name: "strip-version-query",
  setup(b) {
    b.onResolve({ filter: /\?v=/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.replace(/\?.*$/, "")),
    }));
  },
};

export async function buildPreview() {
  const result = await build({
    entryPoints: [join(publicDir, "demo.js")],
    bundle: true,
    format: "esm",
    target: "es2022",
    write: false,
    charset: "utf8",
    legalComments: "inline",
    plugins: [stripVersionQuery],
    logLevel: "silent",
  });
  const bundle =
    "// Generato da scripts/build-preview.mjs: non modificare a mano.\n" + result.outputFiles[0].text;
  let html = await readFile(join(publicDir, "index.html"), "utf8");
  // Ogni foglio di stile collegato in index.html viene incorporato con il proprio contenuto.
  const sheets = new Map();
  for (const [, href] of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="\.\/([^"?]+)[^"]*"[^>]*>/g))
    sheets.set(href, await readFile(join(publicDir, href), "utf8"));
  const assetVersion = html.match(/app\.js\?v=([^"']+)/)?.[1] || "preview";
  html = html
    .replace("<title>Artyou · Area riservata</title>", "<title>Artyou · Preview dei tre ruoli</title>")
    .replace("Area riservata della scuola Artyou Roma", "Preview con dati fittizi del gestionale Artyou Roma")
    .replace(/<link[^>]*rel="stylesheet"[^>]*href="\.\/([^"?]+)[^"]*"[^>]*>/g, (_, href) => "<style>" + sheets.get(href) + "</style>")
    .replace(/<script\b[^>]*\bsrc=["'][^"']*app\.js[^"']*["'][^>]*>\s*<\/script>/g, "")
    .replace("<span>Area riservata</span>", "<span>Gestionale · Preview</span>")
    .replace(
      '<button id="logout" hidden>Esci</button>',
      '<button id="logout" hidden aria-label="Ricarica la preview">Ricarica</button>',
    );
  const hosted = html.replace(
    "</body>",
    () => '<script type="module" src="./demo-bundle.js?v=' + assetVersion + '"></script></body>',
  );
  const standalone = html.replace(
    "</body>",
    () => '<script type="module">' + bundle.replaceAll("</script", "<\\/script") + "</script></body>",
  );
  return { bundle, hosted, standalone };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = process.argv[2];
  const { bundle, hosted, standalone } = await buildPreview();
  if (arg === "--check") {
    const stale = [];
    if ((await readFile(join(publicDir, "demo-bundle.js"), "utf8")) !== bundle) stale.push("demo-bundle.js");
    if ((await readFile(join(publicDir, "demo.html"), "utf8")) !== hosted) stale.push("demo.html");
    if (stale.length) {
      console.error("Preview non aggiornata: " + stale.join(", ") + ". Eseguire: npm run build:preview");
      process.exit(1);
    }
    console.log("Preview aggiornata");
  } else if (arg) {
    const out = resolve(arg);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, standalone);
    console.log(JSON.stringify({ file: out, bytes: Buffer.byteLength(standalone), externalAssets: false }));
  } else {
    await writeFile(join(publicDir, "demo-bundle.js"), bundle);
    await writeFile(join(publicDir, "demo.html"), hosted);
    console.log(
      JSON.stringify({
        file: join(publicDir, "demo.html"),
        bytes: Buffer.byteLength(hosted),
        externalAssets: true,
      }),
    );
  }
}
