// Luật của chuỗi khối. Node trên VM và agent trên Windows dùng chung file này,
// nên Windows tự kiểm tra được chữ ký mà không phải tin máy chủ.
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';

export const sha = data => createHash('sha256').update(data).digest('hex');
const ZERO = '0'.repeat(64);
export const MAX_TXS = 200;

// ---- Chữ ký Ed25519 ----
export function loadKey(pem) {
  const key = createPrivateKey(pem);
  return { key, pub: createPublicKey(key).export({ format: 'jwk' }).x };
}
export const sign = (k, text) => edSign(null, Buffer.from(text), k.key).toString('base64url');
const pubs = new Map();
export function verify(pub, text, sig) {
  try {
    if (!pubs.has(pub)) pubs.set(pub, createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: pub }, format: 'jwk' }));
    return edVerify(null, Buffer.from(text), pubs.get(pub), Buffer.from(sig, 'base64url'));
  } catch { return false; }
}
const nameOf = (table, pub) => Object.keys(table).find(n => table[n] === pub);

// ---- Giao dịch ----
// Kho chung:  record = "file key có hash sha256", delete = "file key đã bị xóa"
// Tài sản:    account = đăng ký tài khoản, create = tạo tài sản mã hóa, burn = hủy
//             send    = chuyển cho người khác. receipt là mã băm của chữ ký chuyển giao (người chuyển giữ bản gốc trong ví),
//                       proof là chữ ký chuyển giao của người chuyển TRƯỚC; không khớp thì mọi node từ chối.
//             alert   = báo tài sản không còn chữ ký của bên chuyển: phong tỏa người giữ và mở vụ việc
//             resolve = admin phán quyết vụ việc: clear = mở khóa, confirm = xác nhận ăn cắp, giữ phong tỏa
//             transfer = kiểu chuyển cũ, chỉ còn hợp lệ trong các khối đến cfg.legacy
// Chỉ ghi mã: key là mã tài sản, mã tài khoản hoặc mã vụ việc, không có tên thật.
const FIELDS = { record: [], delete: [], account: ['acct', 'box'], create: [], transfer: ['prev', 'to'], send: ['prev', 'to', 'receipt', 'proof'], burn: ['prev'], alert: ['prev', 'to'], resolve: ['verdict'] };
const BASE = ['type', 'key', 'sha256', 'size', 'ts', 'pub', 'id', 'sig'];
const HEX = /^[0-9a-f]{64}$/, KEY = /^[\w-]{43}$/, SIG = /^[\w-]{86}$/;
export const isVault = t => t.type !== 'record' && t.type !== 'delete';
export const accountCode = (cfg, name) => sha(cfg.chainId + '|account|' + name);
/** Nội dung mà người chuyển ký khi giao tài sản. a = {asset, prev, sha256, from, to} */
export const receiptText = (cfg, a) => JSON.stringify([cfg.chainId, 'receipt', a.asset, a.prev, a.sha256, a.from, a.to]);

const txText = (chainId, t) => JSON.stringify([chainId, isVault(t) ? 'vault' : 'tx', t.type, t.key, t.sha256, t.size, t.ts, t.pub, ...FIELDS[t.type].map(f => t[f])]);
export function makeTx(cfg, k, { type = 'record', key, sha256 = '', size = 0, ts = Date.now(), ...more }) {
  const t = { type, key, sha256, size, ts, pub: k.pub, ...more };
  const text = txText(cfg.chainId, t);
  return { ...t, id: sha(text), sig: sign(k, text) };
}
/** Kiểm tra riêng giao dịch: đúng dạng và đúng chữ ký. Luật về quyền nằm ở Ledger. */
export function txError(cfg, t) {
  if (!t || typeof t !== 'object') return 'giao dịch rỗng';
  if (typeof t.type !== 'string' || !Object.hasOwn(FIELDS, t.type)) return 'loại giao dịch lạ';
  const want = [...BASE, ...FIELDS[t.type]];
  if (Object.keys(t).length !== want.length || !want.every(f => Object.hasOwn(t, f))) return 'trường dữ liệu không hợp lệ';
  if (typeof t.key !== 'string' || !t.key || t.key.length > 1024) return 'tên file không hợp lệ';
  if (!Number.isSafeInteger(t.ts) || !Number.isSafeInteger(t.size) || t.size < 0) return 'số không hợp lệ';
  if (['record', 'create', 'transfer', 'send'].includes(t.type) ? !HEX.test(t.sha256) : t.sha256 !== '') return 'hash không hợp lệ';
  if (isVault(t)) {
    if (!HEX.test(t.key) || ['prev', 'to', 'receipt'].some(f => f in t && !HEX.test(t[f]))) return 'mã không hợp lệ';
    if (t.type === 'send' && t.proof !== '' && !SIG.test(t.proof)) return 'chữ ký chuyển giao sai dạng';
    if (t.type === 'resolve' && !['clear', 'confirm'].includes(t.verdict)) return 'phán quyết không hợp lệ';
    if (t.type === 'account' && !(KEY.test(t.acct) && KEY.test(t.box))) return 'khóa tài khoản không hợp lệ';
    if (['account', 'alert'].includes(t.type) && t.pub !== cfg.signers.console) return 'chỉ hệ thống được ký loại giao dịch này';
  } else if (!nameOf(cfg.signers, t.pub)) return 'người ký không được phép';
  const text = txText(cfg.chainId, t);
  if (t.id !== sha(text)) return 'id không khớp nội dung';
  return verify(t.pub, text, t.sig) ? '' : 'chữ ký giao dịch sai';
}

/** Trạng thái sau khi chạy hết giao dịch. Mọi node tự tính, nên không ai tự nhận quyền được. */
class Ledger {
  constructor(cfg, from) {
    this.cfg = cfg;
    this.ids = new Set(from?.ids);
    this.files = new Map(from?.files);        // kho chung: tên -> bản ghi mới nhất
    this.accounts = new Map(from?.accounts);  // mã tài khoản -> {pub, box}
    this.owners = new Map(from?.owners);      // khóa công khai -> mã tài khoản
    this.assets = new Map(from?.assets);      // mã tài sản -> {holder, from, prev, sha256, receipt, waived, ...}; holder null = đã hủy
    this.cases = new Map(from?.cases);        // mã vụ việc -> {asset, accused, from, status, ts, height}
  }
  /** Các vụ việc đang khóa một tài khoản. */
  holds(code) { return [...this.cases].filter(([, c]) => c.accused === code && c.status !== 'cleared').map(([id]) => id); }
  /** Tài sản này có cần chữ ký của người chuyển trước không? Tài sản tự tạo hoặc được admin xác nhận thì không. */
  needsProof(a) { return Boolean(a.receipt && !a.waived); }
  /** Chữ ký sig có đúng là chữ ký mà bên chuyển đã ký khi giao tài sản này cho người đang giữ không? */
  proves(asset, sig) {
    const a = this.assets.get(asset);
    return Boolean(a?.receipt) && typeof sig === 'string' && sha(sig) === a.receipt
      && verify(this.accounts.get(a.from).pub, receiptText(this.cfg, { asset, prev: a.prev, sha256: a.sha256, from: a.from, to: a.holder }), sig);
  }
  error(t, height) {
    if (this.ids.has(t.id)) return 'giao dịch lặp lại';
    if (!isVault(t)) return '';
    if (t.type === 'account') return this.accounts.has(t.key) || this.owners.has(t.acct) ? 'tài khoản đã có' : '';
    const who = this.owners.get(t.pub), a = this.assets.get(t.key);
    if (t.type === 'alert') {
      if (!a?.holder || a.holder !== t.to || a.sha256 !== t.prev || !this.needsProof(a)) return 'không có gì để báo';
      return [...this.cases.values()].some(c => c.asset === t.key && c.status !== 'cleared') ? 'vụ việc đã được báo' : '';
    }
    if (!who) return 'người ký chưa có tài khoản';
    if (t.type === 'resolve') {
      const c = this.cases.get(t.key);
      if (who !== accountCode(this.cfg, 'admin')) return 'chỉ admin được phán quyết';
      if (!c || c.status === 'cleared') return 'không có vụ việc này';
      return t.verdict === 'confirm' && c.status !== 'open' ? 'vụ việc đã được xác nhận' : '';
    }
    if (this.holds(who).length) return 'tài khoản đang bị phong tỏa';
    if (t.type === 'create') return a ? 'mã file đã có' : '';
    if (!a?.holder) return 'không có file này';
    if (a.holder !== who) return 'bạn không giữ quyền file này';
    if (a.sha256 !== t.prev) return 'quyền của file vừa thay đổi';
    if (t.type === 'burn') return '';
    if (t.type === 'transfer' && height > (this.cfg.legacy ?? 0)) return 'kiểu chuyển cũ, thiếu chữ ký chuyển giao';
    if (!this.accounts.has(t.to)) return 'tài khoản nhận không tồn tại';
    if (t.to === who) return 'tài khoản này đang giữ quyền rồi';
    if (t.type === 'transfer') return '';
    if (this.holds(t.to).length) return 'tài khoản nhận đang bị phong tỏa';
    if (!this.needsProof(a)) return t.proof ? 'tài sản này không cần chữ ký cũ' : '';
    return this.proves(t.key, t.proof) ? '' : 'không khớp chữ ký của người chuyển trước';
  }
  apply(t, height) {
    this.ids.add(t.id);
    const now = { sha256: t.sha256, size: t.size, ts: t.ts, height, id: t.id }, who = this.owners.get(t.pub);
    if (!isVault(t)) this.files.set(t.key, { type: t.type, ...now, signer: nameOf(this.cfg.signers, t.pub) });
    else if (t.type === 'account') { this.accounts.set(t.key, { pub: t.acct, box: t.box }); this.owners.set(t.acct, t.key); }
    else if (t.type === 'alert') this.cases.set(t.id, { asset: t.key, accused: t.to, from: this.assets.get(t.key).from, version: t.prev, status: 'open', ts: t.ts, height });
    else if (t.type === 'resolve') {
      const c = this.cases.get(t.key), a = this.assets.get(c.asset);
      this.cases.set(t.key, { ...c, status: t.verdict === 'clear' ? 'cleared' : 'confirmed', decided: t.ts });
      // Admin xác nhận nguồn gốc thay cho chữ ký đã mất
      if (t.verdict === 'clear' && a.sha256 === c.version) this.assets.set(c.asset, { ...a, waived: true });
    } else this.assets.set(t.key, { ...now, holder: t.type === 'create' ? who : t.type === 'burn' ? null : t.to, from: t.type === 'create' ? '' : who, prev: t.prev ?? '', receipt: t.receipt ?? '' });
  }
}

// ---- Khối ----
export function merkle(ids) {
  if (!ids.length) return ZERO;
  while (ids.length > 1) {
    const up = [];
    for (let i = 0; i < ids.length; i += 2) up.push(sha(ids[i] + (ids[i + 1] ?? ids[i])));
    ids = up;
  }
  return ids[0];
}
const headText = b => JSON.stringify([b.height, b.prev, b.ts, b.root, b.validator, b.nonce]);
export const blockHash = b => sha(headText(b));
export function hasWork(hash, bits) {
  return BigInt('0x' + hash) >> BigInt(256 - bits) === 0n;
}
export function draft(cfg, k, prev, txs) {
  return { height: prev.height + 1, prev: prev.hash, ts: Date.now(), root: merkle(txs.map(t => t.id)), validator: k.pub, nonce: 0, txs };
}
export const seal = (cfg, k, b) => ({ ...b, sig: sign(k, cfg.chainId + '|block|' + b.hash) });

export function genesis(cfg) {
  const b = { height: 0, prev: ZERO, ts: 0, root: ZERO, validator: '', nonce: 0, txs: [], sig: '' };
  return { ...b, hash: sha(JSON.stringify([cfg.chainId, cfg.bits, Object.entries(cfg.validators).sort()])) };
}

/** Kiểm tra khối rồi chạy luôn giao dịch vào ledger. Nếu trả về lỗi thì ledger đã dở dang, phải bỏ. */
function applyBlock(cfg, b, prev, ledger) {
  if (!b || typeof b !== 'object' || !Array.isArray(b.txs)) return 'khối rỗng';
  if (b.height !== prev.height + 1 || b.prev !== prev.hash) return 'không nối với khối trước';
  if (!Number.isSafeInteger(b.ts) || !Number.isSafeInteger(b.nonce)) return 'số không hợp lệ';
  if (!b.txs.length || b.txs.length > MAX_TXS) return 'số giao dịch không hợp lệ';
  if (!nameOf(cfg.validators, b.validator)) return 'node tạo khối không được phép';
  if (b.hash !== blockHash(b) || !hasWork(b.hash, cfg.bits)) return 'hash khối sai';
  if (!verify(b.validator, cfg.chainId + '|block|' + b.hash, b.sig)) return 'chữ ký khối sai';
  for (const t of b.txs) {
    const e = txError(cfg, t) || ledger.error(t, b.height);
    if (e) return e;
    ledger.apply(t, b.height);
  }
  return b.root === merkle(b.txs.map(t => t.id)) ? '' : 'merkle root sai';
}

export class Chain {
  constructor(cfg) { this.cfg = cfg; this.blocks = [genesis(cfg)]; this.ledger = new Ledger(cfg); }
  #replay(blocks) {  // các khối này đã được kiểm tra, chỉ cần tính lại trạng thái
    const l = new Ledger(this.cfg);
    for (const b of blocks) for (const t of b.txs) l.apply(t, b.height);
    return l;
  }
  get head() { return this.blocks.at(-1); }
  get ids() { return this.ledger.ids; }
  get files() { return this.ledger.files; }
  get accounts() { return this.ledger.accounts; }
  get assets() { return this.ledger.assets; }
  get cases() { return this.ledger.cases; }
  push(b) {
    const e = applyBlock(this.cfg, b, this.head, this.ledger);
    if (e) { this.ledger = this.#replay(this.blocks); throw new Error(`khối ${b?.height}: ${e}`); }
    this.blocks.push(b);
  }
  /** Chọn giao dịch hợp lệ để đưa vào khối kế tiếp; bad là các giao dịch không còn hợp lệ (vd. chuyển quyền hai lần). */
  pick(list, max = MAX_TXS) {
    const trial = new Ledger(this.cfg, this.ledger), height = this.head.height + 1, good = [], bad = [];
    for (const t of list) {
      if (good.length >= max) break;
      if (trial.error(t, height)) { bad.push(t.id); continue; }
      trial.apply(t, height);
      good.push(t);
    }
    return { good, bad };
  }
  /** Chuỗi dài hơn thắng; dài bằng nhau thì hash nhỏ hơn thắng, để mọi node chọn giống nhau. */
  better(height, hash) { return height > this.head.height || (height === this.head.height && hash < this.head.hash); }
  /** Nhận đoạn khối từ node khác. Trả về null nếu không đổi, hoặc danh sách giao dịch bị rớt ra khi đổi nhánh. */
  adopt(list) {
    if (!Array.isArray(list) || !list.length) return null;
    const at = list[0]?.height;
    const last = list.at(-1);
    if (!Number.isSafeInteger(at) || at < 1 || at > this.head.height + 1 || !this.better(last?.height, last?.hash)) return null;
    const keep = this.blocks.slice(0, at), extend = at === this.blocks.length;
    const ledger = extend ? this.ledger : this.#replay(keep);
    let prev = keep.at(-1);
    for (const b of list) {
      const e = applyBlock(this.cfg, b, prev, ledger);
      if (e) { if (extend) this.ledger = this.#replay(this.blocks); throw new Error(`khối ${b?.height}: ${e}`); }
      prev = b;
    }
    const dropped = this.blocks.slice(at).flatMap(b => b.txs).filter(t => !ledger.ids.has(t.id));
    this.blocks = [...keep, ...list];
    this.ledger = ledger;
    return dropped;
  }
}
