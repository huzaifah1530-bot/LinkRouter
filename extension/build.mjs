// Bundles the extension scripts into the Safari extension's resource folder.
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../ios/SafariExtension/Resources");

for (const name of ["background", "content", "popup"]) {
  await build({
    entryPoints: [resolve(here, `src/${name}.ts`)],
    outfile: resolve(out, `${name}.js`),
    bundle: true,
    format: "iife",
    target: ["safari16"],
    legalComments: "none",
    logLevel: "warning",
    banner: { js: "/* LinkRouter Safari extension. Generated from extension/src. Do not edit. */" },
  });
}
console.log("Built background.js, content.js and popup.js");
