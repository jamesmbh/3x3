// Serves the page on this laptop only, and looks up the cube's Bluetooth address through Windows.
import http from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as store from './store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 5178;
const url = `http://localhost:${port}`;
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/cube.js': ['cube.js', 'text/javascript; charset=utf-8'],
  '/solve.js': ['solve.js', 'text/javascript; charset=utf-8'],
  '/breakdown.js': ['breakdown.js', 'text/javascript; charset=utf-8'],
  '/scrambler.js': ['scrambler.js', 'text/javascript; charset=utf-8'],
  '/smartcube.js': ['smartcube.js', 'text/javascript; charset=utf-8'],
};

// Cubes found so far (mac -> name), kept on disk because Windows only finds a cube while it is awake and unconnected.
const savedFile = path.join(here, 'cubes.json');
const seen = new Map();
try {
  for (const c of JSON.parse(readFileSync(savedFile, 'utf8'))) seen.set(c.mac, c.name);
} catch (e) {
  if (e.code !== 'ENOENT') console.error('Could not read cubes.json:', e.message);
}
const list = () => [...seen].map(([mac, name]) => ({ mac, name }));
let scanning = false;
let scanError = null;

function scan() {
  if (scanning || process.platform !== 'win32') return;
  scanning = true;
  execFile('powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'scan.ps1')],
    { timeout: 60000, windowsHide: true },
    (err, stdout) => {
      scanning = false;
      try {
        if (err) throw err;
        for (const c of JSON.parse(stdout.trim() || '[]')) seen.set(c.mac, c.name);
        scanError = null;
        if (seen.size) writeFileSync(savedFile, JSON.stringify(list(), null, 2));
      } catch (e) {
        scanError = 'Windows Bluetooth scan failed';
        console.error(scanError + ':', e.message);
      }
    });
}

const server = http.createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, url);
  if (pathname === '/api/cubes') {
    const wanted = searchParams.get('name');
    if (wanted ? ![...seen.values()].includes(wanted) : seen.size === 0) scan();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ cubes: list(), scanning, scanError }));
    return;
  }
  if (pathname === '/api/solves') {
    const reply = (code, data) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
    // Only this page may use the history: other websites can't send JSON here or fake the host name.
    if (req.headers.host !== `localhost:${port}`) return reply(403, { error: 'Wrong host' });
    try {
      if (req.method === 'GET') return reply(200, store.read());
      if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return reply(400, { error: 'Bad request' });
      let body = '';
      for await (const chunk of req.setEncoding('utf8')) {
        body += chunk;
        if (body.length > 20e6) return reply(413, { error: 'Too much data' });
      }
      return reply(200, store.change(JSON.parse(body)));
    } catch (e) {
      console.error('Solve history:', e.message);
      return reply(e instanceof SyntaxError || e instanceof TypeError ? 400 : 500, { error: e.message });
    }
  }
  const file = files[pathname];
  if (!file) { res.writeHead(404); res.end('Not found'); return; }
  try {
    const body = await readFile(path.join(here, 'docs', file[0]));
    res.writeHead(200, { 'content-type': file[1], 'cache-control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(500); res.end('Could not read ' + file[0]);
  }
});

server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Already running? Port ${port} is in use. Try opening ${url}` : e.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Cube timer: ${url}  (Ctrl+C to stop)`);
  console.log(`Solves are saved in ${store.file}`);
  if (process.argv.includes('--open')) {
    // Prefer Chrome; fall back to Edge, which ships with Windows 11. Both support Web Bluetooth.
    const chrome = ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']
      .filter((v) => process.env[v])
      .map((v) => path.join(process.env[v], 'Google/Chrome/Application/chrome.exe'))
      .find((p) => existsSync(p));
    if (chrome) spawn(chrome, [url], { stdio: 'ignore', detached: true }).unref();
    else spawn('cmd.exe', ['/c', 'start', '', `microsoft-edge:${url}`], { stdio: 'ignore', windowsHide: true });
  }
});
