// LAB: chuyển blockchain ngang hàng A -> B -> C, rồi xóa chữ ký ở bên A và xem blockchain xử lý B.
// Chạy trên Windows: node lab/xoa-chu-ky.mjs      Tài khoản lab nằm trong .secrets/tai-khoan-lab.txt
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

const root = path.join(import.meta.dirname, '..'), secret = f => path.join(root, '.secrets', f);
const API = JSON.parse(fs.readFileSync(secret('agent.json'), 'utf8')).api, sha = b => createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms)), short = x => x.slice(0, 12) + '…';
let step = 0, wrong = 0;
const title = t => console.log(`\n${t}`);
function check(text, good) { console.log(`  ${good ? 'ĐẠT ' : 'HỎNG'} ${++step}. ${text}`); if (!good) wrong++; }

class User {
  constructor(name, pw) { this.name = name; this.pw = pw; }
  async call(method, p, body) {
    const r = await fetch(API + p, { method, body, headers: { 'X-App': '1', ...(this.cookie && { cookie: this.cookie }) } });
    if (r.headers.has('set-cookie')) this.cookie = r.headers.get('set-cookie').split(';')[0];
    const data = Buffer.from(await r.arrayBuffer());
    if (!r.ok) throw Object.assign(new Error(JSON.parse(data).error ?? r.status), { code: r.status });
    return r.headers.get('content-type') === 'application/json' ? JSON.parse(data) : data;
  }
  async enter() {
    const body = JSON.stringify({ name: this.name, password: this.pw });
    try { await this.call('POST', '/api/login', body); } catch (e) { if (e.code !== 401 || this.name === 'admin') throw e; await this.call('POST', '/api/register', body); }
    return this;
  }
  state() { return this.call('GET', '/api/my/state'); }
  open(id) { return this.call('GET', '/api/my/asset?id=' + id); }
  send(id, to) { return this.call('POST', `/api/my/transfer?id=${id}&to=${to.name}`); }
}
const refused = job => job.then(() => null, e => e);

// ---- Tài khoản ----
const file = secret('tai-khoan-lab.txt'), names = ['laba', 'labb', 'labc'];
if (!fs.existsSync(file)) fs.writeFileSync(file, names.map(n => `Tài khoản: ${n}   Mật khẩu: ${randomBytes(6).toString('hex')}\n`).join(''));
const pw = Object.fromEntries([...fs.readFileSync(file, 'utf8').matchAll(/Tài khoản: (\S+)\s+Mật khẩu: (\S+)/g)].map(m => [m[1], m[2]]));
const [A, B, C] = await Promise.all(names.map(n => new User(n, pw[n]).enter()));
console.log(`Trang cloud: ${API}/   A = ${A.name}, B = ${B.name}, C = ${C.name}`);
if ((await B.state()).frozen) { console.log(`${B.name} còn bị phong tỏa từ lần trước. Admin hãy mở khóa ở mục "Vụ việc cần xem xét" rồi chạy lại.`); process.exit(1); }

const run = randomBytes(2).toString('hex');
async function create(label, color) {
  const name = `${label}-${run}.svg`;
  const data = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="300"><rect width="640" height="300" fill="${color}"/><text x="320" y="140" font-family="sans-serif" font-size="34" fill="#fff" text-anchor="middle">Blockchain do A tạo</text><text x="320" y="190" font-family="sans-serif" font-size="22" fill="#fff" text-anchor="middle">${name}</text></svg>`);
  return { name, data, ...await A.call('POST', '/api/my/asset?name=' + name, data) };
}
async function handOver(x) {
  const r = await A.send(x.id, B), a = await A.state(), sig = a.receipts.find(s => s.id === r.receipt);
  check(`A chuyển "${x.name}" cho B, ${r.nodes.ok}/${r.nodes.total} node P2P ghi nhận`, r.confirmed && r.nodes.ok >= 2);
  check(`A không còn blockchain đó: ${(await refused(A.open(x.id)))?.message}`, !a.assets.some(s => s.id === x.id));
  check(`A vẫn giữ chữ ký đã chuyển cho B: ${short(r.receipt)}`, sig?.present && sig.live && sig.toName === B.name);
  check('B mở được, nội dung nguyên vẹn', sha(await B.open(x.id)) === sha(x.data));
  return r.receipt;
}

title('Phần 1. Chuyển bình thường: chữ ký của A còn nguyên');
const x = await create('hop-le', '#1d6b48');
await handOver(x);
const r2 = await B.send(x.id, C);
check(`B chuyển tiếp cho C: các node đối chiếu khớp chữ ký của A rồi mới cho đi (${r2.nodes.ok}/${r2.nodes.total} node)`, r2.confirmed);
check('C mở được, B không còn', sha(await C.open(x.id)) === sha(x.data) && (await refused(B.open(x.id)))?.code === 403);
const trail = await C.call('GET', '/api/my/trail?id=' + x.id);
check('Dấu vết ghi đủ A -> B -> C: ' + trail.map(t => t.type + (t.check ? `(${t.check})` : '')).join(' -> '), trail.map(t => t.check ?? t.type).join() === 'create,passed,ok');

title('Phần 2. A xóa chữ ký sau khi đã chuyển cho B');
const y = await create('mat-chu-ky', '#8a2f27'), receipt = await handOver(y);
await A.call('DELETE', '/api/my/signature?id=' + receipt);
const t0 = Date.now();
check(`A đã xóa chữ ký ${short(receipt)} khỏi ví`, !(await A.state()).receipts.find(s => s.id === receipt).present);
let b; do { await sleep(500); b = await B.state(); } while (!b.frozen && Date.now() - t0 < 40000);
const theft = b.cases.find(c => c.asset === y.id && c.status === 'open');
check(`Blockchain báo B giữ blockchain ăn cắp và phong tỏa B sau ${((Date.now() - t0) / 1000).toFixed(1)} giây`, b.frozen && theft && b.assets.find(s => s.id === y.id).proof === 'stolen');
const e1 = await refused(B.open(y.id)), e2 = await refused(B.send(y.id, C));
check(`B mở thì nhận: "${e1?.message}"`, e1?.code === 423);
check('B chuyển cho C cũng bị chặn', e2?.code === 423);
check('A và C không bị phong tỏa', !(await A.state()).frozen && !(await C.state()).frozen);

title('Phần 3. Admin nhận vụ việc');
const admin = await refused(new User('admin', fs.readFileSync(secret('dang-nhap.txt'), 'utf8').match(/^Mật khẩu: (\S+)/m)[1]).enter().then(async u => {
  const o = await u.call('GET', '/api/admin/chain/overview'), c = o.cases.find(k => k.id === theft?.id);
  check(`Admin thấy vụ việc: ${o.names[c?.accused]} bị báo, bên chuyển là ${o.names[c?.from]}, trạng thái chờ xem xét`, c?.status === 'open' && o.names[c.accused] === B.name);
  check(`Bằng chứng: blockchain có giao dịch A ký ở khối #${c?.evidence.height}, nhưng ví của A không còn chữ ký, do ${o.names[c?.evidence.deleted?.by]} xóa`, c?.evidence.present === false && o.names[c.evidence.deleted.by] === A.name);
}));
if (admin) console.log('  Không vào được admin bằng mật khẩu ban đầu (có thể đã đổi): ' + admin.message);

console.log(`\n${wrong ? wrong + ' BƯỚC HỎNG' : `Cả ${step} bước đều đạt.`} Vụ việc được để mở. Đăng nhập admin, vào "Vụ việc cần xem xét" để mở khóa hoặc xác nhận ăn cắp.`);
process.exit(wrong ? 1 : 0);
