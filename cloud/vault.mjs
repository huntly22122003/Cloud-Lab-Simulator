// Tài khoản và tài sản blockchain.
// - Mỗi tài sản mã hóa cho đúng một người giữ. Chuyển đi thì mã hóa lại bằng khóa mới, người cũ mất tài sản.
// - Người chuyển giữ lại CHỮ KÝ CHUYỂN GIAO trong ví của mình; blockchain chỉ lưu mã băm của nó.
//   Người nhận muốn chuyển tiếp phải trình đúng chữ ký đó, và mọi node P2P tự đối chiếu.
// - Chữ ký biến mất khỏi ví bên chuyển: tài sản bị coi là ăn cắp, người giữ bị phong tỏa, admin nhận vụ việc.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scrypt } from 'node:crypto';
import { Readable } from 'node:stream';
import { accountCode, isVault, loadKey, makeTx, receiptText, sha, sign } from '../lib/core.mjs';
import { Bad, fileHeaders, readBody, readJson, sendJson } from './http.mjs';

export const MAX_FILE = 20 << 20;
const HOUR = 60 * 60 * 1000, IDLE = HOUR, COOKIE = 'vault_sid';
const NAME = /^[a-z0-9]{2,20}$/, RESERVED = ['admin', 'root', 'system', 'hethong', 'console', 'winhost'];
const SIGNUPS_PER_HOUR = 30;
const MASS_LOSS = 3;  // mất nhiều chữ ký cùng lúc thì nghi kho hỏng, không tự khóa ai
const THEFT = 'Cảnh báo từ blockchain: đây là blockchain ăn cắp. Không tìm thấy chữ ký chuyển giao của bên chuyển. Tài khoản đã bị phong tỏa và admin đang xem xét.';

// ---- Mã hóa ----
function lock(key, plain, aad) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function unlock(key, box, aad) {
  const d = createDecipheriv('aes-256-gcm', key, box.subarray(0, 12)).setAAD(Buffer.from(aad)).setAuthTag(box.subarray(12, 28));
  return Buffer.concat([d.update(box.subarray(28)), d.final()]);
}
const xpub = x => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
const xOf = key => createPublicKey(key).export({ format: 'jwk' }).x;
const wrapKey = (priv, pub, eph, to) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey: priv, publicKey: pub }), eph + to, 'cloudlab-vault', 32));
const b64 = b => b.toString('base64');
const EMPTY = Buffer.alloc(0);

/** Gói dữ liệu cho một người: một dòng tiêu đề JSON rồi tới nội dung mã hóa. */
export function pack(id, to, meta, data = EMPTY) {
  const dek = randomBytes(32), eph = generateKeyPairSync('x25519').privateKey, ex = xOf(eph);
  const head = { eph: ex, key: b64(lock(wrapKey(eph, xpub(to), ex, to), dek, id)), meta: b64(lock(dek, JSON.stringify(meta), id + 'meta')) };
  return Buffer.concat([Buffer.from(JSON.stringify(head) + '\n'), lock(dek, data, id + 'data')]);
}
function openHead(id, box, line) {
  const h = JSON.parse(line), dek = unlock(wrapKey(box.key, xpub(h.eph), h.eph, box.pub), Buffer.from(h.key, 'base64'), id);
  return { dek, meta: JSON.parse(unlock(dek, Buffer.from(h.meta, 'base64'), id + 'meta')) };
}
export function unpack(id, box, blob) {
  const nl = blob.indexOf(10), { dek, meta } = openHead(id, box, blob.subarray(0, nl).toString());
  return { meta, data: unlock(dek, blob.subarray(nl + 1), id + 'data') };
}
const loadBox = pem => { const key = createPrivateKey(pem); return { key, pub: xOf(key) }; };

export function createVault({ cfg, me, store, chain, submit, confirmed, replicas = async () => null, isAdmin, ready = () => true, checkSpace = () => {}, now = Date.now, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const sessions = new Map(), fails = new Map(), heads = new Map(), signups = [];
  const wallet = new Map();    // chữ ký đang có trong kho: khóa -> etag
  const checked = new Map();   // chữ ký đã đối chiếu đúng: khóa -> etag
  const strikes = new Map();   // tài sản -> số lần liên tiếp không thấy chữ ký
  const listed = new Set();    // tài khoản đã có trong danh bạ
  const code = name => accountCode(cfg, name), ADMIN = code('admin');
  const blobAt = (id, hash) => `assets/${id}/${hash}`, sigAt = (from, receipt) => `receipts/${from}/${receipt}`;
  // Làm lần lượt từng việc nặng, để máy ảo ít RAM không bị quá tải
  let queue = Promise.resolve();
  const alone = job => { const r = queue.then(job); queue = r.catch(() => {}); return r; };
  const kdf = (pw, salt) => new Promise((ok, no) => scrypt(pw.normalize('NFC'), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 }, (e, k) => e ? no(e) : ok(k)));

  // ---- Kho ----
  async function readAll(key) { const parts = []; for await (const c of await store.get(key)) parts.push(c); return Buffer.concat(parts); }
  const missing = e => /^S3 trả về 404/.test(e.message);
  /** null nếu không có. Kho hỏng thì báo lỗi riêng, không được nhầm thành "không có". */
  const readMaybe = key => readAll(key).catch(e => { if (missing(e)) return null; throw new Bad(503, 'Kho lưu trữ chưa sẵn sàng, hãy thử lại sau vài giây'); });
  const write = (key, buf) => store.put(key, Readable.from([buf]), buf.length);
  async function send(k, fields) { const tx = makeTx(cfg, k, fields); await submit(tx); return confirmed(tx.id); }

  // ---- Tài khoản ----
  async function readKeys(name, pw) {
    const raw = await readMaybe(`accounts/${code(name)}`);
    if (!raw) return null;
    try { const a = JSON.parse(raw); return JSON.parse(unlock(await kdf(pw, Buffer.from(a.salt, 'base64')), Buffer.from(a.sealed, 'base64'), code(name))); } catch { return null; }
  }
  async function writeKeys(name, pw, keys) {
    const salt = randomBytes(16);
    await write(`accounts/${code(name)}`, Buffer.from(JSON.stringify({ salt: b64(salt), sealed: b64(lock(await kdf(pw, salt), JSON.stringify(keys), code(name))) })));
  }
  const person = (name, k) => ({ name, code: code(name), sign: loadKey(k.sign), box: loadBox(k.box) });
  async function makeAccount(name, pw) {
    if (chain().accounts.has(code(name))) throw new Bad(409, 'Tên này đã có người dùng');
    // Lần trước có thể đã lưu khóa nhưng chưa kịp ghi vào blockchain: dùng lại khóa đó
    let keys = await readKeys(name, pw);
    if (!keys) {
      const pem = t => generateKeyPairSync(t).privateKey.export({ type: 'pkcs8', format: 'pem' });
      keys = { sign: pem('ed25519'), box: pem('x25519') };
      await writeKeys(name, pw, keys);
    }
    const u = person(name, keys);
    if (!await send(me, { type: 'account', key: u.code, acct: u.sign.pub, box: u.box.pub })) throw new Bad(503, 'Blockchain chưa xác nhận, hãy thử lại');
    return u;
  }
  /** Danh bạ tên thật, mã hóa cho riêng admin. Trên blockchain chỉ có mã. */
  async function list(u) {
    const a = chain().accounts.get(ADMIN);
    if (!a || listed.has(u.code)) return;
    if (!await readMaybe(`directory/${u.code}`)) await write(`directory/${u.code}`, pack(u.code, a.box, { name: u.name }));
    listed.add(u.code);
  }
  const checkPw = pw => { if (typeof pw !== 'string' || pw.length < 8 || pw.length > 200) throw new Bad(400, 'Mật khẩu phải có ít nhất 8 ký tự'); };
  function limited(key) {  // sai 5 lần thì khóa 1 phút
    const f = fails.get(key);
    if (f && f.n >= 5 && now() < f.until) throw new Bad(429, 'Sai quá nhiều lần, hãy đợi 1 phút');
  }
  const failed = key => { const f = fails.get(key); if (fails.size > 1000) fails.clear(); fails.set(key, { n: f && now() < f.until ? f.n + 1 : 1, until: now() + 60000 }); };
  function start(u) { const sid = randomBytes(32).toString('hex'); sessions.set(sid, { ...u, until: now() + IDLE }); return sid; }

  async function login(name, pw) {
    if (!NAME.test(name) || typeof pw !== 'string' || pw.length > 200) throw new Bad(401, 'Sai tên hoặc mật khẩu');
    return alone(async () => {
      limited(name);
      let keys = null, down = !ready();
      if (!down) try { keys = await readKeys(name, pw); } catch { down = true; }
      const u = keys && person(name, keys), known = chain().accounts.get(code(name));
      // Khóa phải đúng là khóa đã đăng ký trên blockchain, nếu không thì kho lưu trữ đã bị tráo
      if (u && known?.pub === u.sign.pub) { fails.delete(name); await list(u).catch(() => {}); return start(u); }
      // Blockchain hoặc kho đang hỏng: admin vẫn vào được để xem lỗi, nhưng không có khóa để dùng tài sản
      if (name === 'admin' && (down || !known) && isAdmin(pw)) return start({ name, code: ADMIN });
      if (down) throw new Bad(503, 'Hệ thống đang khởi động, hãy thử lại sau vài giây');
      failed(name);
      throw new Bad(401, 'Sai tên hoặc mật khẩu');
    });
  }
  async function register(name, pw) {
    if (!NAME.test(name)) throw new Bad(400, 'Tên gồm 2 đến 20 chữ thường không dấu hoặc số');
    if (RESERVED.includes(name)) throw new Bad(409, 'Tên này dành riêng cho hệ thống');
    checkPw(pw);
    if (!ready()) throw new Bad(503, 'Hệ thống đang khởi động, hãy thử lại sau vài giây');
    return alone(async () => {
      while (signups.length && signups[0] < now() - HOUR) signups.shift();
      if (signups.length >= SIGNUPS_PER_HOUR) throw new Bad(429, 'Quá nhiều tài khoản mới, hãy thử lại sau');
      const u = await makeAccount(name, pw);
      signups.push(now());
      await list(u).catch(() => {});
      return start(u);
    });
  }
  async function password(u, sid, old, pw) {
    checkPw(pw);
    return alone(async () => {
      limited(u.name);
      const keys = await readKeys(u.name, String(old));
      if (!keys) { failed(u.name); throw new Bad(403, 'Mật khẩu hiện tại không đúng'); }
      await writeKeys(u.name, pw, keys);
      for (const [k, s] of sessions) if (s.code === u.code && k !== sid) sessions.delete(k);  // đăng xuất các nơi khác
      return { ok: true };
    });
  }
  /** Phiên đăng nhập của yêu cầu này. touch = false khi trang tự làm mới, không tính là đang dùng. */
  const sidOf = req => (req.headers.cookie ?? '').match(new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})`))?.[1];
  function session(req, touch = true) {
    for (const [k, s] of sessions) if (now() > s.until) sessions.delete(k);
    const s = sessions.get(sidOf(req));
    if (s && touch) s.until = now() + IDLE;
    return s;
  }

  // ---- Chữ ký chuyển giao và phong tỏa ----
  const caseOf = id => { for (const [k, c] of chain().cases) if (c.asset === id && c.status !== 'cleared') return { id: k, ...c }; return null; };
  async function readSig(from, receipt) {
    const raw = await readMaybe(sigAt(from, receipt));
    try { return raw && JSON.parse(raw).sig; } catch { return null; }
  }
  const exists = async key => { const r = await store.get(key).catch(e => { if (missing(e)) return null; throw e; }); r?.destroy?.(); return Boolean(r); };
  /** Báo lên blockchain rằng tài sản không còn chữ ký của bên chuyển. Mọi node sẽ khóa người đang giữ. */
  async function accuse(id, a) {
    if (!await exists(blobAt(id, a.sha256))) throw new Bad(503, 'Kho lưu trữ mất dữ liệu, chưa kết luận được');  // hỏng kho, không phải ăn cắp
    await send(me, { type: 'alert', key: id, prev: a.sha256, to: a.holder }).catch(e => { if (!caseOf(id)) throw e; });
    strikes.delete(id);
  }
  /** Lấy chữ ký của người chuyển trước để chuyển tiếp. Không có hoặc không khớp thì báo ăn cắp ngay. */
  async function provenance(id, a) {
    if (!chain().ledger.needsProof(a)) return '';
    const key = sigAt(a.from, a.receipt);
    for (let i = 0; i < 2; i++) {
      const sig = await readSig(a.from, a.receipt);
      if (sig && chain().ledger.proves(id, sig)) { if (wallet.has(key)) checked.set(key, wallet.get(key)); return sig; }
      if (!i) await wait(1000);
    }
    await accuse(id, a);
    throw new Bad(423, THEFT);
  }
  /** Tuần tra: mọi tài sản nhận từ người khác phải còn chữ ký khớp trong ví bên chuyển. */
  async function patrol() {
    const c = chain(), seen = await store.list('receipts/'), lost = [];
    wallet.clear(); for (const o of seen) wallet.set(o.key, o.etag);
    for (const k of checked.keys()) if (!wallet.has(k)) checked.delete(k);
    for (const [id, a] of c.assets) {
      if (!a.holder || !c.ledger.needsProof(a) || caseOf(id)) { strikes.delete(id); continue; }
      const key = sigAt(a.from, a.receipt), etag = wallet.get(key);
      if (etag && checked.get(key) === etag) { strikes.delete(id); continue; }
      const sig = etag && await readSig(a.from, a.receipt);
      if (sig && c.ledger.proves(id, sig)) { checked.set(key, etag); strikes.delete(id); } else lost.push([id, a]);
    }
    if (lost.length > MASS_LOSS) throw new Error(`${lost.length} chữ ký biến mất cùng lúc. Nghi kho lưu trữ hỏng nên không tự phong tỏa ai`);
    for (const [id, a] of lost) {
      strikes.set(id, (strikes.get(id) ?? 0) + 1);
      if (strikes.get(id) >= 2) await accuse(id, a);  // hai lần liên tiếp mới kết luận
    }
  }
  const sentBy = (u, receipt) => {
    for (const b of chain().blocks) for (const t of b.txs) if (t.type === 'send' && t.pub === u.sign.pub && t.receipt === receipt) return t;
    throw new Bad(404, 'Ví của bạn không có chữ ký này');
  };
  async function dropSig(u, receipt) {
    const t = sentBy(u, receipt), key = sigAt(u.code, receipt);
    await write(`audit/${receipt}`, Buffer.from(JSON.stringify({ by: u.code, ts: now() })));  // để admin biết ai đã xóa
    await store.remove(key);
    wallet.delete(key); checked.delete(key);
    return { asset: t.key };
  }
  /** Ed25519 cho ra đúng một chữ ký, nên chính chủ ký lại được bản đã xóa. */
  async function remakeSig(u, receipt) {
    const t = sentBy(u, receipt), sig = sign(u.sign, receiptText(cfg, { asset: t.key, prev: t.prev, sha256: t.sha256, from: u.code, to: t.to }));
    if (sha(sig) !== receipt) throw new Bad(409, 'Chữ ký tạo lại không khớp blockchain');
    await write(sigAt(u.code, receipt), Buffer.from(JSON.stringify({ sig })));
    wallet.set(sigAt(u.code, receipt), 'mới');
    return { ok: true };
  }

  // ---- Tài sản ----
  const active = u => { if (chain().ledger.holds(u.code).length) throw new Bad(423, THEFT); };
  function held(u, id) {
    const a = chain().assets.get(id);
    // Trả lời giống nhau dù tài sản không tồn tại hay của người khác, để không lộ là có tài sản đó
    if (a?.holder !== u.code) throw new Bad(403, 'Bạn không giữ tài sản này');
    return a;
  }
  async function blobOf(id, a) {
    const blob = await readAll(blobAt(id, a.sha256));
    if (sha(blob) !== a.sha256) throw new Bad(409, 'Nội dung trong kho không khớp blockchain');
    return blob;
  }
  async function open(u, id) {
    const a = held(u, id); active(u);
    await provenance(id, a);
    return unpack(id, u.box, await blobOf(id, a));
  }
  async function add(u, name, data) {
    active(u);
    if (typeof name !== 'string' || !name || name.length > 200 || /[\\/\x00-\x1f]/.test(name)) throw new Bad(400, 'Tên file không hợp lệ');
    const id = randomBytes(32).toString('hex'), blob = pack(id, u.box.pub, { name }, data), hash = sha(blob);
    checkSpace(blob.length);
    await write(blobAt(id, hash), blob);
    return { id, confirmed: await send(u.sign, { type: 'create', key: id, sha256: hash, size: blob.length }) };
  }
  function receiver(u, name) {
    const to = code(String(name).trim().toLowerCase()), target = chain().accounts.get(to);
    if (!target) throw new Bad(404, 'Tài khoản nhận không tồn tại');
    if (to === u.code) throw new Bad(400, 'Không thể chuyển cho chính mình');
    if (chain().ledger.holds(to).length) throw new Bad(423, 'Tài khoản nhận đang bị phong tỏa');
    return { to, target };
  }
  async function transfer(u, id, toName) {
    const a = held(u, id); active(u);
    const { to, target } = receiver(u, toName), proof = await provenance(id, a);
    const { meta, data } = unpack(id, u.box, await blobOf(id, a));
    const blob = pack(id, target.box, { name: meta.name, from: u.name }, data), hash = sha(blob);
    const sig = sign(u.sign, receiptText(cfg, { asset: id, prev: a.sha256, sha256: hash, from: u.code, to })), receipt = sha(sig);
    checkSpace(blob.length);
    // Ghi bản mới và chữ ký trước, đổi chủ trên blockchain, rồi mới xóa bản cũ. Hỏng giữa chừng thì không mất gì.
    await write(blobAt(id, hash), blob);
    await write(`notes/${u.code}/${receipt}`, pack(receipt, u.box.pub, { name: meta.name, to: String(toName).trim().toLowerCase() }));
    await write(sigAt(u.code, receipt), Buffer.from(JSON.stringify({ sig })));
    wallet.set(sigAt(u.code, receipt), 'mới');
    const ok = await send(u.sign, { type: 'send', key: id, sha256: hash, size: blob.length, prev: a.sha256, to, receipt, proof });
    if (ok) await store.remove(blobAt(id, a.sha256)).catch(() => {});
    return { confirmed: ok, receipt, nodes: ok ? await replicas(chain().assets.get(id)?.height ?? 0) : null };
  }
  /** Đưa một file đang ở kho chung vào blockchain rồi chuyển luôn cho người nhận. */
  async function give(u, name, data, toName) {
    if (!u.sign) throw new Bad(503, 'Tài sản chưa sẵn sàng. Hãy đăng xuất rồi đăng nhập lại');
    receiver(u, toName);
    const { id, confirmed: made } = await add(u, name, data);
    return made ? { id, ...await transfer(u, id, toName) } : { id, confirmed: false };
  }
  async function burn(u, id) {
    const a = held(u, id); active(u);
    const ok = await send(u.sign, { type: 'burn', key: id, prev: a.sha256 });
    if (ok) await store.remove(blobAt(id, a.sha256)).catch(() => {});
    return { confirmed: ok };
  }
  async function resolve(u, id, verdict) {
    if (!['clear', 'confirm'].includes(verdict)) throw new Bad(400, 'Phán quyết không hợp lệ');
    return { confirmed: await send(u.sign, { type: 'resolve', key: id, verdict }) };
  }

  // ---- Dữ liệu cho giao diện ----
  /** Dòng tiêu đề và vài byte đầu của bản mã; nội dung theo hash không bao giờ đổi nên nhớ lại được. */
  async function head(id, a) {
    if (heads.has(a.sha256)) return heads.get(a.sha256);
    let buf = EMPTY;
    for await (const c of await store.get(blobAt(id, a.sha256))) { buf = Buffer.concat([buf, c]); const nl = buf.indexOf(10); if (nl >= 0 && buf.length >= nl + 65) break; }
    const nl = buf.indexOf(10), h = { line: buf.subarray(0, nl).toString(), hex: buf.subarray(nl + 1, nl + 65).toString('hex') };
    if (heads.size > 2000) heads.clear();
    heads.set(a.sha256, h);
    return h;
  }
  /** origin = tự tạo, ok = khớp chữ ký bên chuyển, waived = admin xác nhận, stolen = đang bị báo, checking = chưa đối chiếu */
  const proofState = (id, a) => caseOf(id) ? 'stolen' : a.waived ? 'waived' : !a.receipt ? 'origin' : checked.has(sigAt(a.from, a.receipt)) ? 'ok' : 'checking';
  /** Các giao dịch, mới nhất trước. Chỉ admin thấy số thứ tự khối, vì nó cho biết cả chuỗi dài bao nhiêu. */
  function* entries(all) {
    const c = chain();
    for (let i = c.blocks.length - 1; i > 0; i--) {
      const b = c.blocks[i];
      for (const t of b.txs.filter(isVault).reverse()) {
        const about = t.type === 'resolve' ? c.cases.get(t.key) : null, signer = c.ledger.owners.get(t.pub) ?? '';
        yield { type: t.type === 'transfer' ? 'send' : t.type, ts: t.ts, tx: t.id, block: b.hash, asset: about ? about.asset : t.type === 'account' ? '' : t.key,
          from: t.type === 'account' ? t.key : signer, to: about ? about.accused : t.to || '', sha256: t.sha256, receipt: t.receipt ?? '', proof: t.proof ?? '', ...(t.verdict && { verdict: t.verdict }), ...(all && { height: i }) };
      }
    }
  }
  /** Đường đi của một tài sản từ lúc tạo, kèm kết quả đối chiếu chữ ký. Chỉ người đang giữ và admin xem được. */
  function trail(u, id) {
    if (u.name !== 'admin') held(u, id);
    const steps = [...entries(u.name === 'admin')].filter(t => t.asset === id).reverse(), a = chain().assets.get(id);
    if (!steps.length) throw new Bad(404, 'Không có tài sản này');
    return steps.map((t, i) => {
      if (t.type !== 'send') return t;
      const next = steps.slice(i + 1).find(x => x.type === 'send');
      const check = !t.receipt ? 'legacy' : next?.proof ? 'passed' : a.holder && a.receipt === t.receipt ? proofState(id, a) : 'closed';
      return { ...t, check };
    });
  }
  const caseView = ([id, c]) => ({ id, asset: c.asset, from: c.from, accused: c.accused, status: c.status, ts: c.ts, decided: c.decided ?? 0 });

  /** Chỉ dữ liệu của chính người này; phần còn lại không rời máy chủ. */
  async function view(u) {
    const c = chain(), assets = [], receipts = [], log = [], names = u.notes ??= new Map();
    const safe = { name: u.name, code: u.code, admin: u.name === 'admin', ready: Boolean(u.sign), frozen: c.ledger.holds(u.code).length > 0, maxFile: MAX_FILE };
    if (!u.sign) return { ...safe, assets, receipts, log, cases: [] };
    for (const [id, a] of c.assets) {
      if (a.holder !== u.code) continue;
      let meta = { name: '(không đọc được trong kho)' };
      try { meta = openHead(id, u.box, (await head(id, a)).line).meta; } catch {}
      assets.push({ id, name: meta.name, fromName: meta.from ?? '', from: a.from, size: a.size, ts: a.ts, block: c.blocks[a.height].hash, sha256: a.sha256, receipt: a.receipt, proof: proofState(id, a) });
    }
    for (const t of entries(false)) {
      if (t.from === u.code || t.to === u.code) log.push({ ...t, proof: undefined });
      if (t.type !== 'send' || !t.receipt || t.from !== u.code) continue;
      if (!names.has(t.receipt)) {
        const raw = await readMaybe(`notes/${u.code}/${t.receipt}`).catch(() => null);
        try { names.set(t.receipt, unpack(t.receipt, u.box, raw).meta); } catch {}
      }
      const a = c.assets.get(t.asset), note = names.get(t.receipt) ?? {};
      receipts.push({ id: t.receipt, asset: t.asset, name: note.name ?? '', toName: note.to ?? '', to: t.to, ts: t.ts, block: t.block, tx: t.tx,
        present: wallet.has(sigAt(u.code, t.receipt)), live: Boolean(a?.holder) && a.receipt === t.receipt, accusing: Boolean(a?.receipt === t.receipt && caseOf(t.asset)) });
    }
    const cases = [...c.cases].filter(([, x]) => x.accused === u.code).map(caseView).reverse().map(x => ({ ...x, name: assets.find(a => a.id === x.asset)?.name ?? '' }));
    return { ...safe, assets: assets.reverse(), receipts, log: log.slice(0, 100), cases };
  }
  async function people(u) {
    const names = u.names ??= new Map();
    for (const o of await store.list('directory/')) {
      const k = o.key.slice('directory/'.length);
      if (names.has(k)) continue;
      try { const { name } = unpack(k, u.box, await readAll(o.key)).meta; if (code(name) === k) names.set(k, name); } catch {}
    }
    return names.set(ADMIN, 'admin');
  }
  /** Toàn cảnh cho admin: tài sản chỉ ở dạng mã, vì admin cũng không có khóa để mở. */
  async function overview(u) {
    const c = chain(), names = await people(u), log = [...entries(true)], assets = [], cases = [];
    for (const [id, a] of c.assets) {
      if (!a.holder) continue;
      const hex = await head(id, a).then(h => h.hex, () => '');
      assets.push({ id, holder: a.holder, from: a.from, size: a.size, ts: a.ts, height: a.height, block: c.blocks[a.height].hash, proof: proofState(id, a), hex });
    }
    for (const e of [...c.cases].reverse()) {
      const x = caseView(e), sent = log.find(t => t.type === 'send' && t.asset === x.asset && t.sha256 === e[1].version);
      const audit = sent && await readMaybe(`audit/${sent.receipt}`).catch(() => null);
      cases.push({ ...x, evidence: sent && { height: sent.height, block: sent.block, tx: sent.tx, ts: sent.ts, receipt: sent.receipt, present: wallet.has(sigAt(sent.from, sent.receipt)), deleted: audit ? JSON.parse(audit) : null } });
    }
    const accounts = log.filter(t => t.type === 'account').map(t => ({ code: t.from, ts: t.ts, height: t.height, assets: assets.filter(a => a.holder === t.from).length, frozen: c.ledger.holds(t.from).length > 0 }));
    return { total: c.head.height, names: Object.fromEntries(names), accounts, assets: assets.reverse(), cases, log: log.slice(0, 200).map(t => ({ ...t, proof: undefined })) };
  }

  // ---- HTTP. Trả về false nếu đường dẫn không thuộc phần này ----
  async function handle(req, res, url) {
    const at = `${req.method} ${url.pathname}`, q = k => url.searchParams.get(k) ?? '';
    const cookie = (sid, age) => ({ 'set-cookie': `${COOKIE}=${sid}; Path=/cloud; Max-Age=${age}; HttpOnly; SameSite=Strict` });
    if (at === 'POST /api/login' || at === 'POST /api/register') {
      const b = await readJson(req), name = String(b.name ?? '').trim().toLowerCase();
      const sid = await (at.endsWith('login') ? login : register)(name, b.password);
      sendJson(res, { name }, cookie(sid, 8 * HOUR / 1000));
      return true;
    }
    if (at === 'POST /api/logout') { sessions.delete(sidOf(req)); sendJson(res, { ok: true }, cookie('', 0)); return true; }
    if (!/^\/api\/(my|admin\/chain)\//.test(url.pathname)) return false;
    const u = session(req, at !== 'GET /api/my/state' && at !== 'GET /api/admin/chain/overview');
    if (!u) throw new Bad(401, 'Chưa đăng nhập');
    if (url.pathname.startsWith('/api/admin/') && u.name !== 'admin') throw new Bad(403, 'Tài khoản này không có quyền');
    if (at === 'GET /api/my/state') { sendJson(res, await view(u)); return true; }
    if (!u.sign) throw new Bad(503, 'Tài sản chưa sẵn sàng. Hãy đăng xuất rồi đăng nhập lại');
    const id = q('id'), ok = b => sendJson(res, b), file = (name, data) => { res.writeHead(200, fileHeaders(name, data.length)); res.end(data); };
    switch (at) {
      case 'POST /api/my/asset': { const data = await readBody(req, MAX_FILE, `Mỗi tài sản tối đa ${MAX_FILE >> 20} MB`); ok(await alone(() => add(u, q('name'), data))); break; }
      case 'GET /api/my/asset': await alone(async () => { const f = await open(u, id); file(f.meta.name, f.data); }); break;
      case 'DELETE /api/my/asset': ok(await alone(() => burn(u, id))); break;
      case 'POST /api/my/transfer': ok(await alone(() => transfer(u, id, q('to')))); break;
      case 'GET /api/my/trail': ok(trail(u, id)); break;
      case 'DELETE /api/my/signature': ok(await alone(() => dropSig(u, id))); break;
      case 'POST /api/my/signature': ok(await alone(() => remakeSig(u, id))); break;
      case 'POST /api/my/password': { const b = await readJson(req); ok(await password(u, sidOf(req), b.old, b.password)); break; }
      case 'GET /api/admin/chain/overview': ok(await overview(u)); break;
      case 'POST /api/admin/chain/resolve': ok(await alone(() => resolve(u, id, q('verdict')))); break;
      case 'GET /api/admin/chain/raw': await alone(async () => { const a = chain().assets.get(id); if (!a?.holder) throw new Bad(404, 'Không có tài sản này'); file(id.slice(0, 16) + '.ma', await blobOf(id, a)); }); break;
      default: return false;
    }
    return true;
  }
  /** Tài khoản admin dùng cùng mật khẩu với trang quản trị tại thời điểm tạo. */
  const ensureAdmin = async pw => { if (!chain().accounts.has(ADMIN)) await alone(() => makeAccount('admin', pw)); };
  return { handle, login, register, password, add, open, transfer, give: (...a) => alone(() => give(...a)), burn, dropSig, remakeSig, resolve, patrol, view, overview, trail, ensureAdmin, session, sessions };
}
