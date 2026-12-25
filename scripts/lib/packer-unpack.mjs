// Unpack a Dean Edwards packer block (eval(function(p,a,c,k,e,d){...})) read from stdin, without executing it.
let src = "";
process.stdin.setEncoding("utf8");
for await (const c of process.stdin) src += c;
src = src.trim();
if (src.startsWith("eval(")) src = src.slice(5).replace(/\)\s*;?$/, "");
try {
  const r = eval("(" + src + ")");
  process.stdout.write(typeof r === "string" ? r : "");
} catch {
  process.stdout.write("");
}
