import { build } from "vite";
import { zipSync } from "fflate";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "artifacts/videy-x";
mkdirSync(dir, { recursive: true });
const files = {};
for (const name of ["popup", "worker"]) {
  await build({
    configFile: false, publicDir: false, envDir: false,
    build: {
      target: "chrome102", outDir: dir, emptyOutDir: false,
      lib: { entry: "extensions/videy-x/" + name + ".js", formats: ["iife"], name: "VideyX", fileName: () => name + ".js" },
    },
  });
  files[name + ".js"] = readFileSync(dir + "/" + name + ".js");
}
for (const name of ["manifest.json", "popup.html", "README.md"]) {
  copyFileSync("extensions/videy-x/" + name, dir + "/" + name);
  files[name] = readFileSync(dir + "/" + name);
}
writeFileSync("artifacts/Antrean-Videy-X.zip", zipSync(files));
