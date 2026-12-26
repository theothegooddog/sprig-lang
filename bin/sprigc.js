#!/usr/bin/env node
"use strict";
const fs = require("fs");
const path = require("path");
const { compile, renderCheck, CompileError, VERSION } = require("../lib/compiler");

const HELP = `sprigc ${VERSION} — compile a Sprig (.spg) file into a web page

Usage
  sprigc <file.spg> [options]

Targets
  --web            index.html + app.js + sprig.runtime.js + sprig.css (default)
  -s, --standalone one self-contained .html file

Options
  -o, --out <path>   output folder (web) or file/folder (standalone)
                     defaults: ./dist  or  ./<name>.html
  --title <text>     page title (default: the file name)
  --check            check for errors only; write nothing
  -w, --watch        rebuild whenever the file changes
  --keep-source      ship the source and parse it in the browser instead
                     of shipping the precompiled program
  --no-icons         don't bundle any icons
  -q, --quiet        only print errors
  -h, --help         show this help
  -v, --version      show the version

Examples
  sprigc app.spg
  sprigc app.spg --standalone
  sprigc app.spg -s -o public/index.html
  sprigc app.spg --watch -o site
`;

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const red = c(31), green = c(32), dim = c(2), bold = c(1), yellow = c(33);

function parseArgs(argv) {
  const o = { target: "web", out: null, title: null, check: false, watch: false, keepSource: false, icons: true, quiet: false, file: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) fail(`${a} needs a value`); return v; };
    switch (a) {
      case "-h": case "--help": process.stdout.write(HELP); process.exit(0);
      case "-v": case "--version": console.log(VERSION); process.exit(0);
      case "-s": case "--standalone": o.target = "standalone"; break;
      case "--web": o.target = "web"; break;
      case "-t": case "--target": o.target = val(); break;
      case "-o": case "--out": o.out = val(); break;
      case "--title": o.title = val(); break;
      case "--check": o.check = true; break;
      case "-w": case "--watch": o.watch = true; break;
      case "--keep-source": o.keepSource = true; break;
      case "--no-icons": o.icons = false; break;
      case "-q": case "--quiet": o.quiet = true; break;
      default:
        if (a.startsWith("-")) fail(`Unknown option ${a}. Run sprigc --help for the list.`);
        if (o.file) fail(`Give one .spg file at a time (got ${o.file} and ${a}).`);
        o.file = a;
    }
  }
  if (!o.file) { process.stdout.write(HELP); process.exit(1); }
  if (o.target !== "web" && o.target !== "standalone") fail(`Unknown target “${o.target}”. Use --web or --standalone.`);
  return o;
}

function fail(msg) { console.error(red("error: ") + msg); process.exit(1); }

function human(n) { return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`; }

function report(err, file) {
  if (err instanceof CompileError) {
    console.error(`${bold(file + (err.line ? ":" + err.line : ""))}: ${red("error:")} ${err.message}`);
    const frame = err.frame();
    if (frame) console.error(dim(frame));
  } else console.error(red("error: ") + (err && err.message ? err.message : String(err)));
}

function outputPaths(o, files) {
  const names = Object.keys(files);
  if (o.target === "web") {
    const dir = path.resolve(o.out || "dist");
    return names.map((n) => [n, path.join(dir, n)]);
  }
  const name = names[0];
  if (!o.out) return [[name, path.resolve(name)]];
  const out = path.resolve(o.out);
  const isDir = /[\\/]$/.test(o.out) || (fs.existsSync(out) && fs.statSync(out).isDirectory()) || !path.extname(out);
  return [[name, isDir ? path.join(out, name) : out]];
}

function build(o) {
  const t0 = Date.now();
  let source;
  try { source = fs.readFileSync(o.file, "utf8"); }
  catch (e) { report(new Error(`Can’t read ${o.file}: ${e.code === "ENOENT" ? "no such file" : e.message}`), o.file); return false; }
  const title = o.title || path.basename(o.file).replace(/\.[^.]+$/, "");
  let result;
  try {
    result = compile(source, { target: o.target, title, fileName: o.file, keepSource: o.keepSource, icons: o.icons });
  } catch (e) { report(e, o.file); return false; }

  if (o.check) {
    const deep = renderCheck(source);
    if (deep && deep.error) {
      report(new CompileError(deep.error.message, deep.error.line, o.file, source), o.file);
      return false;
    }
    if (deep) deep.warnings.forEach((w) => console.error(`${bold(o.file)}: ${yellow("warning:")} ${w}`));
    if (!o.quiet) console.log(`${green("✓")} ${o.file} ${dim(deep ? "parsed and rendered without errors" : "parsed without errors (install jsdom for a full render check)")}`);
    return true;
  }

  const written = [];
  for (const [name, dest] of outputPaths(o, result.files)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, result.files[name]);
    written.push([path.relative(process.cwd(), dest) || dest, Buffer.byteLength(result.files[name])]);
  }
  if (!o.quiet) {
    console.log(`${green("✓")} built ${o.file} ${dim(`(${o.target}, ${result.stats.icons} icon${result.stats.icons === 1 ? "" : "s"}, ${Date.now() - t0} ms)`)}`);
    written.forEach(([p, size]) => console.log(`  ${p} ${dim(human(size))}`));
  }
  return true;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  const ok = build(o);
  if (!o.watch) process.exit(ok ? 0 : 1);
  console.log(dim(`watching ${o.file} for changes (Ctrl+C to stop)`));
  let timer = null;
  const rebuild = () => { clearTimeout(timer); timer = setTimeout(() => { console.log(dim(`\n[${new Date().toLocaleTimeString()}] change detected`)); build(o); }, 80); };
  fs.watchFile(o.file, { interval: 250 }, (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) rebuild(); });
}

main();
