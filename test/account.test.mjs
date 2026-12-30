import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTx, sha, txError } from '../lib/core.mjs';
import { DATA, key, lab } from './helper.mjs';

test('user thường chỉ thấy phần của mình, admin thấy tất cả dạng mã', async () => {
  const l = lab(), v = l.vault, admin = await l.admin(), [a, b, c] = [await l.join('an'), await l.join('binh'), await l.join('chi')];
  const { id } = await v.add(admin, 'a.png', DATA), secret = await v.add(admin, 'khac.png', DATA);
  await v.transfer(admin, id, 'an'); await v.transfer(a, id, 'binh');
  for (const u of [a, b, c]) { const s = JSON.stringify(await v.view(u)); assert.equal(s.includes('height') || s.includes('total') || s.includes(secret.id), false); }
  assert.deepEqual((await v.view(c)).log.map(t => t.type), ['account']); assert.equal(JSON.stringify(await v.view(c)).includes(a.code), false);
  assert.deepEqual((await v.view(a)).log.map(t => t.type), ['send', 'send', 'account']);
  const msg = (u, x) => { try { v.trail(u, x); } catch (e) { return e.code + e.message; } };
  assert.match(msg(a, id), /^403/); assert.equal(msg(c, id), msg(c, 'f'.repeat(64)), 'không được lộ là có tài sản');
  const o = await v.overview(admin); assert.deepEqual([o.assets.length, o.accounts.length, o.total], [2, 4, 8]); assert.equal(o.assets[0].hex.length, 128);
  const g = await v.give(admin, 'tặng', DATA, 'chi'); assert.deepEqual((await v.open(c, g.id)).data, DATA);
  const n = l.chain.head.height;
  await assert.rejects(v.give(admin, 'x', DATA, 'khong-co'), /không tồn tại/); await assert.rejects(v.give(admin, 'x', DATA, 'admin'), /chính mình/);
  assert.equal(l.chain.head.height, n, 'người nhận sai thì không được tạo gì');
});

test('blockchain chặn: báo sai, phán quyết giả, chuyển hai lần, giả tài khoản', async () => {
  const l = lab(), v = l.vault, admin = await l.admin(), a = await l.join('an'), b = await l.join('binh');
  const { id } = await v.add(a, 'x', DATA), x = l.chain.assets.get(id);
  const alert = (k, to) => makeTx(l.cfg, k, { type: 'alert', key: id, prev: x.sha256, to });
  assert.throws(() => l.push(alert(l.con, a.code)), /không có gì để báo/, 'tài sản tự tạo thì không cần chữ ký');
  assert.throws(() => l.push(alert(b.sign, a.code)), /chỉ hệ thống/);
  assert.throws(() => l.push(makeTx(l.cfg, admin.sign, { type: 'resolve', key: sha('x'), verdict: 'clear' })), /không có vụ việc/);
  assert.throws(() => l.push(makeTx(l.cfg, l.win, { type: 'account', key: l.code('la'), acct: key().pub, box: b.box.pub })), /chỉ hệ thống/);
  const go = (to, s) => makeTx(l.cfg, a.sign, { type: 'send', key: id, sha256: sha(s), size: 1, prev: x.sha256, to, receipt: sha('r'), proof: '' });
  assert.throws(() => l.push(go(b.code, '1'), go(admin.code, '2')), /không giữ/);
  assert.equal(l.chain.assets.get(id).holder, a.code, 'khối bị từ chối không được đổi trạng thái');
  const p = l.chain.pick([go(b.code, '1'), go(admin.code, '2')]); assert.deepEqual([p.good.length, p.bad.length], [1, 1]);
  assert.match(txError(l.cfg, { ...go(b.code, '1'), thua: 1 }), /trường dữ liệu/); assert.match(txError(l.cfg, { ...go(b.code, '1'), type: 'constructor' }), /loại giao dịch/);
});

test('khối cũ dùng kiểu chuyển cũ vẫn đọc được đến mốc legacy', async () => {
  const l = lab({ legacy: 5 }), v = l.vault; await l.admin(); const a = await l.join('an'), b = await l.join('binh'), { id } = await v.add(a, 'x', DATA);
  const old = (k, to) => makeTx(l.cfg, k.sign, { type: 'transfer', key: id, sha256: sha(to), size: 1, prev: l.chain.assets.get(id).sha256, to });
  l.push(old(a, b.code)); assert.equal(l.chain.assets.get(id).holder, b.code);
  assert.throws(() => l.push(old(b, a.code)), /kiểu chuyển cũ/);
});

test('tự tạo tài khoản, đăng nhập, đổi mật khẩu', async () => {
  const l = lab(), v = l.vault; await l.admin(); const a = await l.join('an');
  await assert.rejects(v.register('an', 'mat-khau-khac'), /đã có/); await assert.rejects(v.register('admin', 'mat-khau-khac'), /dành riêng/);
  await assert.rejects(v.register('../x', 'mat-khau-khac'), /Tên gồm/); await assert.rejects(v.register('moi', 'ngan'), /8 ký tự/);
  for (let i = 0; i < 5; i++) await assert.rejects(v.login('an', 'sai-mat-khau'), /Sai tên/);
  await assert.rejects(v.login('an', 'mat-khau-an'), /1 phút/); l.clock.t += 61000;
  const s1 = await v.login('an', 'mat-khau-an'), s2 = await v.login('an', 'mat-khau-an');
  await assert.rejects(v.password(l.user(s1), s1, 'sai', 'mat-khau-moi'), /không đúng/);
  await v.password(l.user(s1), s1, 'mat-khau-an', 'mat-khau-moi');
  assert.ok(l.user(s1)); assert.equal(l.user(s2), undefined, 'phiên khác phải bị đăng xuất');
  await assert.rejects(v.login('an', 'mat-khau-an'), /Sai tên/);
  assert.equal(l.user(await v.login('an', 'mat-khau-moi')).sign.pub, a.sign.pub, 'đổi mật khẩu không đổi khóa');
  for (let i = 0; i < 29; i++) await l.join('u' + i); await assert.rejects(l.join('quanhieu'), /Quá nhiều/);
  // Kẻ kiểm soát kho lưu trữ thay khóa của an bằng khóa của mình
  const k = lab(); await k.admin(); await k.join('an'); l.cloud.set('accounts/' + l.code('an'), k.cloud.get('accounts/' + k.code('an')));
  await assert.rejects(v.login('an', 'mat-khau-an'), /Sai tên/);
});

test('phiên đăng nhập: hết hạn, và lúc hệ thống đang khởi động', async () => {
  const l = lab(), v = l.vault, early = await v.login('admin', 'mat-khau-admin'); assert.equal(l.user(early).sign, undefined);
  await assert.rejects(v.login('admin', 'sai-mat-khau'), /Sai tên/); await l.admin(); await l.join('an');
  l.clock.ready = false; for (let i = 0; i < 7; i++) await assert.rejects(v.login('an', 'mat-khau-an'), /đang khởi động/); assert.ok(await v.login('admin', 'mat-khau-admin'));
  l.clock.ready = true; l.clock.broken = true; await assert.rejects(v.login('an', 'mat-khau-an'), /đang khởi động/); l.clock.broken = false; assert.ok(await v.login('an', 'mat-khau-an'));
  const sid = await v.login('admin', 'mat-khau-admin'), req = { headers: { cookie: 'x=1; vault_sid=' + sid } };
  assert.ok(v.session(req).sign); assert.equal(v.session({ headers: {} }), undefined);
  l.clock.t += 50 * 60000; assert.ok(v.session(req, false)); l.clock.t += 11 * 60000; assert.equal(v.session(req), undefined);
});

test('bản mã trong kho bị sửa thì không mở', async () => {
  const l = lab(), admin = await l.admin(), { id } = await l.vault.add(admin, 'a', DATA), k = l.keys('assets/')[0], b = Buffer.from(l.cloud.get(k));
  b[b.length - 1] ^= 1; l.cloud.set(k, b);
  await assert.rejects(l.vault.open(admin, id), /không khớp blockchain/);
});
