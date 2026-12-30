// Máy chủ của trang cloud: phục vụ giao diện, kho chung của admin và API cho agent Windows.
// Tài khoản, tài sản blockchain và chữ ký chuyển giao nằm ở vault.mjs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { loadKey, makeTx } from '../lib/core.mjs';
import { Follower } from '../lib/follow.mjs';
import { s3 } from '../lib/s3.mjs';
import { MAX_FILE, createVault } from './vault.mjs';
import { Bad, fileHeaders, readJson, sendJson, sendStatic } from './http.mjs';

const E = process.env;
const cfg = JSON.parse(fs.readFileSync(E.CHAIN_CONFIG, 'utf8'));
const me = loadKey(fs.readFileSync(E.KEY_FILE));
const bucket = name => s3({ endpoint: E.S3_ENDPOINT, accessKey: E.S3_ACCESS_KEY, secretKey: E.S3_SECRET_KEY, bucket: name });
const store = bucket(E.S3_BUCKET), vaultStore = bucket('vault');  // khóa S3 của Windows không vào được bucket vault
const NODES = E.CHAIN_NODES.split(',');
if (!E.ADMIN_PASSWORD || !E.AGENT_PASSWORD) throw new Error('Thiếu ADMIN_PASSWORD hoặc AGENT_PASSWORD');
const RESERVE = 5 * 2 ** 30;        // luôn chừa 5 GB cho máy ảo
const RECHECK = 10 * 60 * 1000;     // băm lại toàn bộ kho mỗi 10 phút
const sleep = ms => new Promise(r => setTimeout(r, ms));
const digest = s => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));

// ---- Blockchain ----
let nodes = [], objects = [], problem = 'Đang khởi động', lastFull = 0;
const hashes = new Map();           // key -> {etag, sha256}
const ask = async (n, p, opt) => { const r = await fetch(n + p, { ...opt, signal: AbortSignal.timeout(4000) }); return { ok: r.ok, body: await r.json() }; };
async function refreshNodes() {
  nodes = await Promise.all(NODES.map(async n => {
    const name = new URL(n).hostname.split('.')[0];
    try { return { up: true, url: n, ...(await ask(n, '/status')).body }; } catch { return { up: false, url: n, name }; }
  }));
}
const follower = new Follower(cfg, async from => {
  const best = nodes.filter(n => n.up).sort((a, b) => b.height - a.height)[0];
  if (!best) throw new Error('Không có node blockchain nào trả lời');
  return (await ask(best.url, '/blocks?from=' + from)).body;
});
let syncing = null, synced = false;
const sync = () => syncing ??= (async () => { await refreshNodes(); await follower.sync(); synced = true; })().finally(() => { syncing = null; });

/** Gửi cho node đầu tiên trả lời. Không node nào trả lời (đang khởi động lại) thì thử tiếp trong 25 giây; gửi lại cùng giao dịch là vô hại. */
async function submit(tx) {
  for (const end = Date.now() + 25000; ; await sleep(1000)) {
    let refused = null;
    for (const n of NODES) {
      let r; try { r = await ask(n, '/tx', { method: 'POST', body: JSON.stringify(tx) }); } catch { continue; }
      if (r.ok) return;
      refused = new Error(r.body.error);
    }
    if (refused) throw refused;
    if (Date.now() > end) throw new Bad(503, 'Không có node blockchain nào trả lời');
  }
}
async function confirmed(id) {
  for (const end = Date.now() + 10000; Date.now() < end; await sleep(200)) { await sync(); if (follower.chain.ids.has(id)) return true; }
  return false;
}
/** Bao nhiêu node đã có khối này? Đợi ngắn để khối lan hết mạng P2P. */
async function replicas(height) {
  const count = () => nodes.filter(n => n.up && n.height >= height).length;
  for (let i = 0; i < 8 && count() < NODES.length; i++) { await sleep(250); await sync().catch(() => {}); }
  return { ok: count(), total: NODES.length };
}
async function signFile(fields) { const tx = makeTx(cfg, me, fields); await submit(tx); return confirmed(tx.id); }

// ---- Đối chiếu kho với chuỗi ----
async function hashObject(key) {
  const res = await store.get(key), h = createHash('sha256');
  let size = 0;
  for await (const c of res) { h.update(c); size += c.length; }
  return { etag: (res.headers.etag || '').replaceAll('"', ''), sha256: h.digest('hex'), size };
}
async function audit() {
  objects = await store.list();
  const full = Date.now() - lastFull > RECHECK;
  if (full) lastFull = Date.now();
  const live = new Set(objects.map(o => o.key));
  for (const k of hashes.keys()) if (!live.has(k)) hashes.delete(k);
  for (const o of objects) {
    if (!full && hashes.get(o.key)?.etag === o.etag) continue;
    try { hashes.set(o.key, await hashObject(o.key)); } catch (e) { hashes.set(o.key, { etag: o.etag, sha256: 'không đọc được: ' + e.message }); }
  }
}
function fileList() {
  const files = follower.chain.files, seen = new Set();
  const out = objects.map(o => {
    seen.add(o.key);
    const rec = files.get(o.key), h = hashes.get(o.key);
    const signed = rec?.type === 'record';
    const status = !signed ? 'unsigned' : h?.etag !== o.etag ? 'checking' : h.sha256 === rec.sha256 ? 'ok' : 'bad';
    return { key: o.key, size: o.size, time: o.time, status, ...(signed && { sha256: rec.sha256, signer: rec.signer, height: rec.height }) };
  });
  for (const [key, r] of files) if (r.type === 'record' && !seen.has(key)) out.push({ key, size: r.size, time: r.ts, status: 'missing', sha256: r.sha256, signer: r.signer, height: r.height });
  return out.sort((a, b) => a.key < b.key ? -1 : 1);
}
const disk = () => nodes.find(n => n.disk)?.disk ?? null;
function checkSpace(size) {
  const d = disk();
  if (!d) throw new Bad(503, 'Chưa biết dung lượng đĩa của máy ảo');
  if (size > d.free - RESERVE) throw new Bad(507, 'Máy ảo sắp hết dung lượng, không nhận file này');
}
const vault = createVault({ cfg, me, store: vaultStore, chain: () => follower.chain, submit, confirmed, replicas, checkSpace, ready: () => synced, isAdmin: pw => same(pw, E.ADMIN_PASSWORD) });

(async () => {
  for (;;) {
    try { await store.createBucket(); await vaultStore.createBucket(); await sync(); break; } catch (e) { problem = e.message; await sleep(2000); }
  }
  for (;;) {
    try { await Promise.all([sync(), audit()]); await vault.ensureAdmin(E.ADMIN_PASSWORD); await vault.patrol(); problem = ''; } catch (e) { problem = e.message; }
    await sleep(3000);
  }
})();

// ---- HTTP ----
/** Agent trên Windows dùng tài khoản máy riêng (Basic). Người dùng thì đăng nhập ở trang /cloud/login. */
const isAgent = req => same(req.headers.authorization || '', 'Basic ' + Buffer.from('winhost:' + E.AGENT_PASSWORD).toString('base64'));
const PAGES = {
  '/login': ['login.html', 'text/html'], '/': ['console.html', 'text/html'], '/login.js': ['login.js', 'text/javascript'],
  '/console.js': ['console.js', 'text/javascript'], '/console.css': ['console.css', 'text/css'], '/icon.svg': ['icon.svg', 'image/svg+xml'],
};
const page = (res, p) => sendStatic(res, PAGES[p][1], fs.readFileSync(path.join(E.UI_DIR || import.meta.dirname, PAGES[p][0])));
const go = (res, location) => { res.writeHead(302, { location, 'cache-control': 'no-store' }); res.end(); };
const goodKey = k => typeof k === 'string' && k.length > 0 && Buffer.byteLength(k) <= 900 && !/[\\\x00-\x1f]/.test(k) && k.split('/').every(p => p && p !== '.' && p !== '..');

async function route(req, res) {
  const u = new URL(req.url, 'http://x');
  const json = (code, body) => sendJson(res, body, {}, code);
  const at = req.method + ' ' + u.pathname, agent = isAgent(req);
  if (at === 'GET /healthz') return json(200, { ok: true });
  // Chỉ nhận khách khi đã đọc xong blockchain. Quá 40 giây thì vẫn mở, để admin vào xem được lỗi
  if (at === 'GET /readyz') return json(synced || process.uptime() > 40 ? 200 : 503, { ok: synced });
  if (at === 'GET /vault' || at === 'GET /vault/') return go(res, '/cloud/');  // địa chỉ cũ
  if (req.method === 'GET' && Object.hasOwn(PAGES, u.pathname)) {
    const inside = Boolean(vault.session(req));
    if (u.pathname === '/' && !inside) return go(res, 'login');
    if (u.pathname === '/login' && inside) return go(res, './');
    return page(res, u.pathname);
  }
  if (req.method !== 'GET' && req.headers['x-app'] !== '1') throw new Bad(403, 'Thiếu X-App');  // chặn trang web khác gửi giả

  // Agent trên Windows chỉ được dùng ba API này
  if (agent) {
    if (at === 'GET /api/blocks') { await sync(); const from = Math.max(0, +u.searchParams.get('from') || 0); return json(200, follower.chain.blocks.slice(from, from + 500)); }
    if (at === 'GET /api/disk') return json(200, { ...disk(), reserve: RESERVE });
    if (at === 'POST /api/tx') { const tx = await readJson(req); await submit(tx); return json(200, { confirmed: await confirmed(tx.id) }); }
    throw new Bad(403, 'Tài khoản này không có quyền');
  }
  if (await vault.handle(req, res, u)) return;
  const session = vault.session(req, at !== 'GET /api/state'), admin = session?.name === 'admin';
  if (!session) throw new Bad(401, 'Chưa đăng nhập');
  if (!admin) throw new Bad(403, 'Tài khoản này không có quyền');

  if (at === 'GET /api/state') {
    const c = follower.chain;
    return json(200, { problem, files: fileList(), disk: disk(), reserve: RESERVE, bucket: E.S3_BUCKET,
      nodes: nodes.map(({ url, disk, ...n }) => n),
      blocks: c.blocks.slice(-12).reverse().map(b => ({ height: b.height, hash: b.hash, ts: b.ts, by: Object.keys(cfg.validators).find(n => cfg.validators[n] === b.validator) || 'khối gốc', txs: b.txs.map(t => ({ type: t.type, key: t.key })) })) });
  }
  const key = u.searchParams.get('key');
  if (!goodKey(key)) throw new Bad(400, 'Tên file không hợp lệ');
  if (at === 'GET /api/file') {
    const f = await store.get(key);
    res.writeHead(200, fileHeaders(key.split('/').pop(), f.headers['content-length']));
    return pipeline(f, res);
  }
  if (at === 'PUT /api/file') {
    const size = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(size) || size < 0) throw new Bad(411, 'Thiếu Content-Length');
    checkSpace(size);
    const h = createHash('sha256');
    const tee = new Transform({ transform(c, _, cb) { h.update(c); cb(null, c); } });
    const [, stored] = await Promise.all([pipeline(req, tee), store.put(key, tee, size)]);
    const sha256 = h.digest('hex');
    return json(200, { sha256, confirmed: await signFile({ key, sha256, size }) });
  }
  if (at === 'POST /api/sign') {  // "chấp nhận bản hiện tại"
    const { sha256, size } = await hashObject(key);
    return json(200, { sha256, confirmed: await signFile({ key, sha256, size }) });
  }
  if (at === 'POST /api/give') {  // chuyển hẳn file từ kho chung sang blockchain của người khác
    const rec = follower.chain.files.get(key), res = await store.get(key), parts = [];
    if (Number(res.headers['content-length']) > MAX_FILE) { res.destroy(); throw new Bad(413, `Mỗi tài sản tối đa ${MAX_FILE >> 20} MB`); }
    for await (const c of res) parts.push(c);
    const data = Buffer.concat(parts);
    if (rec?.type !== 'record' || createHash('sha256').update(data).digest('hex') !== rec.sha256) throw new Bad(409, 'File chưa ký hoặc không khớp chữ ký, chưa chuyển được');
    const r = await vault.give(session, key.split('/').pop(), data, u.searchParams.get('to') ?? '');
    if (!r.confirmed) throw new Bad(503, 'Blockchain chưa xác nhận. File vẫn còn trong kho chung');
    // Người nhận đã giữ quyền rồi mới xóa bản không mã hóa, và chỉ xóa nếu nó chưa bị ghi đè trong lúc chuyển
    if (follower.chain.files.get(key)?.id !== rec.id) throw new Bad(409, 'Đã chuyển, nhưng file trong kho chung vừa có bản mới nên được giữ lại');
    await store.remove(key);
    return json(200, { confirmed: await signFile({ type: 'delete', key }) });
  }
  if (at === 'DELETE /api/file') { await store.remove(key); return json(200, { confirmed: await signFile({ type: 'delete', key }) }); }
  throw new Bad(404, 'Không có');
}

const server = http.createServer((req, res) => route(req, res).catch(e => {
  if (!e.code || e.code >= 500 || typeof e.code === 'string') console.log(req.method, req.url.split('?')[0], e.message);
  if (res.headersSent) return res.destroy();
  res.writeHead(typeof e.code === 'number' ? e.code : 502, { 'content-type': 'application/json', connection: 'close' });
  res.end(JSON.stringify({ error: e.message }));
}));
server.requestTimeout = 0;  // file lớn có thể tải lâu
server.listen(+E.PORT || 8080, () => console.log('cloud console sẵn sàng'));
// Làm nốt các yêu cầu đang chạy rồi mới thoát
process.on('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 20000).unref(); });
