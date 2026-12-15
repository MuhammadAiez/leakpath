// Bundles src/web.ts for the browser playground: docs/assets/leakpath.js.
// The analyzer imports node: modules for features the playground never uses
// (reading config files, starting servers). They are replaced by a stub that
// throws if anything ever calls into it, so a mistake fails loudly.
import { build } from "esbuild";

const stub = {
  name: "node-stub",
  setup(b) {
    b.onResolve({ filter: /^node:/ }, (args) => ({ path: args.path, namespace: "node-stub" }));
    b.onLoad({ filter: /.*/, namespace: "node-stub" }, (args) => ({
      contents: `const fail = () => { throw new Error(${JSON.stringify(args.path)} + " is not available in the browser"); };
module.exports = new Proxy(fail, { get: (_t, k) => (k === "__esModule" ? false : fail) });`,
      loader: "js",
    }));
  },
};

await build({
  entryPoints: ["src/web.ts"],
  bundle: true,
  format: "iife",
  globalName: "leakpath",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  outfile: "docs/assets/leakpath.js",
  plugins: [stub],
  logLevel: "warning",
});
console.log("wrote docs/assets/leakpath.js");
