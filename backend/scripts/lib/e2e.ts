/**
 * Shared harness for the menu / voucher / profile e2e scripts: the same spawn-a-real-server
 * pattern as booking-e2e.ts, kept in one place so the three new suites do not copy it.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

let passed = 0;
let failed = 0;
const knownBugs: string[] = [];

export function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}

/**
 * Pins down CURRENT behaviour that is a real, reported bug. Passes while the bug is there;
 * when someone fixes it this fails loudly, so the fix and the test are updated together.
 */
export function knownBug(name: string, bugStillThere: unknown) {
  if (bugStillThere) { knownBugs.push(name); console.log(`  ⚠ KNOWN BUG: ${name}`); }
  else { failed++; console.log(`  ✗ KNOWN BUG no longer reproduces — update this test: ${name}`); }
}

export async function run(port: number, body: (call: Call) => Promise<void>) {
  const base = `http://127.0.0.1:${port}/api`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-e2e-'));
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(), // backend/
    env: {
      ...process.env, PORT: String(port), DATA_DIR: dataDir, JWT_SECRET: 'e2e-secret', NODE_ENV: 'test',
      LOCALITY_OSM_ENABLED: 'false', LOCALITY_SOURCES: 'mock_dev', GEMINI_API_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  server.stdout.on('data', d => (log += d));
  server.stderr.on('data', d => (log += d));
  const call: Call = async (method, url, reqBody, token, extraHeaders) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extraHeaders || {}) },
      body: reqBody !== undefined ? JSON.stringify(reqBody) : undefined
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
  };
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      up = await fetch(`${base}/health`).then(r => r.ok, () => false);
      if (!up) await new Promise(r => setTimeout(r, 200));
    }
    if (!up) throw new Error('server did not start\n' + log);
    await body(call);
  } catch (e) {
    failed++;
    console.error(e, '\n--- server log ---\n' + log.slice(-3000));
  } finally {
    server.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  console.log(`\n${passed} passed, ${failed} failed${knownBugs.length ? `, ${knownBugs.length} known bug(s) pinned` : ''}`);
  process.exit(failed ? 1 : 0);
}

export type Call = (method: string, url: string, body?: unknown, token?: string, headers?: Record<string, string>) => Promise<{ status: number; data: any }>;

let seq = 0;
/** Registers a shop and returns its token and shop id. Phones must be unique per run. */
export async function newShop(call: Call, name: string) {
  const n = String(++seq).padStart(2, '0');
  const r = await call('POST', '/shop/auth/register', {
    owner_name: `Chủ ${name}`, phone: `09040001${n}`, email: `shop${n}@e2e.vn`, password: 'shoppass',
    shop: { name, address: `${n} Lê Lợi, Quận 1, TP.HCM` }
  });
  if (r.status !== 201 && r.status !== 200) throw new Error('shop register failed ' + JSON.stringify(r));
  return { token: r.data.token as string, shopId: r.data.shop.id as string };
}

export async function newCustomer(call: Call, name: string) {
  const n = String(++seq).padStart(2, '0');
  const phone = `09050002${n}`, email = `cus${n}@e2e.vn`;
  const r = await call('POST', '/customer/auth/register', { name, phone, email, password: 'custpass' });
  if (r.status !== 201 && r.status !== 200) throw new Error('customer register failed ' + JSON.stringify(r));
  return { token: r.data.token as string, id: r.data.user.id as string, phone, email };
}
