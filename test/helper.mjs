// Dựng một blockchain và kho lưu trữ giả trong bộ nhớ để thử phần tài sản.
import { generateKeyPairSync } from 'node:crypto';
import { Readable } from 'node:stream';
import { Chain, accountCode, blockHash, draft, hasWork, loadKey, seal, sha, txError } from '../lib/core.mjs';
import { createVault } from '../cloud/vault.mjs';

export const key = () => loadKey(generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
export const DATA = Buffer.from('nội dung bí mật của tấm ảnh');

export function lab(extra = {}) {
  const node = key(), con = key(), win = key();
  const cfg = { chainId: 't', bits: 4, validators: { n: node.pub }, signers: { console: con.pub, winhost: win.pub }, ...extra };
  const chain = new Chain(cfg), cloud = new Map(), clock = { t: 0, ready: true, broken: false };
  const mine = txs => { const b = draft(cfg, node, chain.head, txs); do { b.nonce++; b.hash = blockHash(b); } while (!hasWork(b.hash, cfg.bits)); return seal(cfg, node, b); };
  const up = () => { if (clock.broken) throw new Error('S3 không phản hồi'); };
  const store = {
    async list(p = '') { up(); return [...cloud].filter(([k]) => k.startsWith(p)).map(([k, v]) => ({ key: k, etag: sha(v) })); },
    async get(k) { up(); if (!cloud.has(k)) throw new Error('S3 trả về 404 NoSuchKey'); return Readable.from([cloud.get(k)]); },
    async put(k, s) { up(); const p = []; for await (const c of s) p.push(c); cloud.set(k, Buffer.concat(p)); },
    async remove(k) { cloud.delete(k); },
  };
  const submit = async t => { const e = txError(cfg, t) || chain.ledger.error(t, chain.head.height + 1); if (e) throw new Error(e); chain.push(mine([t])); };
  const vault = createVault({ cfg, me: con, store, chain: () => chain, submit, confirmed: async id => chain.ids.has(id), now: () => clock.t, wait: async () => {}, ready: () => clock.ready, isAdmin: pw => pw === 'mat-khau-admin' });
  const user = sid => vault.sessions.get(sid), join = async name => user(await vault.register(name, 'mat-khau-' + name));
  return {
    cfg, con, win, chain, cloud, vault, user, join, mine, clock, code: n => accountCode(cfg, n), keys: p => [...cloud.keys()].filter(k => k.startsWith(p)),
    push: (...t) => chain.push(mine(t)),
    async admin() { await vault.ensureAdmin('mat-khau-admin'); return user(await vault.login('admin', 'mat-khau-admin')); },
  };
}
