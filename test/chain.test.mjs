import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { Chain, blockHash, draft, hasWork, loadKey, makeTx, seal, sha, txError } from '../lib/core.mjs';
import { startNode } from '../chain/node.mjs';

const TMP = path.join(import.meta.dirname, '..', '.tmp');  // không dùng thư mục tạm của Windows (ổ C)
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
const names = ['chain-0', 'chain-1', 'chain-2'];
const pems = Object.fromEntries([...names, 'console', 'la'].map(n => [n, pem()]));
const key = Object.fromEntries(Object.entries(pems).map(([n, p]) => [n, loadKey(p)]));
const cfg = { chainId: 'test', bits: 8, validators: Object.fromEntries(names.map(n => [n, key[n].pub])), signers: { console: key.console.pub } };
const tx = (k, text = k, who = 'console') => makeTx(cfg, key[who], { key: k, sha256: sha(text), size: 1 });
function mine(chain, txs, who = 'chain-0', c = cfg) {
  const b = draft(c, key[who], chain.head, txs);
  do { b.nonce++; b.hash = blockHash(b); } while (!hasWork(b.hash, c.bits));
  return seal(c, key[who], b);
}
const until = async (what, fn, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (fn()) return; assert.fail('hết giờ: ' + what); };

test('chữ ký giao dịch', () => {
  assert.equal(txError(cfg, tx('a')), '');
  assert.match(txError(cfg, tx('a', 'a', 'la')), /không được phép/);
  assert.match(txError(cfg, { ...tx('a'), sha256: sha('khác') }), /id không khớp/);
  assert.match(txError(cfg, { ...tx('a'), sig: tx('b').sig }), /chữ ký/);
  assert.notEqual(txError({ ...cfg, chainId: 'khác' }, tx('a')), '');
});

test('khối bị sửa, ký sai, hoặc lặp giao dịch đều bị từ chối', () => {
  const c = new Chain(cfg), t = tx('a'), good = mine(c, [t]);
  assert.throws(() => c.push({ ...good, txs: [tx('b')] }), /merkle/);
  assert.throws(() => c.push({ ...good, ts: good.ts + 1 }), /hash khối/);
  assert.throws(() => c.push({ ...good, sig: mine(c, [t], 'chain-1').sig }), /chữ ký khối/);
  assert.throws(() => c.push(mine(c, [t], 'la')), /node tạo khối/);
  c.push(good);
  assert.throws(() => c.push(mine(c, [t])), /lặp lại/);
  assert.equal(c.files.get('a').signer, 'console');
});

test('đổi nhánh: chuỗi dài hơn thắng, giao dịch bị rớt được trả lại', () => {
  const a = new Chain(cfg), b = new Chain(cfg);
  a.push(mine(a, [tx('chỉ-a')]));
  b.push(mine(b, [tx('b1')])); b.push(mine(b, [tx('b2')]));
  assert.equal(b.adopt(a.blocks.slice(1)), null);
  assert.deepEqual(a.adopt(b.blocks.slice(1)).map(t => t.key), ['chỉ-a']);
  assert.equal(a.head.hash, b.head.hash);
});

test('mạng P2P 3 node: đồng thuận, chịu lỗi, tự sửa dữ liệu trên đĩa', async t => {
  const base = 21000 + Math.floor(Math.random() * 2000) * 10;
  const root = fs.mkdtempSync(path.join(TMP, 'p2p-'));
  const up = i => startNode({ name: names[i], cfg, pem: pems[names[i]], dataDir: path.join(root, names[i]), host: '127.0.0.1', p2pPort: base + i, apiPort: base + 5 + i, log() {},
    peers: names.flatMap((n, j) => j === i ? [] : [{ name: n, addr: '127.0.0.1:' + (base + j) }]) });
  const n = [up(0), up(1), up(2)];
  t.after(() => { n.forEach(x => x.stop()); fs.rmSync(root, { recursive: true, force: true }); });
  const agree = (list, k) => list.every(x => x.chain.files.has(k) && x.chain.head.hash === list[0].chain.head.hash);

  await until('nối đủ', () => n.every(x => x.links.size === 2));
  for (let i = 0; i < 20; i++) assert.equal(n[i % 3].addTx(tx('f' + i)), '');
  await until('20 giao dịch', () => agree(n, 'f19') && n.every(x => x.chain.files.size === 20));

  n[2].stop();
  await until('còn 2 node', () => n[0].links.size === 1 && n[1].links.size === 1);
  n[0].addTx(tx('khi-node-2-tắt'));
  await until('2 node vẫn chạy', () => agree([n[0], n[1]], 'khi-node-2-tắt'));

  const file = path.join(root, names[2], 'blocks.jsonl');
  const text = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, text.replace(sha('f0'), sha('giả mạo')));
  assert.notEqual(fs.readFileSync(file, 'utf8'), text);
  n[2] = up(2);
  assert.equal(n[2].chain.files.get('f0')?.sha256 === sha('giả mạo'), false);
  await until('node 2 lấy lại dữ liệu', () => agree(n, 'khi-node-2-tắt'));
  assert.equal(n[2].chain.files.get('f0').sha256, sha('f0'));

  n[1].stop(); n[2].stop();
  await until('mất đa số', () => n[0].links.size === 0);
  const h = n[0].chain.head.height;
  n[0].addTx(tx('chờ-đa-số'));
  await new Promise(r => setTimeout(r, 700));
  assert.equal(n[0].chain.head.height, h);
  n[1] = up(1); n[2] = up(2);
  await until('đa số trở lại', () => agree(n, 'chờ-đa-số'));
});
