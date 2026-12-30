// Client S3 tối giản (chữ ký AWS SigV4), không cần thư viện ngoài.
import http from 'node:http';
import { createHash, createHmac } from 'node:crypto';
import { pipeline } from 'node:stream/promises';

const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const hash = d => createHash('sha256').update(d).digest('hex');
const mac = (k, d) => createHmac('sha256', k).update(d).digest();
const XML = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = s => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : XML[n] ?? m);
const tag = (x, n) => { const m = x.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)); return m ? plain(m[1]) : ''; };

export function s3({ endpoint, accessKey, secretKey, bucket, region = 'us-east-1' }) {
  const base = new URL(endpoint);

  function send(method, key, { query = {}, headers = {}, payload = hash(''), write } = {}) {
    const path = '/' + bucket + (key === null ? '' : '/' + key.split('/').map(enc).join('/'));
    const qs = Object.keys(query).sort().map(k => enc(k) + '=' + enc(String(query[k]))).join('&');
    const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
    const signed = { host: base.host, 'x-amz-content-sha256': payload, 'x-amz-date': date };
    const names = Object.keys(signed).sort();
    const canon = [method, path, qs, ...names.map(n => `${n}:${signed[n]}`), '', names.join(';'), payload].join('\n');
    const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
    const key4 = [region, 's3', 'aws4_request'].reduce(mac, mac('AWS4' + secretKey, date.slice(0, 8)));
    const sig = createHmac('sha256', key4).update(['AWS4-HMAC-SHA256', date, scope, hash(canon)].join('\n')).digest('hex');
    const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
    return new Promise((ok, fail) => {
      const req = http.request({ host: base.hostname, port: base.port || 80, method, path: path + (qs && '?' + qs), headers: { ...headers, ...signed, authorization } }, ok);
      req.setTimeout(30000, () => req.destroy(new Error('S3 không phản hồi')));
      req.on('error', fail);
      if (write) write(req).catch(e => { req.destroy(e); fail(e); }); else req.end();
    });
  }
  async function text(res) { let s = ''; res.setEncoding('utf8'); for await (const c of res) s += c; return s; }
  async function good(res, allow = []) {
    if (res.statusCode < 300 || allow.includes(res.statusCode)) return res;
    const body = await text(res);
    throw new Error(`S3 trả về ${res.statusCode} ${tag(body, 'Code')}`);
  }

  return {
    async createBucket() { await text(await good(await send('PUT', null, { headers: { 'content-length': 0 } }), [409])); },
    async list(prefix = '') {
      const out = [];
      for (let token = ''; ;) {
        const x = await text(await good(await send('GET', null, { query: { 'list-type': 2, 'max-keys': 1000, ...(prefix && { prefix }), ...(token && { 'continuation-token': token }) } })));
        for (const [, c] of x.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = tag(c, 'Key');
          if (!key.endsWith('/')) out.push({ key, etag: tag(c, 'ETag').replaceAll('"', ''), size: +tag(c, 'Size'), time: Date.parse(tag(c, 'LastModified')) });
        }
        token = tag(x, 'IsTruncated') === 'true' ? tag(x, 'NextContinuationToken') : '';
        if (!token) return out;
      }
    },
    /** Trả về luồng đọc của object. */
    async get(key) { return good(await send('GET', key)); },
    async put(key, stream, size) {
      const res = await send('PUT', key, { payload: 'UNSIGNED-PAYLOAD', headers: { 'content-length': size }, write: req => pipeline(stream, req) });
      await text(await good(res));
    },
    async remove(key) { await text(await good(await send('DELETE', key), [404])); },
  };
}
