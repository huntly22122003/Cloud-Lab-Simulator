// Vài hàm HTTP dùng chung.
export class Bad extends Error { constructor(code, text) { super(text); this.code = code; } }

const SAFE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin' };
export function sendJson(res, body, extra = {}, code = 200) {
  res.writeHead(code, { 'content-type': 'application/json', ...SAFE, ...extra });
  res.end(JSON.stringify(body));
}
export function sendStatic(res, type, body) {
  res.writeHead(200, { 'content-type': type + '; charset=utf-8', ...SAFE, 'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" });
  res.end(body);
}
/** Luôn trả file dưới dạng tải về, để nội dung do người dùng đưa lên không chạy được trong trang. */
export const fileHeaders = (name, size) => ({
  ...SAFE, 'content-type': 'application/octet-stream', 'content-length': size,
  'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16)),
});
export async function readBody(req, max, tooBig = 'Dữ liệu quá lớn') {
  const parts = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > max) throw new Bad(413, tooBig); parts.push(c); }
  return Buffer.concat(parts);
}
export async function readJson(req) {
  const body = await readBody(req, 8192);
  try { const o = JSON.parse(body); if (o && typeof o === 'object') return o; } catch {}
  throw new Bad(400, 'Dữ liệu sai');
}
