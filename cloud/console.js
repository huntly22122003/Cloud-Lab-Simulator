// Giao diện trang cloud. Mọi nội dung được tạo bằng DOM, không ghép chuỗi HTML, nên tên file lạ không chạy được mã.
const $ = id => document.getElementById(id), dlg = $('dlg');

// ---- Dựng phần tử ----
const ICONS = {
  home: 'M4 11l8-7 8 7v9H4z', box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', pen: 'M4 20h16M6 16l9-10 3 3-9 9-4 1z',
  book: 'M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3zM5 17a3 3 0 013-3h11', bell: 'M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0', users: 'M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM2.500 20a6.500 6.500 0 0113 0M16 4.500a3.500 3.500 0 010 6.500M18 14a6.500 6.500 0 013.500 6',
  disk: 'M5 6c0-1.700 3.100-3 7-3s7 1.300 7 3-3.100 3-7 3-7-1.300-7-3zM5 6v12c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12c0 1.700 3.100 3 7 3s7-1.300 7-3',
  net: 'M12 8a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM5 21a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM19 21a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM11 8l-5 8M13 8l5 8M7.500 18.500h9',
  chain: 'M10 14a4 4 0 005.700 0l3-3a4 4 0 00-5.700-5.700l-1 1M14 10a4 4 0 00-5.700 0l-3 3a4 4 0 005.700 5.700l1-1', shield: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z',
  ok: 'M5 12.500l4.500 4.500L19 7.500', bad: 'M6 6l12 12M18 6L6 18', warn: 'M12 4l9 16H3zM12 10v4M12 17v.5', clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 018 0v3', menu: 'M4 7h16M4 12h16M4 17h16', up: 'M12 16V4M7 9l5-5 5 5M4 20h16', down: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  out: 'M14 4H5v16h9M10 12h10M16 8l4 4-4 4', send: 'M4 12h15M13 6l6 6-6 6', dot: 'M8 12h8',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[name]); s.append(p);
  return s;
}
function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(x => x !== undefined && x !== null && x !== false && x !== ''));
  return e;
}
const btn = (text, onclick, { cls = '', pic, ...rest } = {}) => h('button', { type: 'button', class: 'btn ' + cls, onclick, ...rest }, pic && icon(pic), text);
const pill = ([cls, pic, text]) => h('span', { class: 'pill ' + cls }, icon(pic), text);
const short = (x, n = 10) => x ? h('code', { title: x, class: 'short' }, x.length > n ? x.slice(0, n) + '…' : x) : h('span', { class: 'dim' }, '-');
const size = n => { const u = ['B', 'KB', 'MB', 'GB']; let i = 0; while (n >= 1024 && i < 3) { n /= 1024; i++; } return n.toFixed(i ? 1 : 0).replace('.', ',') + ' ' + u[i]; };
const when = ts => new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const link = (href, ...text) => h('a', { href }, ...text);
const facts = rows => h('dl', { class: 'facts' }, rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const panel = (title, ...body) => h('section', { class: 'panel' }, h('header', {}, h('h2', {}, title)), ...body);
const note = (kind, ...body) => h('div', { class: 'note ' + kind }, icon(kind === 'bad' ? 'bad' : 'warn'), h('div', {}, ...body));

const filters = {};
/** Bảng có ô lọc. cols: [tên cột, dòng => nội dung, lớp CSS] */
function table(title, { id, cols, rows, empty, find, count = true }) {
  const q = (filters[id] ?? '').trim().toLowerCase(), shown = find && q ? rows.filter(r => find(r).toLowerCase().includes(q)) : rows;
  return h('section', { class: 'panel' },
    h('header', {}, h('h2', {}, count ? `${title} (${q ? shown.length + '/' : ''}${rows.length})` : title),
      find && rows.length > 0 && Object.assign(h('input', { id: 'f-' + id, type: 'search', placeholder: 'Lọc theo tên hoặc mã', 'aria-label': 'Lọc ' + title, oninput: e => { filters[id] = e.target.value; draw(); } }), { value: filters[id] ?? '' })),
    shown.length ? h('table', {}, h('thead', {}, h('tr', {}, cols.map(([n, , c]) => h('th', { class: c }, n)))),
      h('tbody', {}, shown.map(r => h('tr', {}, cols.map(([n, f, c]) => h('td', { class: c, 'data-label': n }, f(r)))))))
      : h('div', { class: 'empty' }, rows.length ? 'Không có dòng nào khớp ô lọc.' : empty));
}
function page(title, { crumb, about, acts }, ...body) {
  document.title = title + ' - Cloud Lab';
  return [h('div', {}, crumb && h('p', { class: 'crumb' }, link('#/' + crumb[0], crumb[1]), ' / ', title), h('div', { class: 'title' }, h('div', {}, h('h1', {}, title), about && h('p', {}, about)), acts && h('div', { class: 'acts' }, acts))), ...body];
}

// ---- Nói chuyện với máy chủ ----
let my = null, lab = null, all = null, last = '', lastChain = '', lastOk = Date.now(), fails = 0, version = 0, offline = '';
async function call(method, path, body, raw) {
  // Lấy dữ liệu thì chờ tối đa 10 giây, để một yêu cầu bị treo không làm trang đứng mãi
  const signal = method === 'GET' && !raw ? AbortSignal.timeout(10000) : undefined;
  let r; try { r = await fetch(path, { method, body, signal, headers: { 'X-App': '1' } }); } catch { throw new Error('Mất kết nối tới máy chủ'); }
  if (r.status === 401) { location.replace(my ? 'login#het-phien' : 'login'); return new Promise(() => {}); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Lỗi ' + r.status);
  return raw ? r.blob() : r.json().catch(() => { throw new Error('Mất kết nối tới máy chủ'); });
}
const q = encodeURIComponent;
let loading = null;
const load = () => loading ??= (async () => {
  try {
    const m = await call('GET', 'api/my/state');
    const [s, o] = m.admin ? await Promise.all([call('GET', 'api/state'), m.ready ? call('GET', 'api/admin/chain/overview') : null]) : [null, null];
    if (s?.disk) s.disk.free -= s.disk.free % 2 ** 26;  // đĩa nhích vài KB liên tục, không cần vẽ lại
    const chainText = JSON.stringify([m, o]), text = chainText + JSON.stringify(s), changed = text !== last || offline;
    const news = o && all && o.cases.filter(c => c.status === 'open' && !all.cases.some(x => x.id === c.id)).length;
    my = m; lab = s; all = o; last = text; offline = ''; lastOk = Date.now(); fails = 0;
    if (chainText !== lastChain) { lastChain = chainText; version++; }
    if (changed) draw();
    if (news) toast('Có vụ việc mới cần xem xét: blockchain vừa báo một tài sản ăn cắp.', 'bad');
    alarm();
  } catch (e) { fails++; if (offline !== e.message && fails >= 3 && Date.now() - lastOk > 12000) {  // chập chờn vài giây thì lặng lẽ thử lại
    offline = e.message; if (my) draw(); else $('main').firstElementChild.replaceChildren(note('bad', e.message)); } }
})().finally(() => { loading = null; });

function toast(text, kind = '') {
  const t = h('div', { class: 'toast ' + kind }, h('span', {}, text), h('button', { type: 'button', 'aria-label': 'Đóng', onclick: () => t.remove() }, icon('bad')));
  $('toasts').append(t);
  if (kind !== 'wait') setTimeout(() => t.remove(), kind === 'bad' ? 12000 : 6000);
  return t;
}
/** Chạy một việc và báo kết quả. */
async function run(text, job, done) {
  const t = toast(text, 'wait');
  try { const r = await job(t); if (r?.confirmed === false) toast('Đã gửi nhưng blockchain chưa xác nhận, hãy đợi thêm vài giây.'); else if (done) toast(done, 'ok'); }
  catch (e) { toast(e.message, 'bad'); }
  t.remove(); await loading; await load();
}
/** Hộp thoại có biểu mẫu. run trả về nội dung thì hiện tiếp nội dung đó. */
function ask({ title, body, ok, danger, cls = '', job }) {
  let busy = false;
  const msg = h('p', { class: 'msg', role: 'status' }), go = h('button', { class: 'btn ' + (danger ? 'danger solid' : 'primary') }, ok);
  const form = h('form', {}, h('div', { class: 'in' }, body, msg), h('footer', {}, btn('Hủy', () => busy || dlg.close()), go));
  form.onsubmit = async e => {
    e.preventDefault(); if (busy) return;
    busy = go.disabled = true; msg.className = 'msg'; msg.textContent = 'Đang chờ blockchain xác nhận…';
    try { const next = await job(Object.fromEntries(new FormData(form))); busy = false; next ? tell(next) : dlg.close(); }
    catch (err) { busy = go.disabled = false; msg.className = 'msg bad'; msg.textContent = err.message; }
    await loading; await load();
  };
  dlg.oncancel = e => { if (busy) e.preventDefault(); };
  show(title, cls, form);
}
const tell = ({ title, body, cls = '', acts = [] }) => { dlg.oncancel = null; show(title, cls, h('div', { class: 'in' }, body), h('footer', {}, acts, btn('Đóng', () => dlg.close(), { cls: acts.length ? '' : 'primary' }))); };
function show(title, cls, ...body) { if (dlg.open) dlg.close(); dlg.className = cls; dlg.replaceChildren(h('h2', {}, cls === 'alarm' && icon('warn'), title), ...body); dlg.showModal(); }
const go = to => { dlg.close(); location.hash = to; };

// ---- Nhãn dùng chung ----
const PROOF = {
  origin: ['', 'dot', 'Tự tạo'], ok: ['ok', 'ok', 'Khớp chữ ký'], waived: ['ok', 'shield', 'Admin đã xác nhận'], stolen: ['bad', 'warn', 'Ăn cắp: thiếu chữ ký'], checking: ['', 'clock', 'Đang đối chiếu'],
  passed: ['ok', 'ok', 'Đã khớp chữ ký khi chuyển tiếp'], legacy: ['', 'dot', 'Chuyển trước khi có chữ ký'], closed: ['', 'dot', 'Tài sản đã xóa'],
};
const TYPE = { create: 'Tạo tài sản', send: 'Chuyển', transfer: 'Chuyển (kiểu cũ)', burn: 'Xóa tài sản', account: 'Tạo tài khoản', alert: 'Báo ăn cắp', resolve: 'Admin phán quyết', record: 'Ký file', delete: 'Xóa file' };
const VERDICT = { clear: 'Mở khóa', confirm: 'Xác nhận ăn cắp' };
const CASE = { open: ['bad', 'warn', 'Chờ admin xem xét'], confirmed: ['bad', 'lock', 'Đã xác nhận ăn cắp'], cleared: ['ok', 'ok', 'Đã mở khóa'] };
const FILE = { ok: ['ok', 'ok', 'Khớp chữ ký'], bad: ['bad', 'bad', 'Nội dung bị đổi'], unsigned: ['warn', 'warn', 'Chưa ký'], missing: ['bad', 'bad', 'Mất khỏi kho'], checking: ['', 'clock', 'Đang kiểm tra'] };
/** Tên thật chỉ có với người mình đã chuyển cho hoặc nhận từ; còn lại là mã. */
function nameOf(code) {
  if (code === my.code) return my.name;
  return all?.names[code] || my.assets.find(a => a.from === code)?.fromName || my.receipts.find(r => r.to === code)?.toName || '';
}
const who = code => { const n = nameOf(code); return n ? h('span', {}, h('strong', {}, n), code === my.code && ' (bạn)', ' ', short(code)) : short(code); };
const coded = code => h('span', {}, short(code), code && code === my.code && ' (bạn)');
const whatTx = t => TYPE[t.type] + (t.verdict ? ': ' + VERDICT[t.verdict] : '');
const openCases = () => (my.admin ? all?.cases ?? [] : my.cases).filter(c => c.status === 'open').length;

// ---- Việc người dùng làm ----
function transfer(name, path, fromLab) {
  ask({
    title: 'Chuyển tài sản', ok: 'Ký và chuyển',
    body: [h('p', {}, 'Tài sản: ', h('strong', {}, name)),
      h('label', {}, 'Tên tài khoản nhận', h('input', { name: 'to', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: true, autofocus: true })),
      h('ul', { class: 'dim' }, h('li', {}, fromLab ? 'File rời kho chung và thành tài sản mã hóa của người nhận.' : 'Tài sản rời tài khoản của bạn, chỉ người nhận mở được.'), h('li', {}, 'Bạn giữ lại chữ ký chuyển giao trong Ví chữ ký.'), h('li', {}, 'Các node P2P đối chiếu chữ ký của chủ trước rồi mới cho chuyển.'))],
    job: async ({ to }) => {
      const r = await call('POST', path + q(to.trim())), person = to.trim().toLowerCase();
      if (!r.confirmed) throw new Error('Blockchain chưa xác nhận. Hãy đợi vài giây rồi xem lại danh sách tài sản');
      return { title: 'Đã chuyển', acts: [btn('Mở ví chữ ký', () => go('/chu-ky'), { cls: 'primary' })],
        body: [h('p', {}, h('strong', {}, name), ' đã thuộc về ', h('strong', {}, person), '.'), r.nodes && h('p', {}, `${r.nodes.ok}/${r.nodes.total} node P2P đã đối chiếu và ghi nhận.`),
          h('p', {}, `Chữ ký chuyển giao đã lưu trong ví của bạn. Hãy giữ nó: nếu chữ ký mất, tài sản của ${person} sẽ bị báo ăn cắp.`)] };
    },
  });
}
const sendAsset = a => transfer(a.name, `api/my/transfer?id=${a.id}&to=`);
const burnAsset = a => ask({ title: 'Xóa tài sản', ok: 'Xóa tài sản', danger: true, body: [h('p', {}, 'Xóa hẳn ', h('strong', {}, a.name), '? Nội dung không khôi phục được. Dấu vết giao dịch vẫn còn trên blockchain.')],
  job: async () => { await call('DELETE', 'api/my/asset?id=' + a.id); toast('Đã xóa ' + a.name, 'ok'); if (location.hash.includes(a.id)) location.hash = '/tai-san'; } });
const dropSig = r => {
  const name = r.name || 'tài sản', to = r.toName || 'người nhận';
  ask({
    title: 'Xóa chữ ký chuyển giao', ok: 'Xóa chữ ký', danger: true,
    body: r.live ? [note('bad', h('strong', {}, `Tài khoản ${to} sẽ bị phong tỏa.`), h('p', {}, `Chữ ký này chứng minh bạn đã chuyển ${name} cho ${to}. Khi nó mất, blockchain báo ${to} đang giữ tài sản ăn cắp và gửi vụ việc cho admin.`)), h('p', {}, 'Việc bạn xóa chữ ký được ghi lại và admin xem được.')]
      : [h('p', {}, 'Chữ ký này đã dùng xong hoặc tài sản không còn, nên xóa không ảnh hưởng ai.')],
    job: async () => { await call('DELETE', 'api/my/signature?id=' + r.id); toast('Đã xóa chữ ký', 'ok'); },
  });
};
const remakeSig = r => run('Đang ký lại…', () => call('POST', 'api/my/signature?id=' + r.id), r.accusing ? 'Đã ký lại. Vụ việc đang mở vẫn chờ admin quyết định.' : 'Đã ký lại, chữ ký khớp blockchain');
const passwordForm = () => ask({
  title: 'Đổi mật khẩu', ok: 'Đổi mật khẩu',
  body: [h('label', {}, 'Mật khẩu hiện tại', h('input', { name: 'old', type: 'password', autocomplete: 'current-password', required: true })), h('label', {}, 'Mật khẩu mới (ít nhất 8 ký tự)', h('input', { name: 'pw', type: 'password', autocomplete: 'new-password', minlength: 8, required: true })),
    h('label', {}, 'Nhập lại mật khẩu mới', h('input', { name: 'again', type: 'password', autocomplete: 'new-password', required: true }))],
  job: async f => { if (f.pw !== f.again) throw new Error('Hai mật khẩu mới không giống nhau'); await call('POST', 'api/my/password', JSON.stringify({ old: f.old, password: f.pw })); toast('Đã đổi mật khẩu. Các nơi đăng nhập khác đã bị đăng xuất.', 'ok'); },
});
function judge(c, verdict) {
  const name = nameOf(c.accused) || c.accused.slice(0, 10), clear = verdict === 'clear';
  ask({ title: clear ? 'Mở khóa tài khoản' : 'Xác nhận ăn cắp', ok: clear ? 'Mở khóa' : 'Xác nhận ăn cắp', danger: !clear,
    body: h('p', {}, clear ? `Tài khoản ${name} dùng lại được bình thường và được giữ tài sản này. Quyết định được ghi vào blockchain.` : `Tài khoản ${name} tiếp tục bị phong tỏa. Bạn vẫn có thể mở khóa sau. Quyết định được ghi vào blockchain.`),
    job: async () => { const r = await call('POST', `api/admin/chain/resolve?id=${c.id}&verdict=${verdict}`); if (!r.confirmed) throw new Error('Blockchain chưa xác nhận, hãy thử lại'); toast(clear ? `Đã mở khóa ${name}` : `Đã xác nhận, ${name} vẫn bị phong tỏa`, 'ok'); } });
}
function save(blob, name) { const u = URL.createObjectURL(blob), a = h('a', { href: u, download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
const download = (path, name) => run('Đang lấy ' + name + '…', async () => save(await call('GET', path, undefined, true), name));
/** Gửi file có hiện phần trăm. */
const put = (method, path, file, t) => new Promise((yes, no) => {
  const x = new XMLHttpRequest(); x.open(method, path); x.setRequestHeader('X-App', '1');
  x.upload.onprogress = e => { t.firstChild.textContent = e.loaded < e.total ? `Đang tải lên ${file.name}: ${Math.floor(100 * e.loaded / e.total)}%` : `${file.name}: đang chờ blockchain xác nhận…`; };
  x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch {} x.status === 200 ? yes(j) : no(new Error(j.error || 'Lỗi ' + x.status)); };
  x.onerror = () => no(new Error('Mất kết nối khi tải lên ' + file.name));
  x.send(file);
});
async function upload(files, shared) {
  for (const f of files) {
    if (shared && lab.files.some(x => x.key === f.name) && !confirm(`"${f.name}" đã có trong kho. Ghi đè?`)) continue;
    if (!shared && f.size > my.maxFile) { toast(`${f.name} quá lớn. Mỗi tài sản tối đa ${size(my.maxFile)}.`, 'bad'); continue; }
    await run(`Đang tải lên ${f.name}…`, t => shared ? put('PUT', 'api/file?key=' + q(f.name), f, t) : put('POST', 'api/my/asset?name=' + q(f.name), f, t), `Đã ghi ${f.name} vào blockchain`);
  }
}
function pick(shared) { const i = h('input', { type: 'file', multiple: true }); i.onchange = () => upload([...i.files], shared); i.click(); }

// ---- Xem nội dung ----
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml' };
const ext = name => name.split('.').pop().toLowerCase(), isText = name => ['txt', 'md', 'csv', 'json', 'log', 'yaml', 'yml'].includes(ext(name)), canShow = name => ext(name) in MIME || isText(name);
async function contentOf(path, name) {
  const blob = await call('GET', path, undefined, true);
  if (isText(name)) return h('pre', {}, (await blob.slice(0, 100000).text()) || '(file trống)');
  const u = URL.createObjectURL(new Blob([blob], { type: MIME[ext(name)] })), img = h('img', { src: u, alt: name });
  img.onload = () => URL.revokeObjectURL(u);
  img.onerror = () => { URL.revokeObjectURL(u); img.replaceWith('Không hiện được ảnh này, hãy tải xuống để xem.'); };
  return img;
}
const peek = f => run('Đang mở ' + f.key + '…', async () => { const v = await contentOf('api/file?key=' + q(f.key), f.key); tell({ title: f.key, cls: 'wide', body: h('div', { class: 'view' }, v) }); });

/** Dấu vết và nội dung của trang chi tiết đang mở; tải lại khi dữ liệu đổi. */
const now = { id: '', ver: -1, steps: null, error: '', hash: '', content: null };
function follow(id) {
  if (now.id !== id) Object.assign(now, { id, ver: -1, steps: null, error: '', hash: '', content: null });
  if (now.ver === version) return;
  now.ver = version;
  call('GET', 'api/my/trail?id=' + q(id)).then(s => { now.steps = s; now.error = ''; }, e => { now.error = e.message; }).then(() => now.id === id && draw());
}
function content(a) {
  if (my.frozen) return h('p', { class: 'dim' }, 'Không mở được khi tài khoản đang bị phong tỏa.');
  if (!canShow(a.name)) return h('p', { class: 'dim' }, 'Loại file này không xem trực tiếp được. Hãy bấm "Tải xuống".');
  if (now.hash !== a.sha256) {
    now.hash = a.sha256; now.content = h('p', { class: 'dim' }, 'Đang giải mã…');
    contentOf('api/my/asset?id=' + a.id, a.name).catch(e => { load(); return h('p', { class: 'bad' }, e.message); }).then(v => { if (now.hash === a.sha256) { now.content = v; draw(); } });
  }
  return h('div', { class: 'view' }, now.content);
}
function trail() {
  if (!now.steps) return h('p', { class: now.error ? 'bad' : 'dim' }, now.error || 'Đang tải dấu vết…');
  const MARK = { create: ['box', ''], send: ['send', ''], alert: ['warn', 'bad'], resolve: ['shield', ''], burn: ['bad', ''] };
  return h('ol', { class: 'trail' }, now.steps.map(t => {
    const [pic, base] = MARK[t.type], state = t.check && PROOF[t.check], tone = t.check === 'stolen' ? 'bad' : ['ok', 'passed', 'waived'].includes(t.check) || t.verdict === 'clear' ? 'ok' : t.verdict ? 'bad' : base;
    return h('li', {}, h('span', { class: 'mark ' + tone }, icon(pic)), h('h3', {}, whatTx(t), state && pill(state)),
      h('p', {}, t.type === 'send' ? [who(t.from), ' → ', who(t.to)] : t.type === 'alert' ? ['Người bị báo: ', who(t.to)] : t.type === 'resolve' ? ['Với tài khoản ', who(t.to)] : who(t.from)),
      t.receipt && h('p', {}, 'Mã chữ ký ', short(t.receipt, 16)), h('p', {}, when(t.ts), ', khối ', t.height !== undefined && `#${t.height} `, short(t.block, 16)));
  }));
}

// ---- Các trang ----
const logCols = height => [['Thời gian', t => when(t.ts), 'nowrap'], ['Giao dịch', whatTx], ['Mã giao dịch', t => short(t.tx)], ['Tài sản', t => short(t.asset)], ['Từ', t => coded(t.from)], ['Đến', t => coded(t.to)], ['Khối', t => height ? [`#${t.height} `, short(t.block, 8)] : short(t.block), 'nowrap']];
const logFind = t => [whatTx(t), t.tx, t.asset, t.from, t.to, t.block].join(' ');
const stat = (label, value, small, href) => h(href ? 'a' : 'div', { href }, h('span', {}, label), h('strong', {}, value), small && h('small', {}, small));

function home() {
  const total = my.assets.reduce((n, a) => n + a.size, 0), have = my.receipts.filter(r => r.present).length;
  const mine = h('div', { class: 'stats' }, stat('Tài sản đang giữ', my.assets.length, size(total), '#/tai-san'), stat('Chữ ký trong ví', have, my.receipts.length > have ? `${my.receipts.length - have} chữ ký đã bị xóa` : 'cho các lần chuyển đi', '#/chu-ky'),
    stat('Cảnh báo của tôi', my.cases.filter(c => c.status !== 'cleared').length, 'về tài sản đang giữ', '#/canh-bao'), stat('Tài khoản', my.frozen ? 'Bị phong tỏa' : 'Hoạt động', 'đăng nhập: ' + my.name, '#/tai-khoan'));
  const up = lab?.nodes.filter(n => n.up), d = lab?.disk;
  return page('Tổng quan', { acts: btn('Tải tài sản lên', () => pick(false), { cls: 'primary', pic: 'up', disabled: my.frozen || !my.ready }) },
    lab && h('div', { class: 'stats' }, stat('Vụ việc chờ xem xét', openCases(), 'do blockchain báo', '#/vu-viec'), stat('Node P2P', `${up.length}/${lab.nodes.length}`, 'đang chạy', '#/mang'), stat('Khối mới nhất', '#' + Math.max(0, ...up.map(n => n.height)), 'toàn bộ blockchain', '#/toan-bo'),
      stat('Người dùng', all?.accounts.length ?? '-', 'đã đăng ký', '#/nguoi-dung'), stat('Đĩa máy ảo còn', d ? size(d.free) : '-', d && 'trên tổng ' + size(d.total), '#/kho')),
    mine, table('Hoạt động gần đây của tôi', { id: 'recent', count: false, rows: my.log.slice(0, 8), cols: logCols(false), empty: 'Chưa có hoạt động nào.' }));
}
function assets() {
  dropTo = my.frozen ? null : f => upload(f, false);
  return page('Tài sản blockchain', { about: 'Chỉ bạn mở được các tài sản này. Chuyển cho người khác thì bạn mất tài sản và giữ lại chữ ký.', acts: btn('Tải lên', () => pick(false), { cls: 'primary', pic: 'up', disabled: my.frozen || !my.ready }) },
    table('Tài sản đang giữ', { id: 'assets', rows: my.assets, find: a => [a.name, a.id, a.fromName, a.from].join(' '), empty: ['Bạn chưa giữ tài sản nào. Bấm "Tải lên" hoặc kéo thả file vào đây.'],
      cols: [['Tên', a => link('#/tai-san/' + a.id, a.name), 'name'], ['Mã tài sản', a => short(a.id)], ['Nhận từ', a => a.fromName || (a.from ? short(a.from) : h('span', { class: 'dim' }, 'Tự tạo'))], ['Chữ ký bên chuyển', a => a.proof === 'origin' ? h('span', { class: 'dim' }, 'Không cần') : pill(PROOF[a.proof])],
        ['Kích thước', a => size(a.size), 'num'], ['Từ lúc', a => when(a.ts), 'nowrap'], ['', a => h('div', { class: 'acts' }, btn('Chuyển', () => sendAsset(a), { pic: 'send', disabled: my.frozen }), h('a', { class: 'btn', href: '#/tai-san/' + a.id }, 'Xem và dấu vết'))]] }));
}
function asset(id) {
  const a = my.assets.find(x => x.id === id);
  if (!a) return page('Không có tài sản này', { crumb: ['tai-san', 'Tài sản blockchain'], about: 'Bạn không giữ tài sản này. Nếu đã chuyển đi, xem chữ ký trong Ví chữ ký.', acts: h('a', { class: 'btn', href: '#/chu-ky' }, 'Mở ví chữ ký') });
  follow(id);
  const off = { disabled: my.frozen };
  return page(a.name, { crumb: ['tai-san', 'Tài sản blockchain'], acts: [btn('Chuyển', () => sendAsset(a), { cls: 'primary', pic: 'send', ...off }), btn('Tải xuống', () => download('api/my/asset?id=' + id, a.name), { pic: 'down', ...off }), btn('Xóa', () => burnAsset(a), { cls: 'danger', ...off })] },
    h('div', { class: 'two' }, h('div', { class: 'stack' }, panel('Nội dung', h('div', { class: 'in' }, content(a))),
      panel('Thông tin', h('div', { class: 'in' }, facts([a.from && ['Chữ ký', pill(PROOF[a.proof])], ['Nhận từ', a.from ? who(a.from) : 'Tự tạo'], ['Kích thước', size(a.size)], ['Từ lúc', when(a.ts)], ['Mã tài sản', h('code', {}, a.id)], a.receipt && ['Mã chữ ký', h('code', {}, a.receipt)], ['SHA-256', h('code', {}, a.sha256)], ['Khối', h('code', {}, a.block)]])))),
    panel('Dấu vết chuyển giao', h('div', { class: 'in' }, trail()))));
}
function wallet() {
  const state = r => r.present ? (r.live ? ['ok', 'ok', 'Đang bảo chứng'] : ['', 'ok', 'Đã dùng xong']) : r.accusing ? ['bad', 'warn', 'Đã xóa, bên nhận bị khóa'] : r.live ? ['bad', 'bad', 'Đã xóa'] : ['', 'bad', 'Đã xóa'];
  return page('Ví chữ ký', { about: 'Mỗi lần chuyển tài sản, bạn giữ lại chữ ký làm bằng chứng. Người nhận cần chữ ký này để tài sản được coi là hợp lệ và chuyển tiếp được.' },
    table('Chữ ký chuyển giao', { id: 'receipts', rows: my.receipts, find: r => [r.name, r.toName, r.id, r.asset].join(' '), empty: 'Chưa có chữ ký nào. Khi bạn chuyển một tài sản, chữ ký sẽ nằm ở đây.',
      cols: [['Mã chữ ký', r => short(r.id, 12)], ['Tài sản đã chuyển', r => r.name || short(r.asset), 'name'], ['Chuyển cho', r => r.toName || short(r.to)], ['Trạng thái', r => pill(state(r))], ['Lúc', r => when(r.ts), 'nowrap'],
        ['', r => h('div', { class: 'acts' }, r.present ? btn('Xóa chữ ký', () => dropSig(r), { cls: 'danger' }) : btn('Ký lại', () => remakeSig(r), { pic: 'pen' }))]] }));
}
const ledger = () => page('Sổ cái của tôi', { about: 'Các giao dịch có liên quan tới bạn, ở dạng mã. Giao dịch của người khác không hiện ở đây.' }, table('Giao dịch', { id: 'log', rows: my.log, cols: logCols(false), find: logFind, empty: 'Chưa có giao dịch nào.' }));
function alerts() {
  return page('Cảnh báo', { about: 'Cảnh báo của blockchain về tài sản bạn đang giữ.' }, my.cases.length ? my.cases.map(c => h('section', { class: 'panel' }, h('header', {}, h('h2', {}, 'Tài sản ăn cắp: ' + (c.name || c.asset.slice(0, 10) + '…')), pill(CASE[c.status])),
    h('div', { class: 'in' }, facts([['Lý do', 'Không tìm thấy chữ ký chuyển giao của bên chuyển.'], ['Bên chuyển', who(c.from)], ['Lúc báo', when(c.ts)], ['Mã tài sản', h('code', {}, c.asset)], ['Mã vụ việc', h('code', {}, c.id)],
      ['Kết quả', c.status === 'open' ? 'Admin đã nhận vụ việc và đang xem xét.' : `${CASE[c.status][2]} lúc ${when(c.decided)}.`]]))))
    : h('section', { class: 'panel' }, h('div', { class: 'empty' }, 'Không có cảnh báo nào.')));
}
const account = () => page('Tài khoản của tôi', { acts: btn('Đổi mật khẩu', passwordForm, { cls: 'primary', disabled: !my.ready }) }, panel('Thông tin', h('div', { class: 'in' }, facts([['Tên', my.name], ['Quyền', my.admin ? 'Quản trị viên' : 'Người dùng'], ['Trạng thái', pill(my.frozen ? ['bad', 'lock', 'Bị phong tỏa'] : ['ok', 'ok', 'Hoạt động'])], ['Mã trên blockchain', h('code', {}, my.code)]]))));

// Dành cho admin
function shared() {
  dropTo = f => upload(f, true);
  const d = lab.disk, low = d && d.free < lab.reserve * 2;
  return page('Kho chung', { about: `Bucket ${lab.bucket}, tự đồng bộ xuống thư mục CloudDrive trên máy Windows.`, acts: btn('Tải lên', () => pick(true), { cls: 'primary', pic: 'up' }) },
    d && h('section', { class: 'panel' }, h('div', { class: 'in' }, h('p', { class: low && 'bad' }, `Đĩa máy ảo còn ${size(d.free)} trên ${size(d.total)}${low ? '. Sắp hết dung lượng!' : ''}`), h('meter', { min: 0, max: d.total, high: d.total - lab.reserve * 2, value: d.total - d.free, 'aria-label': 'Dung lượng đã dùng' }))),
    table('File', { id: 'files', rows: lab.files, find: f => f.key, empty: 'Kho trống. Bấm "Tải lên" hoặc kéo thả file vào đây.',
      cols: [['Tên', f => f.key, 'name'], ['Kích thước', f => size(f.size), 'num'], ['Trạng thái', f => pill(FILE[f.status])], ['Người ký', f => f.signer ? h('span', { title: 'SHA-256: ' + f.sha256 }, `${f.signer}, khối #${f.height}`) : '-'],
        ['', f => { const u = 'api/file?key=' + q(f.key); return h('div', { class: 'acts' }, f.status !== 'missing' && canShow(f.key) && f.size < my.maxFile && btn('Xem', () => peek(f)), f.status !== 'missing' && h('a', { class: 'btn', href: u }, 'Tải xuống'),
          ['unsigned', 'bad'].includes(f.status) && btn('Chấp nhận và ký', () => ask({ title: 'Ký file', ok: 'Ký', body: h('p', {}, `Xác nhận nội dung hiện tại của "${f.key}" là đúng?`), job: async () => { await call('POST', 'api/sign?key=' + q(f.key)); toast('Đã ký ' + f.key, 'ok'); } })),
          f.status === 'ok' && btn('Chuyển', () => transfer(f.key, `api/give?key=${q(f.key)}&to=`, true), { pic: 'send', disabled: my.frozen || !my.ready }),
          btn('Xóa', () => ask({ title: 'Xóa file', ok: 'Xóa file', danger: true, body: h('p', {}, `Xóa "${f.key}" khỏi cloud? Máy Windows sẽ chuyển bản của nó vào CloudDrive/.trash.`), job: async () => { await call('DELETE', u); toast('Đã xóa ' + f.key, 'ok'); } }), { cls: 'danger' })); }]] }));
}
const network = () => page('Mạng P2P', { about: 'Các node ngang hàng tự kiểm tra chữ ký và giữ mỗi node một bản đầy đủ của blockchain. Cần 2/3 số node để tạo khối mới.' },
  table('Node', { id: 'nodes', rows: lab.nodes, empty: 'Chưa có node.', cols: [['Tên', n => h('strong', {}, n.name)], ['Trạng thái', n => pill(n.up ? ['ok', 'ok', 'Đang chạy'] : ['bad', 'bad', 'Không phản hồi'])], ['Khối', n => n.up ? '#' + n.height : '-', 'num'], ['Mã khối', n => short(n.hash, 16)], ['Nối với', n => n.peers?.join(', ') || '-'], ['Đang chờ ghi', n => n.pool ?? '-', 'num']] }),
  table('Khối mới nhất', { id: 'blocks', count: false, rows: lab.blocks, empty: 'Chưa có khối.', cols: [['Khối', b => '#' + b.height], ['Mã khối', b => short(b.hash, 16)], ['Node tạo', b => b.by], ['Lúc', b => b.height ? when(b.ts) : '-', 'nowrap'], ['Giao dịch', b => b.txs.map(t => TYPE[t.type] ?? t.type).join(', ') || '-']] }));
function everything() {
  if (!all) return notReady('Toàn bộ blockchain');
  return page('Toàn bộ blockchain', { about: 'Admin thấy mọi tài sản và giao dịch, nhưng chỉ ở dạng mã. Không có khóa của người giữ thì không mở được.' },
    table('Tài sản đang tồn tại', { id: 'all', rows: all.assets, find: a => [a.id, a.holder, a.from].join(' '), empty: 'Chưa có tài sản nào.', cols: [['Mã tài sản', a => link('#/toan-bo/' + a.id, short(a.id, 16))], ['Người giữ', a => coded(a.holder)], ['Nhận từ', a => a.from ? coded(a.from) : 'Tự tạo'], ['Chữ ký', a => pill(PROOF[a.proof])], ['Kích thước', a => size(a.size), 'num'], ['Khối', a => '#' + a.height, 'num'], ['Dữ liệu mã hóa', a => short(a.hex, 24)]] }),
    table('Giao dịch', { id: 'alllog', rows: all.log, cols: logCols(true), find: logFind, empty: 'Chưa có giao dịch nào.' }));
}
function anyAsset(id) {
  if (!all) return notReady('Toàn bộ blockchain');
  follow(id);
  const a = all.assets.find(x => x.id === id);
  return page('Tài sản ' + id.slice(0, 16) + '…', { crumb: ['toan-bo', 'Toàn bộ blockchain'], acts: a && btn('Tải bản mã hóa', () => download('api/admin/chain/raw?id=' + id, id.slice(0, 16) + '.ma'), { pic: 'down' }) },
    h('div', { class: 'two' }, panel('Thông tin', h('div', { class: 'in' }, a ? facts([['Chữ ký', pill(PROOF[a.proof])], ['Người giữ', who(a.holder)], a.from && ['Nhận từ', who(a.from)], ['Kích thước', size(a.size)], ['Mã tài sản', h('code', {}, a.id)], ['Khối', [`#${a.height} `, h('code', {}, a.block)]], ['Dữ liệu mã hóa', h('code', {}, a.hex)]]) : h('p', { class: 'dim' }, 'Tài sản đã bị xóa, chỉ còn dấu vết.'))),
      panel('Dấu vết chuyển giao', h('div', { class: 'in' }, trail()))));
}
function people() {
  if (!all) return notReady('Người dùng');
  return page('Người dùng', { about: 'Người dùng tự tạo tài khoản ở trang đăng nhập. Admin không xem hay đặt lại được mật khẩu của họ.' },
    table('Tài khoản', { id: 'people', rows: all.accounts, find: a => (all.names[a.code] ?? '') + ' ' + a.code, empty: 'Chưa có tài khoản.', cols: [['Tên', a => h('strong', {}, all.names[a.code] ?? '(chưa rõ, hiện sau lần đăng nhập tới)'), 'name'], ['Mã trên blockchain', a => short(a.code, 16)], ['Trạng thái', a => pill(a.frozen ? ['bad', 'lock', 'Bị phong tỏa'] : ['ok', 'ok', 'Hoạt động'])], ['Tài sản', a => a.assets, 'num'], ['Tạo lúc', a => when(a.ts), 'nowrap'], ['Khối', a => '#' + a.height, 'num']] }));
}
function cases() {
  if (!all) return notReady('Vụ việc');
  const card = c => {
    const e = c.evidence, from = nameOf(c.from) || 'bên chuyển', to = nameOf(c.accused) || 'người giữ', self = e?.deleted?.by === c.from;
    return h('section', { class: 'panel' }, h('header', {}, h('h2', {}, `${to} giữ tài sản không có chữ ký của ${from}`), pill(CASE[c.status])),
      h('div', { class: 'in' }, facts([['Người bị báo', who(c.accused)], ['Bên chuyển', who(c.from)], ['Lúc báo', when(c.ts)], ['Tài sản', link('#/toan-bo/' + c.asset, 'Xem dấu vết ', short(c.asset, 16))],
        e && ['Trên blockchain', [`${from} đã ký chuyển cho ${to} ở khối #${e.height}, lúc ${when(e.ts)}. Mã chữ ký `, short(e.receipt, 16)]],
        e && ['Trong ví bên chuyển', pill(e.present ? ['ok', 'ok', 'Chữ ký đã có lại'] : ['bad', 'bad', 'Không có chữ ký'])],
        e && ['Ai đã xóa', e.deleted ? h('span', {}, h('strong', {}, nameOf(e.deleted.by) || e.deleted.by.slice(0, 10)), ' tự xóa lúc ' + when(e.deleted.ts)) : 'Không ghi nhận ai xóa. Chữ ký có thể đã bị sửa thẳng trong kho lưu trữ.'],
        self && ['Lưu ý', `Bên chuyển tự xóa chữ ký sau khi đã chuyển, nên ${to} có thể không phải người ăn cắp.`],
        c.decided > 0 && ['Quyết định', `${CASE[c.status][2]} lúc ${when(c.decided)}`]])),
      c.status !== 'cleared' && h('div', { class: 'in acts' }, btn('Mở khóa ' + to, () => judge(c, 'clear'), { cls: 'primary', pic: 'ok' }), c.status === 'open' && btn('Xác nhận ăn cắp', () => judge(c, 'confirm'), { cls: 'danger', pic: 'lock' })));
  };
  return page('Vụ việc cần xem xét', { about: 'Khi tài sản không còn chữ ký của bên chuyển, blockchain phong tỏa người đang giữ và gửi vụ việc về đây.' }, all.cases.length ? all.cases.map(card) : h('section', { class: 'panel' }, h('div', { class: 'empty' }, 'Không có vụ việc nào.')));
}
const notReady = title => page(title, {}, note('warn', 'Blockchain hoặc kho lưu trữ chưa sẵn sàng. Hãy đăng xuất rồi đăng nhập lại sau vài giây.'));

const PAGES = [
  ['', '', 'home', 'Tổng quan', home],
  ['Blockchain của tôi', 'tai-san', 'box', 'Tài sản', assets, asset], ['Blockchain của tôi', 'chu-ky', 'pen', 'Ví chữ ký', wallet], ['Blockchain của tôi', 'so-cai', 'book', 'Sổ cái của tôi', ledger], ['Blockchain của tôi', 'canh-bao', 'bell', 'Cảnh báo', alerts],
  ['Quản trị', 'vu-viec', 'shield', 'Vụ việc cần xem xét', cases], ['Quản trị', 'kho', 'disk', 'Kho chung', shared], ['Quản trị', 'mang', 'net', 'Mạng P2P', network], ['Quản trị', 'toan-bo', 'chain', 'Toàn bộ blockchain', everything, anyAsset], ['Quản trị', 'nguoi-dung', 'users', 'Người dùng', people],
  ['Tài khoản', 'tai-khoan', 'user', 'Tài khoản của tôi', account],
];

// ---- Vẽ khung ----
let dropTo = null, shownAt = '';
function banners() {
  const live = my.cases.find(c => c.status !== 'cleared');
  return [offline && note('warn', offline + '. Đang thử lại.'),
    my.frozen && note('bad', h('strong', {}, 'Tài khoản bị phong tỏa: blockchain bạn đang giữ là blockchain ăn cắp.'), h('p', {}, `Không tìm thấy chữ ký chuyển giao của bên chuyển${live?.name ? ` cho "${live.name}"` : ''}. Bạn không thể mở, thêm, chuyển hoặc xóa tài sản cho tới khi admin xem xét xong. `, link('#/canh-bao', 'Xem cảnh báo'))),
    !my.ready && note('warn', 'Tài sản blockchain chưa sẵn sàng. Hãy đăng xuất rồi đăng nhập lại.'), lab?.problem && note('warn', lab.problem)];
}
function draw() {
  if (!my) return;
  const [at = '', id] = location.hash.replace(/^#?\/?/, '').split('/'), allowed = PAGES.filter(p => p[0] !== 'Quản trị' || my.admin);
  const found = allowed.find(p => p[1] === at) ?? allowed[0], [, path, , , list, detail] = found, n = openCases();
  const focus = document.activeElement?.id, sel = focus && document.activeElement.selectionStart;
  dropTo = null;
  let group = '';
  $('side').firstElementChild.replaceChildren(...allowed.flatMap(([g, p, pic, text]) => {
    const badge = p === 'vu-viec' ? n : p === 'canh-bao' ? my.cases.filter(c => c.status !== 'cleared').length : 0;
    const a = h('a', { href: '#/' + p, 'aria-current': p === path && 'page' }, icon(pic), text, badge > 0 && h('span', { class: 'count' }, badge));
    return g === group ? [a] : [h('h2', {}, group = g), a];
  }));
  const bell = $('bell'), text = n ? `${n} cảnh báo đang mở` : 'Không có cảnh báo';
  bell.replaceChildren(icon('bell'), ...(n ? [h('span', { class: 'count' }, n)] : [])); bell.title = text; bell.setAttribute('aria-label', text); bell.href = my.admin ? '#/vu-viec' : '#/canh-bao';
  $('me').querySelector('summary').replaceChildren(icon('user'), my.name);
  $('me').querySelector('div').replaceChildren(h('a', { href: '#/tai-khoan' }, icon('user'), 'Tài khoản của tôi'), h('button', { type: 'button', onclick: leave }, icon('out'), 'Đăng xuất'));
  $('main').firstElementChild.replaceChildren(...[...banners(), ...(id && detail ? detail(id) : list())].flat(9).filter(Boolean));
  const again = focus && $(focus); if (again && again !== document.activeElement) { again.focus(); if (sel !== null && sel !== undefined) again.setSelectionRange?.(sel, sel); }
  if (shownAt !== location.hash) { if (shownAt) scrollTo(0, 0); shownAt = location.hash; }
}
/** Hộp cảnh báo lớn, hiện một lần cho mỗi vụ việc. */
function alarm() {
  const c = my?.frozen && my.cases.find(x => x.status === 'open');
  if (!c || dlg.open || sessionStorage.getItem('case-' + c.id)) return;
  sessionStorage.setItem('case-' + c.id, '1');
  tell({ title: 'Đây là blockchain ăn cắp', cls: 'alarm', acts: [btn('Xem cảnh báo', () => go('/canh-bao'), { cls: 'primary' })],
    body: [h('p', {}, 'Blockchain không tìm thấy chữ ký chuyển giao của bên chuyển cho tài sản ', h('strong', {}, c.name || c.asset.slice(0, 16) + '…'), '.'), h('p', {}, h('strong', {}, 'Tài khoản của bạn đã bị phong tỏa.'), ' Vụ việc đã được gửi cho admin xem xét.')] });
}
async function leave() { await call('POST', 'api/logout').catch(() => {}); location.replace('login'); }

const side = open => { $('side').classList.toggle('open', open); $('menu').setAttribute('aria-expanded', open); };
$('menu').append(icon('menu'));
$('menu').onclick = () => side(!$('side').classList.contains('open'));
document.addEventListener('click', e => { if (!e.target.closest('#me') || e.target.closest('#me a')) $('me').open = false; if (!e.target.closest('#side, #menu') || e.target.closest('#side a')) side(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('me').open = false; side(false); } });
addEventListener('hashchange', () => { draw(); });
$('main').ondragover = e => { if (dropTo) e.preventDefault(); };
$('main').ondrop = e => { if (dropTo && e.dataTransfer.files.length) { e.preventDefault(); dropTo([...e.dataTransfer.files]); } };
load(); setInterval(load, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });  // tab ẩn bị trình duyệt làm chậm, quay lại thì tải ngay
