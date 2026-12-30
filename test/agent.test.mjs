import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { Readable } from 'node:stream';
import { Chain, blockHash, draft, hasWork, loadKey, makeTx, seal, sha } from '../lib/core.mjs';
import { createAgent, localPath } from '../agent/agent.mjs';

const TMP = path.join(import.meta.dirname, '..', '.tmp');
const pem = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });

function lab(t) {
  const root = fs.mkdtempSync(path.join(TMP, 'agent-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const node = loadKey(pem()), con = loadKey(pem()), winPem = pem();
  const cfg = { chainId: 't', bits: 4, validators: { n: node.pub }, signers: { console: con.pub, winhost: loadKey(winPem).pub } };
  const chain = new Chain(cfg), cloud = new Map(), logs = [];
  let v = 0;
  const add = tx => { const b = draft(cfg, node, chain.head, [tx]); do { b.nonce++; b.hash = blockHash(b); } while (!hasWork(b.hash, cfg.bits)); chain.push(seal(cfg, node, b)); };
  const put = (key, text) => cloud.set(key, { text, etag: String(++v) });
  const store = {
    async list() { return [...cloud].map(([key, o]) => ({ key, etag: o.etag, size: Buffer.byteLength(o.text) })); },
    async get(k) { return Readable.from([Buffer.from(cloud.get(k).text)]); },
    async put(k, s) { let x = ''; for await (const c of s) x += c; put(k, x); },
  };
  const api = async (m, p, body) => p.startsWith('/api/blocks') ? chain.blocks.slice(+p.split('=')[1]) : p === '/api/disk' ? { free: 1e12, reserve: 1 } : (add(body), { confirmed: true });
  const down = path.join(root, 'down'), up = path.join(root, 'up');
  const agent = createAgent({ cfg, pem: winPem, store, api, down, up, stateFile: path.join(root, 'state', 's.json'), log: x => logs.push(x) });
  return { agent, cloud, put, logs, down, up, chain, record: (key, text) => add(makeTx(cfg, con, { key, sha256: sha(text), size: 1 })), del: key => add(makeTx(cfg, con, { type: 'delete', key })),
    read: k => fs.readFileSync(path.join(down, k), 'utf8'), has: k => fs.existsSync(path.join(down, k)), trash: () => fs.existsSync(path.join(down, '.trash')) ? fs.readdirSync(path.join(down, '.trash')) : [] };
}

test('tên nguy hiểm không thoát khỏi thư mục', () => {
  for (const k of ['../x', 'a/../../x', 'C:/x', 'a\\b', 'nul', 'a/COM1.txt', '/x', 'a//b', '.trash/x', 'a.', 'x:ads']) assert.equal(localPath('D:/r', k), null, k);
  assert.equal(localPath('D:/r', 'thư mục/tệp.txt'), path.join('D:/r', 'thư mục', 'tệp.txt'));
});

test('chỉ tải file đã ký và khớp hash', async t => {
  const l = lab(t);
  l.put('a.txt', 'xin chào'); l.put('b/c.txt', 'giả'); l.record('b/c.txt', 'thật');
  await l.agent.tick();
  assert.equal(l.has('a.txt'), false); assert.equal(l.has('b/c.txt'), false);
  l.record('a.txt', 'xin chào');
  await l.agent.tick();
  assert.equal(l.read('a.txt'), 'xin chào'); assert.equal(l.has('b/c.txt'), false); assert.equal(l.has('b/c.txt.part'), false);
});

test('nội dung trên cloud bị đổi thì giữ bản đúng trên máy', async t => {
  const l = lab(t);
  l.put('a', 'gốc'); l.record('a', 'gốc'); await l.agent.tick();
  l.put('a', 'bị sửa'); await l.agent.tick();
  assert.equal(l.read('a'), 'gốc');
  l.record('a', 'bị sửa'); await l.agent.tick();
  assert.equal(l.read('a'), 'bị sửa');
});

test('không làm mất bản sửa trên máy, và chỉ xóa khi lệnh xóa đã ký', async t => {
  const l = lab(t);
  l.put('a', 'v1'); l.record('a', 'v1'); await l.agent.tick();
  fs.writeFileSync(path.join(l.down, 'a'), 'tôi sửa');
  l.put('a', 'v2'); l.record('a', 'v2'); await l.agent.tick();
  assert.equal(l.read('a'), 'v2');
  assert.equal(fs.readFileSync(path.join(l.down, '.trash', l.trash()[0]), 'utf8'), 'tôi sửa');
  l.cloud.delete('a'); await l.agent.tick();
  assert.equal(l.read('a'), 'v2');
  l.del('a'); await l.agent.tick();
  assert.equal(l.has('a'), false); assert.equal(l.trash().length, 2);
});

test('đẩy file lên và ký bằng khóa của Windows', async t => {
  const l = lab(t), f = path.join(l.up, 'x', 'báo cáo.txt');
  fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, 'dữ liệu'); fs.utimesSync(f, new Date(1e12), new Date(1e12));
  await l.agent.tick(); await l.agent.tick();
  assert.equal(l.chain.files.get('x/báo cáo.txt').signer, 'winhost');
  assert.equal(l.read('x/báo cáo.txt'), 'dữ liệu');
  assert.equal(l.chain.head.height, 1);
});
