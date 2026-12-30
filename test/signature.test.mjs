import test from 'node:test';
import assert from 'node:assert/strict';
import { makeTx, receiptText, sha, sign } from '../lib/core.mjs';
import { unpack } from '../cloud/vault.mjs';
import { DATA, lab } from './helper.mjs';

test('A chuyển cho B: A mất tài sản nhưng giữ chữ ký, B xem được', async () => {
  const l = lab(), v = l.vault; await l.admin(); const a = await l.join('an'), b = await l.join('binh');
  const { id } = await v.add(a, 'ảnh.png', DATA), before = l.cloud.get(l.keys('assets/')[0]);
  const r = await v.transfer(a, id, ' Binh'); await v.patrol();

  const f = await v.open(b, id); assert.deepEqual(f.data, DATA); assert.equal(f.meta.from, 'an');
  await assert.rejects(v.open(a, id), /không giữ/); await assert.rejects(v.transfer(a, id, 'binh'), /không giữ/);
  const A = await v.view(a), B = await v.view(b);
  assert.deepEqual([A.assets.length, B.assets.length, B.assets[0].name, B.assets[0].proof, B.assets[0].fromName], [0, 1, 'ảnh.png', 'ok', 'an']);
  assert.deepEqual([A.receipts.length, A.receipts[0].id, A.receipts[0].name, A.receipts[0].toName, A.receipts[0].present, A.receipts[0].live], [1, r.receipt, 'ảnh.png', 'binh', true, true]);

  assert.equal(l.keys('assets/').length, 1, 'bản mã cũ phải bị xóa');
  const blob = l.cloud.get(l.keys('assets/')[0]); assert.notDeepEqual(blob, before); assert.throws(() => unpack(id, a.box, blob));
  const all = Buffer.concat([...l.cloud.values(), Buffer.from([...l.cloud.keys()].join() + JSON.stringify(l.chain.blocks))]);
  for (const s of [DATA, 'ảnh.png', '"an"', 'binh']) assert.equal(all.includes(s), false, 'lộ: ' + s);
  assert.equal(JSON.stringify(l.chain.blocks).includes(JSON.parse(l.cloud.get(l.keys('receipts/')[0])).sig), false, 'chữ ký gốc chưa được lộ trên blockchain');
});

test('B chuyển cho C phải khớp chữ ký của A; mọi node tự kiểm tra', async () => {
  const l = lab(), v = l.vault; await l.admin(); const [a, b, c] = [await l.join('an'), await l.join('binh'), await l.join('chi')];
  const { id } = await v.add(a, 'x', DATA); await v.transfer(a, id, 'binh');
  const now = l.chain.assets.get(id), sigA = JSON.parse(l.cloud.get(l.keys('receipts/')[0])).sig, head = l.chain.head.hash;
  const send = (proof, k = b.sign) => {
    const sha256 = sha('bản mới'), sig = sign(k, receiptText(l.cfg, { asset: id, prev: now.sha256, sha256, from: b.code, to: c.code }));
    return makeTx(l.cfg, k, { type: 'send', key: id, sha256, size: 1, prev: now.sha256, to: c.code, receipt: sha(sig), proof });
  };
  assert.throws(() => l.push(send('')), /không khớp chữ ký/, 'thiếu chữ ký');
  assert.throws(() => l.push(send(sign(b.sign, 'tự bịa'))), /không khớp chữ ký/, 'chữ ký giả');
  assert.throws(() => l.push(send(sigA, c.sign)), /không giữ/, 'người khác chuyển trộm');
  assert.throws(() => l.push(send(sigA, a.sign)), /không giữ/, 'chủ cũ chuyển lần nữa');
  assert.throws(() => l.push(makeTx(l.cfg, b.sign, { type: 'transfer', key: id, sha256: sha('y'), size: 1, prev: now.sha256, to: c.code })), /kiểu chuyển cũ/, 'không được lách bằng kiểu cũ');
  assert.throws(() => l.push({ ...send(sigA), proof: sign(b.sign, 'x') }), /id không khớp/);
  assert.equal(l.chain.head.hash, head); assert.equal(l.chain.assets.get(id).holder, b.code);

  await v.transfer(b, id, 'chi'); assert.equal(v.trail(c, id).at(-1).check, 'checking');
  assert.deepEqual((await v.open(c, id)).data, DATA);
  assert.deepEqual(v.trail(c, id).map(t => [t.type, t.check]), [['create', undefined], ['send', 'passed'], ['send', 'ok']]);
  // Chữ ký của A đã dùng xong và nằm trên blockchain: A xóa bây giờ thì không hại ai
  await v.dropSig(a, (await v.view(a)).receipts[0].id); await v.patrol(); await v.patrol();
  assert.equal(l.chain.cases.size, 0); assert.ok(await v.open(c, id));
});

test('LAB: A xóa chữ ký thì B bị báo ăn cắp, bị phong tỏa, admin nhận vụ việc', async () => {
  const l = lab(), v = l.vault, admin = await l.admin(), [a, b, c] = [await l.join('an'), await l.join('binh'), await l.join('chi')];
  const { id } = await v.add(a, 'x.png', DATA), own = await v.add(b, 'của b', DATA); await v.transfer(a, id, 'binh'); await v.patrol();
  const receipt = (await v.view(a)).receipts[0].id;
  await v.dropSig(a, receipt);
  await v.patrol(); assert.equal(l.chain.cases.size, 0, 'một lần thiếu thì chưa kết luận');
  await v.patrol(); await v.patrol();

  const B = await v.view(b); assert.equal(B.frozen, true); assert.equal(B.assets.find(x => x.id === id).proof, 'stolen');
  assert.deepEqual(B.cases.map(x => [x.asset, x.status, x.from]), [[id, 'open', a.code]]);
  for (const job of [() => v.open(b, id), () => v.open(b, own.id), () => v.transfer(b, id, 'chi'), () => v.add(b, 'y', DATA), () => v.burn(b, id)]) await assert.rejects(job(), /ăn cắp.*phong tỏa/);
  await assert.rejects(v.transfer(c, (await v.add(c, 'z', DATA)).id, 'binh'), /đang bị phong tỏa/);
  assert.throws(() => l.push(makeTx(l.cfg, b.sign, { type: 'create', key: sha('q'), sha256: sha('q'), size: 1 })), /phong tỏa/, 'node cũng phải chặn');
  assert.equal((await v.view(a)).frozen, false); assert.equal((await v.view(c)).cases.length, 0);

  const o = await v.overview(admin), k = o.cases[0];
  assert.deepEqual([o.cases.length, k.status, o.names[k.accused], o.names[k.from]], [1, 'open', 'binh', 'an']);
  assert.deepEqual([k.evidence.present, k.evidence.deleted.by, k.evidence.receipt], [false, a.code, receipt]);

  await assert.rejects(v.resolve(b, k.id, 'clear'), /chỉ admin/); await assert.rejects(v.resolve(a, k.id, 'clear'), /chỉ admin/);
  await v.resolve(admin, k.id, 'confirm'); assert.equal((await v.view(b)).frozen, true); assert.equal((await v.view(b)).cases[0].status, 'confirmed');
  await v.resolve(admin, k.id, 'clear'); assert.equal((await v.view(b)).frozen, false);
  await v.patrol(); await v.patrol(); assert.equal((await v.view(b)).frozen, false, 'đã được admin xác nhận thì không báo lại');
  await v.transfer(b, id, 'chi'); assert.deepEqual((await v.open(c, id)).data, DATA);
  assert.deepEqual(v.trail(c, id).map(t => t.type), ['create', 'send', 'alert', 'resolve', 'resolve', 'send']);
});

test('B dùng tài sản ngay sau khi chữ ký bị xóa hoặc bị sửa: bị báo tức thì', async () => {
  for (const spoil of [l => l.cloud.delete(l.keys('receipts/')[0]), l => l.cloud.set(l.keys('receipts/')[0], Buffer.from('{"sig":"giả"}'))]) {
    const l = lab(), v = l.vault; await l.admin(); const a = await l.join('an'), b = await l.join('binh'); await l.join('chi');
    const { id } = await v.add(a, 'x', DATA); await v.transfer(a, id, 'binh'); spoil(l);
    await assert.rejects(v.transfer(b, id, 'chi'), /ăn cắp/);
    assert.equal(l.chain.ledger.holds(b.code).length, 1); assert.equal(l.chain.assets.get(id).holder, b.code);
  }
});

test('không khóa oan: kho hỏng, mất hàng loạt, và A ký lại được', async () => {
  const l = lab(), v = l.vault; await l.admin(); const a = await l.join('an'), b = await l.join('binh'), ids = [];
  for (let i = 0; i < 4; i++) { ids.push((await v.add(a, 'f' + i, DATA)).id); await v.transfer(a, ids[i], 'binh'); }
  await v.patrol();
  l.clock.broken = true; for (let i = 0; i < 3; i++) await assert.rejects(v.patrol()); await assert.rejects(v.open(b, ids[0]), /chưa sẵn sàng/); l.clock.broken = false;
  const saved = l.keys('receipts/').map(k => [k, l.cloud.get(k)]); for (const [k] of saved) l.cloud.delete(k);
  for (let i = 0; i < 3; i++) await assert.rejects(v.patrol(), /Nghi kho lưu trữ hỏng/);
  assert.equal(l.chain.cases.size, 0); for (const [k, d] of saved) l.cloud.set(k, d);

  const r = (await v.view(a)).receipts[0].id, k = l.keys('receipts/').find(x => x.endsWith(r)), old = l.cloud.get(k);
  await v.dropSig(a, r); await v.patrol(); await v.remakeSig(a, r); await v.patrol(); await v.patrol();
  assert.deepEqual(l.cloud.get(k), old); assert.equal(l.chain.cases.size, 0);
  await assert.rejects(v.dropSig(b, r), /không có chữ ký/); await assert.rejects(v.remakeSig(b, r), /không có chữ ký/);
});
