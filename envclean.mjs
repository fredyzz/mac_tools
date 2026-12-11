#!/usr/bin/env node
// envclean — limpia archivos .env para importarlos en 1Password Environments.
// Sin dependencias. Nunca imprime valores, solo nombres de variables.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const SUFFIX = '_clean.env';
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.turbo', '.vercel', 'dist', 'build',
  'out', 'coverage', '.cache', '.pnpm-store', 'vendor', '.venv',
]);
const MAX_DEPTH = 6;

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

const HELP = `
${c.bold('envclean')} — limpia archivos .env para importarlos en 1Password

Uso:
  envclean                 Busca .env en la carpeta actual y permite elegir varios
  envclean <archivo>...    Limpia los archivos indicados, sin menú
  envclean --purge         Borra los *${SUFFIX} del Escritorio
  envclean --purge --here  Borra los *${SUFFIX} de la carpeta actual y sus subcarpetas

Opciones:
  --here         Guarda la copia junto al original (por defecto: ~/Desktop)
  --out <dir>    Guarda las copias en otra carpeta
  --quote-all    Pone comillas a todos los valores, no solo a los que tienen espacios
  -h, --help     Muestra esta ayuda

Qué hace con cada archivo:
  - quita comentarios, líneas vacías, "export", BOM y saltos de línea de Windows
  - quita espacios alrededor del "="
  - pone comillas a los valores con espacios
  - si un nombre se repite, conserva el último valor
  - el original no se modifica nunca
`;

// ---------- argumentos ----------

function parseArgs(argv) {
  const o = { files: [], here: false, out: null, quoteAll: false, purge: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--here') o.here = true;
    else if (a === '--desktop') { /* ya es el comportamiento por defecto */ }
    else if (a === '--quote-all') o.quoteAll = true;
    else if (a === '--purge') o.purge = true;
    else if (a === '--out') o.out = argv[++i];
    else if (a.startsWith('-')) fail(`Opción desconocida: ${a}`);
    else o.files.push(a);
  }
  if (o.out === undefined) fail('--out necesita una carpeta');
  return o;
}

function fail(msg) {
  console.error(c.red(`Error: ${msg}`));
  process.exit(1);
}

// ---------- búsqueda de archivos ----------

function isEnvName(name) {
  if (name.endsWith(SUFFIX)) return false;
  return name === '.env' || name.startsWith('.env.') || name.endsWith('.env');
}

function findEnvFiles(root, match = isEnvName) {
  const found = [];
  const walk = (dir, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && depth < MAX_DEPTH) walk(full, depth + 1);
      } else if (match(e.name)) {
        // isFile() es false para tuberías: así se detectan los .env montados por 1Password.
        found.push({ path: full, rel: path.relative(root, full) || e.name, regular: e.isFile() });
      }
    }
  };
  walk(root, 0);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

// ---------- limpieza ----------

function quote(val) {
  if (!val.includes('"')) return `"${val}"`;
  if (!val.includes("'")) return `'${val}'`;
  return `"${val.replace(/"/g, '\\"')}"`;
}

function cleanEnv(text, { quoteAll }) {
  const order = [];
  const values = new Map();
  const report = { comments: 0, blank: 0, skipped: [], quoted: [], dupes: [], multiline: [], inline: [] };

  const lines = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split('\n');
  lines.forEach((raw, idx) => {
    let line = raw.replace(/\r$/, '');
    if (/^\s*$/.test(line)) { report.blank++; return; }
    if (/^\s*#/.test(line)) { report.comments++; return; }
    line = line.replace(/^\s*export\s+/, '');

    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) { report.skipped.push(idx + 1); return; }
    const key = m[1];
    let val = m[2];

    const q = val[0];
    const isQuoted = (q === '"' || q === "'") && val.length >= 2 && val.endsWith(q);
    if ((q === '"' || q === "'") && !isQuoted) report.multiline.push(key);

    if (!isQuoted && q !== '"' && q !== "'") {
      if (/\s#/.test(val)) report.inline.push(key);
      if (val !== '' && (quoteAll || /\s/.test(val))) {
        val = quote(val);
        report.quoted.push(key);
      }
    }

    if (values.has(key)) report.dupes.push(key);
    else order.push(key);
    values.set(key, val);
  });

  const out = order.map((k) => `${k}=${values.get(k)}`).join('\n') + (order.length ? '\n' : '');
  return { out, count: order.length, report };
}

function outputName(file) {
  const parent = path.basename(path.dirname(path.resolve(file)));
  let base = path.basename(file).replace(/^\.+/, '');
  if (base.endsWith('.env')) base = base.slice(0, -4);
  base = base.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'env';
  const prefix = parent.replace(/[^A-Za-z0-9_-]+/g, '_');
  const name = base.startsWith(prefix) ? base : `${prefix}_${base}`;
  return `${name}${SUFFIX}`;
}

function processFile(file, opts, fixedOutDir) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch {
    console.log(`${c.red('✗')} ${file}: no existe`);
    return null;
  }
  if (!st.isFile()) {
    console.log(`${c.yellow('–')} ${file}: no es un archivo normal (¿.env montado por 1Password?), se omite`);
    return null;
  }

  const { out, count, report } = cleanEnv(fs.readFileSync(file, 'utf8'), opts);
  const outDir = fixedOutDir || path.dirname(path.resolve(file));
  const dest = path.join(outDir, outputName(file));
  fs.writeFileSync(dest, out, { mode: 0o600 });
  fs.chmodSync(dest, 0o600);

  console.log(`${c.green('✓')} ${file}`);
  console.log(`    → ${c.cyan(tilde(dest))}  ${c.dim(`(${count} variables)`)}`);
  const notes = [];
  if (report.comments) notes.push(`${report.comments} comentarios`);
  if (report.blank) notes.push(`${report.blank} líneas vacías`);
  if (notes.length) console.log(c.dim(`    quitado: ${notes.join(', ')}`));
  if (report.quoted.length) console.log(c.dim(`    comillas añadidas: ${report.quoted.join(', ')}`));
  if (report.dupes.length) console.log(c.yellow(`    duplicadas (queda el último valor): ${[...new Set(report.dupes)].join(', ')}`));
  if (report.skipped.length) console.log(c.yellow(`    líneas descartadas por no ser NOMBRE=valor: ${report.skipped.join(', ')}`));
  if (report.multiline.length) console.log(c.yellow(`    posible valor multilínea, revísalo a mano: ${report.multiline.join(', ')}`));
  if (report.inline.length) console.log(c.yellow(`    posible comentario al final de la línea: ${report.inline.join(', ')}`));
  return dest;
}

// true = ignorado por git, false = git lo subiría, null = no es un repo o no hay git
function gitIgnored(file) {
  const r = spawnSync('git', ['check-ignore', '-q', '--', path.basename(file)], {
    cwd: path.dirname(file), stdio: 'ignore',
  });
  if (r.error || r.status === null) return null;
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  return null;
}

function tilde(p) {
  const home = os.homedir();
  return p.startsWith(home) ? `~${p.slice(home.length)}` : p;
}

// ---------- menú de selección múltiple ----------

function multiSelect(items) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    const selectable = items.map((it) => it.regular);
    let cursor = Math.max(0, selectable.indexOf(true));
    const picked = new Set();
    const viewport = Math.max(5, Math.min(items.length, (stdout.rows || 24) - 6));
    let top = 0;
    let drawn = 0;

    const render = () => {
      if (cursor < top) top = cursor;
      if (cursor >= top + viewport) top = cursor - viewport + 1;
      const lines = [];
      lines.push(c.bold('Elige los archivos a limpiar'));
      lines.push(c.dim('↑/↓ mover · espacio marcar · a todos · enter confirmar · q salir'));
      for (let i = top; i < Math.min(items.length, top + viewport); i++) {
        const it = items[i];
        const pointer = i === cursor ? c.cyan('❯') : ' ';
        if (!it.regular) {
          lines.push(`${pointer} ${c.dim(`[–] ${it.rel}  (montado por 1Password, no se puede leer)`)}`);
        } else {
          const box = picked.has(i) ? c.green('[x]') : '[ ]';
          lines.push(`${pointer} ${box} ${i === cursor ? c.bold(it.rel) : it.rel}`);
        }
      }
      const more = items.length > viewport ? `  ${top + 1}-${Math.min(items.length, top + viewport)} de ${items.length}` : '';
      lines.push(c.dim(`${picked.size} seleccionados${more}`));
      if (drawn) stdout.write(`\x1b[${drawn}A`);
      stdout.write(lines.map((l) => `\x1b[2K${l}`).join('\n') + '\n');
      drawn = lines.length;
    };

    const move = (delta) => {
      let n = cursor;
      for (let step = 0; step < items.length; step++) {
        n = (n + delta + items.length) % items.length;
        if (selectable[n]) { cursor = n; return; }
      }
    };

    const finish = (result) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('keypress', onKey);
      stdout.write('\x1b[?25h');
      resolve(result);
    };

    const onKey = (_str, key) => {
      if (!key) return;
      if (key.name === 'up' || key.name === 'k') move(-1);
      else if (key.name === 'down' || key.name === 'j') move(1);
      else if (key.name === 'space') {
        if (selectable[cursor]) picked.has(cursor) ? picked.delete(cursor) : picked.add(cursor);
      } else if (key.name === 'a') {
        const all = selectable.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
        if (picked.size === all.length) picked.clear();
        else all.forEach((i) => picked.add(i));
      } else if (key.name === 'return') {
        return finish([...picked].sort((x, y) => x - y).map((i) => items[i]));
      } else if (key.name === 'q' || key.name === 'escape' || (key.ctrl && key.name === 'c')) {
        return finish(null);
      }
      render();
    };

    readline.emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    stdout.write('\x1b[?25l');
    stdin.on('keypress', onKey);
    render();
  });
}

// ---------- principal ----------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) return console.log(HELP);

  const fixedOutDir = opts.out
    ? path.resolve(opts.out.replace(/^~(?=$|\/)/, os.homedir()))
    : opts.here ? null : path.join(os.homedir(), 'Desktop');
  if (fixedOutDir && !fs.existsSync(fixedOutDir)) fail(`La carpeta de salida no existe: ${fixedOutDir}`);

  if (opts.purge) {
    const root = fixedOutDir || process.cwd();
    const targets = findEnvFiles(root, (n) => n.endsWith(SUFFIX)).filter((f) => f.regular);
    if (!targets.length) return console.log(`No hay archivos *${SUFFIX} en ${tilde(root)}`);
    for (const t of targets) {
      fs.rmSync(t.path);
      console.log(`${c.green('✓')} borrado ${tilde(t.path)}`);
    }
    return;
  }

  let files = opts.files;
  if (!files.length) {
    const found = findEnvFiles(process.cwd());
    if (!found.length) return console.log('No encontré archivos .env en esta carpeta.');
    if (!found.some((f) => f.regular)) {
      return console.log('Solo hay archivos .env montados por 1Password aquí; no hay nada que limpiar.');
    }
    if (!process.stdin.isTTY) fail('Sin terminal interactiva: pasa los archivos como argumentos.');
    const chosen = await multiSelect(found);
    if (chosen === null) return console.log('Cancelado.');
    if (!chosen.length) return console.log('No seleccionaste ningún archivo (se marcan con la barra espaciadora).');
    files = chosen.map((f) => f.rel);
    console.log('');
  }

  const written = files.map((f) => processFile(f, opts, fixedOutDir)).filter(Boolean);
  if (!written.length) return;

  const exposed = written.filter((w) => gitIgnored(w) === false);
  if (exposed.length) {
    console.log('');
    console.log(c.red(c.bold('Atención: git NO ignora estas copias y podrían subirse al repo:')));
    exposed.forEach((w) => console.log(c.red(`    ${tilde(w)}`)));
    console.log(`Agrega esta línea a tu .gitignore:  ${c.bold(`*${SUFFIX}`)}`);
  }

  console.log('');
  const purgeCmd = opts.out ? `envclean --purge --out ${opts.out}` : opts.here ? 'envclean --purge --here' : 'envclean --purge';
  console.log(`Importa ${written.length === 1 ? 'ese archivo' : 'esos archivos'} en 1Password y después borra las copias con: ${c.bold(purgeCmd)}`);
}

main().catch((e) => fail(e.message));
