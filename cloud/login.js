const $ = id => document.getElementById(id), form = $('form');
let fresh = false, tries = 0;
const say = (text, bad) => { $('msg').textContent = text; $('msg').className = bad ? 'msg bad' : 'msg'; };

function mode(isNew) {
  fresh = isNew;
  $('tab-login').setAttribute('aria-selected', !fresh);
  $('tab-new').setAttribute('aria-selected', fresh);
  form.setAttribute('aria-labelledby', fresh ? 'tab-new' : 'tab-login');
  for (const e of document.querySelectorAll('.new')) e.hidden = !fresh;
  form.again.disabled = !fresh;
  form.password.autocomplete = fresh ? 'new-password' : 'current-password';
  if (fresh) form.password.minLength = 8; else form.password.removeAttribute('minlength');
  $('go').textContent = fresh ? 'Tạo tài khoản' : 'Đăng nhập';
  document.title = (fresh ? 'Tạo tài khoản' : 'Đăng nhập') + ' - Cloud Lab';
  say(''); form.name.focus();
}
$('tab-login').onclick = () => mode(false);
$('tab-new').onclick = () => mode(true);
$('see').onchange = e => { form.password.type = form.again.type = e.target.checked ? 'text' : 'password'; };

form.onsubmit = async e => {
  e.preventDefault();
  if (fresh && form.password.value !== form.again.value) return say('Hai mật khẩu không giống nhau', true);
  $('go').disabled = true;
  say(fresh ? 'Đang tạo khóa và ghi tài khoản vào blockchain…' : 'Đang đăng nhập…');
  try {
    const body = JSON.stringify({ name: form.name.value, password: form.password.value });
    const r = await fetch('api/' + (fresh ? 'register' : 'login'), { method: 'POST', headers: { 'X-App': '1' }, body, signal: AbortSignal.timeout(40000) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 503 && ++tries < 10) {  // máy chủ vừa khởi động lại: tự thử tiếp
      say(j.error || 'Hệ thống đang khởi động…');
      setTimeout(() => { $('go').disabled = false; form.requestSubmit($('go')); }, 2000);
      return;
    }
    tries = 0;
    if (!r.ok) throw new Error(j.error || 'Lỗi ' + r.status);
    location.replace('./');
  } catch (err) {
    say(err instanceof TypeError || err.name === 'TimeoutError' ? 'Không kết nối được máy chủ' : err.message, true);
    $('go').disabled = false; form.password.select();
  }
};
if (location.hash === '#het-phien') { say('Phiên đăng nhập đã hết: quá 1 giờ không thao tác, hoặc máy chủ vừa cập nhật. Hãy đăng nhập lại.'); history.replaceState(null, '', 'login'); }
