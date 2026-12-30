// Một node blockchain: nói chuyện ngang hàng (P2P) với các node khác qua TCP, đào khối và giữ bản sao của chuỗi.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Chain, blockHash, draft, hasWork, loadKey, seal, sign, txError, verify } from '../lib/core.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const LINE_MAX = 32 << 20, BATCH_BYTES = 8 << 20, POOL_MAX = 5000;

export function startNode({ name, cfg, pem, dataDir, peers, p2pPort, apiPort, host = '0.0.0.0', log = console.log }) {
  const me = loadKey(pem);
  if (cfg.validators[name] !== me.pub) throw new Error(`Khóa của ${name} không khớp cấu hình`);
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'blocks.jsonl');
  const chain = new Chain(cfg);
  const pool = new Map();    // id -> giao dịch chờ vào khối
  const links = new Set();   // kết nối đã xác thực
  let stopped = false;

  // ---- Lưu trữ. Khối hỏng hoặc bị sửa trên đĩa sẽ bị bỏ, rồi lấy lại từ node khác ----
  const rewrite = () => {
    fs.writeFileSync(file + '.tmp', chain.blocks.slice(1).map(b => JSON.stringify(b) + '\n').join(''));
    fs.renameSync(file + '.tmp', file);
  };
  if (fs.existsSync(file)) {
    try {
      for (const line of fs.readFileSync(file, 'utf8').split('\n')) if (line) chain.push(JSON.parse(line));
    } catch (e) {
      log(`Dữ liệu trên đĩa sai (${e.message}). Giữ đến khối ${chain.head.height}, phần sau lấy lại từ node khác`);
      fs.copyFileSync(file, file + '.hong');  // giữ lại bản hỏng để xem xét
      rewrite();
    }
  }
  log(`${name}: nạp ${chain.head.height} khối`);

  // ---- P2P ----
  const say = (l, msg) => l.sock.write(JSON.stringify(msg) + '\n');
  const all = (msg, except) => { for (const l of links) if (l !== except) say(l, msg); };
  const headMsg = () => ({ t: 'head', height: chain.head.height, hash: chain.head.hash });
  const locator = () => {
    const out = [];
    for (let h = chain.head.height, step = 1; h > 0; h -= step) { out.push(chain.blocks[h].hash); if (out.length > 10) step *= 2; }
    return [...out, chain.blocks[0].hash];
  };

  function addTx(t, from) {
    if (chain.ids.has(t?.id) || pool.has(t?.id)) return '';
    const e = txError(cfg, t) || chain.ledger.error(t, chain.head.height + 1) || (pool.size >= POOL_MAX ? 'hàng chờ đầy' : '');
    if (e) return e;
    pool.set(t.id, t);
    all({ t: 'tx', tx: t }, from);
    return '';
  }
  function adopted(dropped, from, count) {
    for (const id of pool.keys()) if (chain.ids.has(id)) pool.delete(id);
    for (const t of dropped) pool.set(t.id, t);
    if (dropped.reorg || count > 1) rewrite(); else fs.appendFileSync(file, JSON.stringify(chain.head) + '\n');
    all(headMsg(), from);
  }
  function takeBlocks(list, from) {
    const was = chain.head.hash;
    const dropped = chain.adopt(list);
    if (!dropped) return;
    dropped.reorg = list[0].prev !== was;
    if (dropped.reorg) log(`${name}: đổi nhánh từ khối ${list[0].height}`);
    adopted(dropped, from, list.length);
    log(`${name}: nhận khối ${chain.head.height} từ ${from.name}`);
  }

  function handle(l, m) {
    if (m.t === 'hi') return say(l, { t: 'auth', name, pub: me.pub, sig: sign(me, `p2p|${chain.blocks[0].hash}|${m.nonce}`) });
    if (m.t === 'auth') {
      if (m.name === name || cfg.validators[m.name] !== m.pub || !verify(m.pub, `p2p|${chain.blocks[0].hash}|${l.nonce}`, m.sig)) throw new Error('node lạ, từ chối');
      for (const old of links) if (old.name === m.name) old.sock.destroy();  // kết nối cũ bị treo
      l.name = m.name;
      links.add(l);
      log(`${name}: nối với ${m.name}`);
      say(l, headMsg());
      for (const t of pool.values()) say(l, { t: 'tx', tx: t });
      return;
    }
    if (!l.name) throw new Error('chưa xác thực');
    if (m.t === 'tx') addTx(m.tx, l);
    else if (m.t === 'head') { if (chain.better(m.height, m.hash)) say(l, { t: 'get', have: locator() }); }
    else if (m.t === 'get') {
      const have = new Set(m.have);
      let at = chain.head.height;
      while (at > 0 && !have.has(chain.blocks[at].hash)) at--;
      const list = [];
      for (let i = at + 1, size = 0; i < chain.blocks.length && size < BATCH_BYTES; i++) { list.push(chain.blocks[i]); size += JSON.stringify(chain.blocks[i]).length; }
      if (list.length) say(l, { t: 'blocks', list });
    }
    else if (m.t === 'blocks') takeBlocks(m.list, l);
  }

  function attach(sock) {
    const l = { sock, nonce: randomBytes(16).toString('hex'), name: '' };
    let parts = [], size = 0;
    sock.setTimeout(20000, () => sock.destroy());
    sock.on('error', () => {});
    sock.on('close', () => { if (links.delete(l)) log(`${name}: mất kết nối ${l.name}`); });
    sock.on('data', data => {
      try {
        for (let i; (i = data.indexOf(10)) >= 0; data = data.subarray(i + 1)) {
          const line = Buffer.concat([...parts, data.subarray(0, i)]).toString();
          parts = []; size = 0;
          handle(l, JSON.parse(line));
        }
        parts.push(data); size += data.length;
        if (size > (l.name ? LINE_MAX : 4096)) throw new Error('tin quá dài');
      } catch (e) { log(`${name}: ngắt ${l.name || 'node chưa rõ'}: ${e.message}`); sock.destroy(); }
    });
    say(l, { t: 'hi', nonce: l.nonce });
    return l;
  }
  // Mỗi cặp node chỉ cần một đường nối: node có tên nhỏ hơn chủ động gọi
  async function dial(peer) {
    while (!stopped) {
      const [h, p] = peer.addr.split(':');
      const sock = net.connect({ host: h, port: +p });
      attach(sock);
      await new Promise(r => sock.once('close', r));
      await sleep(1000);
    }
  }

  // ---- Đào khối: chỉ chạy khi có giao dịch, và khi nối được với đa số node ----
  const majority = () => (links.size + 1) * 2 > Object.keys(cfg.validators).length;
  async function mine() {
    while (!stopped) {
      if (!pool.size || !majority()) { await sleep(150); continue; }
      const prev = chain.head, { good, bad } = chain.pick(pool.values());
      for (const id of bad) pool.delete(id);
      if (!good.length) continue;
      const b = draft(cfg, me, prev, good);
      b.nonce = Math.floor(Math.random() * 2 ** 40);
      while (!stopped && chain.head === prev) {
        let found = false;
        for (let i = 0; i < 2000 && !found; i++) { b.nonce++; b.hash = blockHash(b); found = hasWork(b.hash, cfg.bits); }
        if (found) {
          chain.push(seal(cfg, me, b));
          adopted([], null, 1);
          log(`${name}: tạo khối ${chain.head.height} (${b.txs.length} giao dịch)`);
          break;
        }
        await new Promise(setImmediate);
      }
    }
  }

  // ---- API nội bộ ----
  const api = http.createServer((req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    const u = new URL(req.url, 'http://x');
    if (req.method === 'GET' && u.pathname === '/status') {
      const d = fs.statfsSync(dataDir);
      return reply(200, { name, height: chain.head.height, hash: chain.head.hash, peers: [...links].map(l => l.name).sort(), pool: pool.size,
        disk: { free: d.bavail * d.bsize, total: d.blocks * d.bsize } });
    }
    if (req.method === 'GET' && u.pathname === '/blocks') {
      const from = Math.max(0, +u.searchParams.get('from') || 0);
      return reply(200, chain.blocks.slice(from, from + 500));
    }
    if (req.method === 'POST' && u.pathname === '/tx') {
      let s = '';
      req.on('data', c => { s += c; if (s.length > 8192) req.destroy(); });
      return req.on('end', () => {
        let e; try { e = addTx(JSON.parse(s)); } catch { e = 'JSON sai'; }
        reply(e ? 400 : 200, e ? { error: e } : { ok: true });
      });
    }
    reply(404, {});
  });

  const p2p = net.createServer(attach);
  p2p.listen(p2pPort, host);
  api.listen(apiPort, host);
  for (const p of peers) if (name < p.name) dial(p);
  const beat = setInterval(() => all(headMsg()), 3000);
  mine();
  return {
    chain, pool, links, addTx,
    stop() { stopped = true; clearInterval(beat); p2p.close(); api.close(); api.closeAllConnections(); for (const l of links) l.sock.destroy(); },
  };
}

if (import.meta.main) {
  const e = process.env;
  const cfg = JSON.parse(fs.readFileSync(e.CHAIN_CONFIG, 'utf8'));
  const names = Object.keys(cfg.validators).filter(n => n !== e.NODE_NAME);
  const node = startNode({
    name: e.NODE_NAME, cfg, pem: fs.readFileSync(e.KEY_FILE), dataDir: e.DATA_DIR, p2pPort: 7000, apiPort: 8080,
    peers: names.map(n => ({ name: n, addr: `${n}.${e.PEER_DOMAIN}:7000` })),
  });
  process.on('SIGTERM', () => { node.stop(); process.exit(0); });
}
