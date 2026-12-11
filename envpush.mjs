#!/usr/bin/env node
// envpush — sube variables elegidas de un .env local a Vercel.
// Sin dependencias. Nunca imprime valores: los pasa a `vercel env add` por stdin.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.turbo', '.vercel', 'dist', 'build',
  'out', 'coverage', '.cache', '.pnpm-store', 'vendor', '.venv',
]);
const MAX_DEPTH = 6;
const ENVIRONMENTS = ['production', 'preview', 'development'];

const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
};

const HELP = `
${c.bold('envpush')} — sube variables de un .env local a Vercel

Uso:
  envpush              Elige archivo, variables y entornos con menús
  envpush <archivo>    Usa ese archivo y pasa directo a elegir variables

Opciones:
  --no-overwrite   No pisa las variables que ya existan en Vercel (falla en esas)
  -h, --help       Muestra esta ayuda

Córrelo dentro de la carpeta enlazada con "vercel link".
Tipo de variable: Secret en production y preview, Config en development
(lo decide Vercel). Los valores nunca se muestran en pantalla.
`;

function fail(msg) {
  console.error(c.red(`Error: ${msg}`));
  process.exit(1);
}

// ---------- archivos ----------

function isEnvName(name) {
  return name === '.env' || name.startsWith('.env.') || name.endsWith('.env');
}

function findEnvFiles(root) {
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
      } else if (isEnvName(e.name) && (e.isFile() || e.isFIFO())) {
        found.push({ path: full, rel: path.relative(root, full) || e.name, pipe: e.isFIFO() });
      }
    }
  };
  walk(root, 0);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

function readEnvFile(file) {
  const st = fs.lstatSync(file);
  if (st.isFIFO()) {
    // .env montado por 1Password: se lee con límite de tiempo por si la app está bloqueada.
    console.log(c.dim('Leyendo .env montado por 1Password: autoriza el aviso si aparece…'));
    const r = spawnSync('cat', [file], { encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
    if (r.error || r.status !== 0) fail('No se pudo leer el .env montado. ¿Está 1Password desbloqueado?');
    return r.stdout;
  }
  if (!st.isFile()) fail(`${file} no es un archivo legible`);
  return fs.readFileSync(file, 'utf8');
}

function unquote(val) {
  const q = val[0];
  if ((q === '"' || q === "'") && val.length >= 2 && val.endsWith(q)) {
    const inner = val.slice(1, -1);
    return q === '"' ? inner.replace(/\\n/g, '\n').replace(/\\"/g, '"') : inner;
  }
  return val;
}

function parseEnv(text) {
  const order = [];
  const values = new Map();
  const lines = text.replace(/^﻿/, '').split('\n');
  for (const raw of lines) {
    let line = raw.replace(/\r$/, '');
    if (/^\s*(#|$)/.test(line)) continue;
    line = line.replace(/^\s*export\s+/, '');
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    if (!values.has(m[1])) order.push(m[1]);
    values.set(m[1], unquote(m[2]));
  }
  return order.map((k) => ({ key: k, value: values.get(k) }));
}

// ---------- proyecto de Vercel ----------

function linkedProject(cwd) {
  const file = path.join(cwd, '.vercel', 'project.json');
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return j.projectName || j.projectId || null;
  } catch {
    return null;
  }
}

// ---------- menús ----------

function menu({ title, items, multi }) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    let cursor = 0;
    const picked = new Set();
    const viewport = Math.max(5, Math.min(items.length, (stdout.rows || 24) - 6));
    let top = 0;
    let drawn = 0;

    const render = () => {
      if (cursor < top) top = cursor;
      if (cursor >= top + viewport) top = cursor - viewport + 1;
      const lines = [c.bold(title)];
      lines.push(c.dim(multi
        ? '↑/↓ mover · espacio marcar · a todos · enter confirmar · q salir'
        : '↑/↓ mover · enter elegir · q salir'));
      for (let i = top; i < Math.min(items.length, top + viewport); i++) {
        const pointer = i === cursor ? c.cyan('❯') : ' ';
        const box = multi ? (picked.has(i) ? `${c.green('[x]')} ` : '[ ] ') : '';
        const label = i === cursor ? c.bold(items[i].label) : items[i].label;
        lines.push(`${pointer} ${box}${label}${items[i].hint ? c.dim(`  ${items[i].hint}`) : ''}`);
      }
      const more = items.length > viewport ? `${top + 1}-${Math.min(items.length, top + viewport)} de ${items.length}` : '';
      lines.push(c.dim(multi ? `${picked.size} seleccionadas  ${more}` : more));
      if (drawn) stdout.write(`\x1b[${drawn}A`);
      stdout.write(lines.map((l) => `\x1b[2K${l}`).join('\n') + '\n');
      drawn = lines.length;
    };

    const finish = (result) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('keypress', onKey);
      stdout.write('\x1b[?25h\n');
      resolve(result);
    };

    const onKey = (_s, key) => {
      if (!key) return;
      if (key.name === 'up' || key.name === 'k') cursor = (cursor - 1 + items.length) % items.length;
      else if (key.name === 'down' || key.name === 'j') cursor = (cursor + 1) % items.length;
      else if (multi && key.name === 'space') picked.has(cursor) ? picked.delete(cursor) : picked.add(cursor);
      else if (multi && key.name === 'a') {
        if (picked.size === items.length) picked.clear();
        else items.forEach((_, i) => picked.add(i));
      } else if (key.name === 'return') {
        return finish(multi ? [...picked].sort((x, y) => x - y).map((i) => items[i]) : [items[cursor]]);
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

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => { rl.close(); resolve(a.trim()); });
  });
}

// ---------- principal ----------

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help')) return console.log(HELP);
  const overwrite = !args.includes('--no-overwrite');
  const unknown = args.find((a) => a.startsWith('-') && a !== '--no-overwrite');
  if (unknown) fail(`Opción desconocida: ${unknown}`);
  const fileArg = args.find((a) => !a.startsWith('-'));

  if (!process.stdin.isTTY) fail('envpush necesita una terminal interactiva.');

  const v = spawnSync('vercel', ['--version'], { encoding: 'utf8' });
  if (v.error) fail('No encuentro el comando "vercel". Instálalo con: npm i -g vercel');

  const cwd = process.cwd();
  const project = linkedProject(cwd);
  if (!project) fail('Esta carpeta no está enlazada a un proyecto de Vercel. Corre "vercel link" aquí primero.');

  // 1. archivo
  let file = fileArg;
  if (!file) {
    const found = findEnvFiles(cwd);
    if (!found.length) return console.log('No encontré archivos .env en esta carpeta.');
    const pick = await menu({
      title: '1/3 · ¿De qué archivo?',
      multi: false,
      items: found.map((f) => ({ label: f.rel, hint: f.pipe ? '(montado por 1Password)' : '', path: f.path })),
    });
    if (!pick) return console.log('Cancelado.');
    file = pick[0].path;
  } else if (!fs.existsSync(file)) {
    fail(`No existe: ${file}`);
  }

  // 2. variables
  const all = parseEnv(readEnvFile(file));
  const usable = all.filter((x) => x.value !== '');
  if (!usable.length) return console.log('Ese archivo no tiene variables con valor.');
  const vars = await menu({
    title: '2/3 · ¿Qué variables subir?',
    multi: true,
    items: usable.map((x) => ({ label: x.key, ...x })),
  });
  if (!vars) return console.log('Cancelado.');
  if (!vars.length) return console.log('No marcaste ninguna variable (se marcan con la barra espaciadora).');

  // 3. entornos
  const envs = await menu({
    title: '3/3 · ¿A qué entornos de Vercel?',
    multi: true,
    items: ENVIRONMENTS.map((e) => ({ label: e, hint: e === 'development' ? 'Config (legible)' : 'Secret (no se puede leer después)' })),
  });
  if (!envs) return console.log('Cancelado.');
  if (!envs.length) return console.log('No marcaste ningún entorno.');
  const envNames = envs.map((e) => e.label);

  // resumen y confirmación
  console.log(c.bold('Resumen'));
  console.log(`  Proyecto:   ${c.cyan(project)}`);
  console.log(`  Archivo:    ${path.relative(cwd, file) || file}`);
  console.log(`  Variables:  ${vars.map((x) => x.key).join(', ')}`);
  console.log(`  Entornos:   ${envNames.join(', ')}`);
  console.log(`  Si existen: ${overwrite ? c.yellow('se sobrescriben') : 'no se tocan'}`);
  if (envNames.includes('production')) console.log(c.yellow('  Incluye producción.'));
  const answer = await ask(`\nEscribe ${c.bold('subir')} para confirmar: `);
  if (answer.toLowerCase() !== 'subir') return console.log('Cancelado, no se subió nada.');
  console.log('');

  let ok = 0;
  let ko = 0;
  for (const x of vars) {
    for (const env of envNames) {
      const cmd = ['env', 'add', x.key, '--environment', env, '--yes'];
      if (overwrite) cmd.push('--force');
      const r = spawnSync('vercel', cmd, { input: x.value, encoding: 'utf8', cwd });
      if (r.status === 0) {
        ok++;
        console.log(`${c.green('✓')} ${x.key} → ${env}`);
      } else {
        ko++;
        const why = (r.stderr || r.stdout || '').trim().split('\n').filter(Boolean).pop() || 'error desconocido';
        console.log(`${c.red('✗')} ${x.key} → ${env}  ${c.dim(why)}`);
      }
    }
  }

  console.log('');
  console.log(`${ok} subidas${ko ? `, ${c.red(`${ko} con error`)}` : ''}.`);
  if (ok) console.log(c.dim('Los cambios aplican a partir del próximo despliegue.'));
  if (ko) process.exitCode = 1;
}

main().catch((e) => fail(e.message));
