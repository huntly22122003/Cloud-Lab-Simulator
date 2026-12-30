// Agent trên Windows: kéo file từ cloud về CloudDrive, đẩy file trong CloudUpload lên cloud.
// Chỉ nhận file có SHA-256 trùng với bản ghi đã ký trên blockchain (tự kiểm tra chữ ký ngay tại máy này).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { loadKey, makeTx } from '../lib/core.mjs';
import { Follower } from '../lib/follow.mjs';
import { s3 } from '../lib/s3.mjs';

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;
/** Tên trên cloud có thể chứa "..", ":" hay tên thiết bị; không cho chúng thoát khỏi thư mục đồng bộ. */
export function localPath(root, key) {
  const parts = key.split('/');
  if (parts.some(p => !p || p.startsWith('.') || /[<>:"|?*\\\x00-\x1f]/.test(p) || /[. ]$/.test(p) || RESERVED.test(p))) return null;
  return path.join(root, ...parts);
}
const stat = p => fs.statSync(p, { throwIfNoEntry: false });
const same = (s, r) => s && r && s.size === r.size && s.mtimeMs === r.mtime;
const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
async function hashFile(p) { const h = createHash('sha256'); for await (const c of fs.createReadStream(p)) h.update(c); return h.digest('hex'); }

export function createAgent({ cfg, pem, store, api, down, up, stateFile, log }) {
  const me = loadKey(pem);
  const follower = new Follower(cfg, from => api('GET', '/api/blocks?from=' + from));
  const trash = path.join(down, '.trash');
  const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : { down: {}, up: {} };
  const save = () => { fs.writeFileSync(stateFile + '.tmp', JSON.stringify(state)); fs.renameSync(stateFile + '.tmp', stateFile); };
  const told = new Map();
  const once = (key, text) => { if (told.get(key) !== text) { told.set(key, text); log(text); } };
  for (const d of [down, up, path.dirname(stateFile)]) fs.mkdirSync(d, { recursive: true });

  function setAside(file, why) {  // không bao giờ xóa hẳn dữ liệu trên máy
    fs.mkdirSync(trash, { recursive: true });
    const to = path.join(trash, `${stamp()}-${Math.random().toString(36).slice(2, 6)}-${path.basename(file)}`);
    fs.renameSync(file, to);
    log(`${why}: chuyển vào ${to}`);
  }

  async function pull() {
    const objects = await store.list(), files = follower.chain.files, used = new Set(), live = new Set();
    for (const o of objects) {
      live.add(o.key);
      const file = localPath(down, o.key);
      if (!file || used.has(file.toLowerCase())) { once(o.key, `Bỏ qua "${o.key}": tên không dùng được trên Windows`); continue; }
      used.add(file.toLowerCase());
      const rec = files.get(o.key), was = state.down[o.key], now = stat(file);
      if (rec?.type !== 'record') { once(o.key, `Chưa tải "${o.key}": chưa được ký trên blockchain`); continue; }
      if (was?.etag === o.etag && was.sha256 === rec.sha256 && same(now, was)) continue;
      const tag = o.etag + rec.sha256;
      if (state.reject?.[o.key] === tag) continue;  // bản này đã kiểm tra và bị từ chối
      const part = file + '.part';
      try {
        if (now && await hashFile(file) === rec.sha256 && o.size === now.size) {
          // file trên máy đã đúng; vẫn phải kiểm tra bản trên cloud nếu nó vừa đổi
          if (was?.etag === o.etag || !was) { state.down[o.key] = { etag: o.etag, sha256: rec.sha256, size: now.size, mtime: now.mtimeMs }; save(); continue; }
        }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const h = createHash('sha256');
        await pipeline(await store.get(o.key), new Transform({ transform(c, _, cb) { h.update(c); cb(null, c); } }), fs.createWriteStream(part));
        if (h.digest('hex') !== rec.sha256) {
          fs.rmSync(part);
          // Có thể file vừa được ghi đè và chữ ký mới chưa kịp vào chuỗi: đợi 30 giây rồi mới kết luận
          const first = told.get('wait:' + o.key + tag) ?? Date.now();
          told.set('wait:' + o.key + tag, first);
          if (Date.now() - first > 30000) { (state.reject ??= {})[o.key] = tag; save(); log(`TỪ CHỐI "${o.key}": nội dung trên cloud không khớp chữ ký, giữ nguyên bản trên máy`); }
          continue;
        }
        if (now && !same(now, was)) setAside(file, `"${o.key}" đã bị sửa trên máy này`);
        fs.renameSync(part, file);
        const s = stat(file);
        state.down[o.key] = { etag: o.etag, sha256: rec.sha256, size: s.size, mtime: s.mtimeMs };
        delete state.reject?.[o.key];
        save();
        told.delete(o.key);
        log(`Đã tải "${o.key}" (${s.size} byte), chữ ký của ${rec.signer} ở khối ${rec.height} hợp lệ`);
      } catch (e) { fs.rmSync(part, { force: true }); once(o.key, `Lỗi khi tải "${o.key}": ${e.message}`); }
    }
    for (const key of Object.keys(state.down)) {
      if (live.has(key)) continue;
      if (files.get(key)?.type !== 'delete') { once(key, `"${key}" biến mất khỏi cloud mà không có lệnh xóa đã ký, giữ lại bản trên máy`); continue; }
      const file = localPath(down, key);
      if (stat(file)) setAside(file, `"${key}" đã bị xóa trên cloud`);
      delete state.down[key]; save();
    }
  }

  function* walk(dir, base = '') {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.name.startsWith('.')) continue;
      if (d.isDirectory()) yield* walk(path.join(dir, d.name), base + d.name + '/');
      else if (d.isFile()) yield base + d.name;
    }
  }
  async function push() {
    for (const key of walk(up)) {
      const file = path.join(up, ...key.split('/')), s = stat(file);
      if (!s || same(s, state.up[key]) || Date.now() - s.mtimeMs < 2000) continue;  // đợi file ghi xong
      try {
        const d = await api('GET', '/api/disk');
        if (!d.free) throw new Error('chưa biết dung lượng máy ảo');
        if (s.size > d.free - d.reserve) { once('up:' + key, `MÁY ẢO THIẾU DUNG LƯỢNG: không đẩy "${key}" (còn ${(d.free / 2 ** 30).toFixed(1)} GB)`); continue; }
        const h = createHash('sha256');
        const tee = new Transform({ transform(c, _, cb) { h.update(c); cb(null, c); } });
        await Promise.all([pipeline(fs.createReadStream(file), tee), store.put(key, tee, s.size)]);
        const r = await api('POST', '/api/tx', makeTx(cfg, me, { key, sha256: h.digest('hex'), size: s.size }));
        state.up[key] = { size: s.size, mtime: s.mtimeMs }; save();
        told.delete('up:' + key);
        log(`Đã đẩy "${key}" và ký bằng khóa của máy này${r.confirmed ? '' : ' (chờ xác nhận)'}`);
      } catch (e) { once('up:' + key, `Lỗi khi đẩy "${key}": ${e.message}`); }
    }
  }
  return { follower, state, async tick() { await push(); await follower.sync(); await pull(); } };
}

if (import.meta.main) {
  const root = path.resolve(import.meta.dirname, '..'), secret = path.join(root, '.secrets'), data = path.join(import.meta.dirname, 'data');
  fs.mkdirSync(data, { recursive: true });
  const conf = JSON.parse(fs.readFileSync(path.join(secret, 'agent.json'), 'utf8'));
  const log = text => { const line = `${new Date().toLocaleString('sv')} ${text}`; console.log(line); fs.appendFileSync(path.join(data, 'agent.log'), line + '\n'); };
  const auth = 'Basic ' + Buffer.from('winhost:' + conf.password).toString('base64');
  const api = async (method, p, body) => {
    const r = await fetch(conf.api + p, { method, body: body && JSON.stringify(body), headers: { authorization: auth, 'x-app': '1' }, signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'máy chủ trả về ' + r.status);
    return j;
  };
  const pidFile = path.join(data, 'agent.pid');
  fs.writeFileSync(pidFile, String(process.pid));
  const agent = createAgent({ cfg: JSON.parse(fs.readFileSync(path.join(secret, 'chain.json'), 'utf8')), pem: fs.readFileSync(path.join(secret, 'winhost.pem')),
    store: s3(conf.s3), api, down: path.resolve(root, '..', 'CloudDrive'), up: path.resolve(root, '..', 'CloudUpload'), stateFile: path.join(data, 'state.json'), log });
  log('Agent bắt đầu');
  for (let bad = ''; ;) {
    try { await agent.tick(); if (bad) log('Đã nối lại với cloud'); bad = ''; }
    catch (e) { const t = e.cause?.code || e.message; if (t !== bad) log('Chưa đồng bộ được: ' + t); bad = t; }
    await new Promise(r => setTimeout(r, 2000));
    if (fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8').trim() !== String(process.pid)) { log('Đã có agent mới hơn, bản này dừng'); process.exit(0); }
    if (fs.existsSync(path.join(data, 'stop'))) { fs.rmSync(path.join(data, 'stop')); fs.rmSync(pidFile, { force: true }); log('Agent dừng'); process.exit(0); }
  }
}
