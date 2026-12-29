const API_URL = 'https://script.google.com/macros/s/AKfycbxhmz3c_wI9yS8RgYh3VWYxve_ggIpsqRHIDa0d8GCSL6k2rrn81-mZMdqVKmMD5y--dA/exec';
const $ = id => document.getElementById(id);
const LABELS = {'Наказ':'№ наказу','Службова записка':'Вихідний №','Лист':'Вхідний №','Розпорядження КМУ':'№ документа','Постанова КМУ':'№ документа'};
const STATUSES = ['Новий','В роботі','Виконано','Не виконано'];
let auth, all = [], admin = false, me = '', boss = false, extId = '', trash = false, tpls = [], tasks = [], editId = '', day = String(new Date().getFullYear());
let month = new Date(); month.setDate(1);

const iso = d => d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const ua = s => s.split('-').reverse().join('.');
// коли сервер створить наступне завдання і з яким терміном (правило як у daily в Apps Script)
function repeatInfo(t) {
  if (!t.repeat || !t.due || t.deleted) return '';
  const d = new Date(t.due + 'T00:00:00Z'), day = d.getUTCDate();
  if (t.repeat === 'Щотижня') d.setUTCDate(day + 7);
  else {
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + ({'Щомісяця': 1, 'Щороку': 12}[t.repeat] || 3));
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  }
  const now = new Date().toLocaleDateString('sv', {timeZone: 'Europe/Kyiv'});
  return (t.due > now ? 'Оновиться ' + ua(t.due) : 'Оновиться під час найближчого запуску') + ' о 8:00 → новий термін ' + ua(d.toISOString().slice(0, 10));
}
const esc = s => String(s).replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';');
// термін пункту: дата 31.03.2027 або «II квартал 2028» у кінці рядка
function itemDate(s) {
  let m = s.match(/(\d{2})\.(\d{2})\.(\d{4})\s*р?\.?\s*$/);
  if (m) return m[3] + '-' + m[2] + '-' + m[1];
  m = s.match(/([IІV]+)\s*кв[^\d]*(\d{4})\s*р?\.?\s*$/i);
  const q = m && ['I','II','III','IV'].indexOf(m[1].toUpperCase().replace(/І/g, 'I'));
  return m && q >= 0 ? m[2] + '-' + ['03-31','06-30','09-30','12-31'][q] : '';
}
const isLate = t => t.status !== 'Виконано' && t.due < iso(new Date());

async function call(name, args, done) {
  $('formMsg').textContent = '';
  $('msg').textContent = 'Зачекайте…';
  $('save').disabled = true;
  try {
    const r = await fetch(API_URL, {method: 'POST', body: JSON.stringify({name, auth, args}), signal: name === 'status' && AbortSignal.timeout ? AbortSignal.timeout(45000) : undefined});
    const res = await r.json();
    if (res.error) throw new Error(res.error);
    all = res.data.tasks; admin = res.data.admin; me = res.data.me; boss = res.data.boss;
    $('meName').textContent = '👤 ' + me + (boss ? ' · керівник' : admin ? ' · адмін' : '');
    tpls = res.data.templates;
    $('tpl').innerHTML = '<option value="">Без шаблону</option>' + tpls.map((x, i) => '<option value="'+i+'">'+esc(x.name)+'</option>').join('');
    auth = {u: res.data.me, t: res.data.token};
    try { if ($('keep').checked) localStorage.setItem('diary', JSON.stringify(auth)); } catch (e) {} fill(res.data.people);
    if (done) done();
    render();
    $('msg').textContent = '';
  } catch (e) {
    if (e.message === 'Невірний пароль') forget();
    $('msg').textContent = $('formMsg').textContent = 'Помилка: ' + e.message;
  }
  $('save').disabled = false;
}

function fill(people) {
  $('add').hidden = $('trash').hidden = false;
  const old = $('fwho').value, opts = people.map(p => '<option>'+esc(p)+'</option>').join('');
  $('who').innerHTML = '<option value="">Оберіть</option>' + opts;
  $('fwho').innerHTML = '<option value="">Усі виконавці</option>' + opts;
  $('fwho').value = old;
  $('co').innerHTML = people.map(p => '<label><input type="checkbox" value="'+esc(p)+'"> '+esc(p)+'</label>').join('');
}

const urgent = t => t.priority === 'Терміново' && t.status !== 'Виконано';
const decide = t => boss && t.newDue && !t.deleted ? btn('yes', t.id, 'Погодити') + btn('no', t.id, 'Відхилити') : '';
const extra = t => (t.control ? '<small class="bad">★ Контроль'+(t.control === 'На контролі' ? '' : ': '+esc(t.control.toLowerCase()))+'</small>' : '')
  + (t.from ? '<small>Від: '+esc(t.from)+'</small>' : '')
  + (t.signer ? '<small>Підпис: '+esc(t.signer)+'</small>' : '')
  + (t.outNo ? '<small>Відповідь № '+esc(t.outNo)+' від '+ua(t.outDate)+'</small>' : '') + (t.priority ? '<small class="bad">● Терміново</small>' : '')
  + (t.newDue ? '<small class="bad">Просять до '+ua(t.newDue)+': '+esc(t.reason)+'</small>'+decide(t) : '') + (/^https?:\/\//.test(t.link) ? '<small><a href="'+esc(t.link)+'" target="_blank" rel="noopener">Відкрити документ</a></small>' : '')
  + (t.repeat ? '<small class="rep">🔁 '+esc(t.repeat)+'<br>'+repeatInfo(t)+'</small>' : '')
  + '<small style="white-space:pre-wrap">'+esc(t.comments)+'</small>';
function nextItem(t) {
  const x = (t.items || '').split('\n').filter(s => !s.startsWith('✓') && itemDate(s)).sort((a, b) => itemDate(a).localeCompare(itemDate(b)))[0];
  return x ? '<small' + (itemDate(x) < iso(new Date()) ? ' class="bad"' : '') + '>Найближчий пункт: ' + esc(x) + '</small>' : '';
}
const btn = (act, id, name) => '<button data-'+act+'="'+esc(id)+'">'+name+'</button>';
const owner = t => admin || t.author === me;
const involved = t => owner(t) || t.who.split('; ').includes(me);
const acts = t => t.deleted ? (owner(t) ? btn('back', t.id, 'Відновити') : '') : (involved(t) ? btn('com', t.id, 'Коментар') + btn('fin', t.id, 'Відповідь') : '') + btn('copy', t.id, 'Копіювати') + (t.who.split('; ').includes(me) && t.status !== 'Виконано' && !t.newDue ? btn('ext', t.id, 'Продовжити') : '') + (owner(t) ? btn('edit', t.id, 'Змінити') + btn('del', t.id, 'Видалити') : '');

const short = v => v.split('; ').map(n => { const [last, ...rest] = n.split(' '); return last + (rest.length ? ' ' + rest.map(x => x[0] + '.').join(' ') : ''); }).join(', ');
const menu = t => { const a = acts(t); return a ? '<details class="menu"><summary aria-label="Дії">⋯</summary><div class="acts">'+a+'</div></details>' : ''; };

function left(t) {
  if (t.status === 'Виконано') return '<small>Виконано</small>';
  const n = Math.round((new Date(t.due) - new Date(iso(new Date()))) / 864e5), a = Math.abs(n);
  const word = {one:'день', few:'дні'}[new Intl.PluralRules('uk').select(a)] || 'днів';
  if (n === 0) return '<small class="bad">Термін сьогодні</small>';
  if (n < 0) return '<small class="bad">Прострочено на '+a+' '+word+'</small>';
  return '<small'+(n <= 3 ? ' class="bad"' : '')+'>Залишилось '+a+' '+word+'</small>';
}

function render() {
  tasks = all.filter(t => !!t.deleted === trash);
  const y = month.getFullYear(), m = month.getMonth();
  $('year').textContent = y;
  $('mname').textContent = month.toLocaleDateString('uk-UA', {month:'long', year:'numeric'});
  let html = ['Пн','Вт','Ср','Чт','Пт','Сб','Нд'].map(d => '<small>'+d+'</small>').join('') + '<span></span>'.repeat((month.getDay()+6)%7);
  for (let d = 1; d <= new Date(y, m+1, 0).getDate(); d++) {
    const key = iso(new Date(y, m, d)), list = tasks.filter(t => t.due === key);
    const cls = [list.length ? 'has' : '', list.some(isLate) ? 'late' : '', key === day ? 'on' : ''].join(' ');
    html += '<button class="'+cls+'" data-day="'+key+'" title="Завдань: '+list.length+'">'+d+'</button>';
  }
  $('cal').innerHTML = html;

  const chip = (key, name) => '<option value="'+key+'"'+((day || iso(month).slice(0,7)) === key ? ' selected' : '')+'>'+name+' ('+tasks.filter(t => t.due.startsWith(key)).length+')</option>';
  $('months').innerHTML = chip(String(y), 'Усі місяці') + Array.from({length:12}, (_, i) => chip(iso(new Date(y,i,1)).slice(0,7), new Date(y,i,1).toLocaleDateString('uk-UA',{month:'long'}))).join('')
    + (day && day.length !== 4 ? '<option selected disabled>'+(day === '2' ? 'Усі дати' : ua(day))+'</option>' : '');

  const soon = new Date(); soon.setDate(soon.getDate()+3);
  const link = t => '<div data-view="'+esc(t.id)+'" role="button" tabindex="0" title="Відкрити завдання">';
  const item = (t, head) => link(t)+'<b>'+head+'</b>: '+esc(t.type)+' '+esc(t.doc)+', '+esc(short(t.who))+'</div>';
  const overdue = tasks.filter(isLate).sort((a,b) => a.due.localeCompare(b.due));
  $('lateN').textContent = overdue.length;
  $('late').innerHTML = overdue.map(t => item(t, ua(t.due))).join('') || '<p>Протермінованих немає.</p>';
  const due = tasks.filter(t => t.status !== 'Виконано' && !isLate(t) && t.due <= iso(soon)).sort((a,b) => a.due.localeCompare(b.due));
  $('remindN').textContent = due.length;
  $('remind').innerHTML = due.map(t => {
    const when = t.due === iso(new Date()) ? 'Сьогодні' : 'Скоро';
    return link(t)+'<b>'+when+', '+ua(t.due)+'</b>: '+esc(t.type)+' '+esc(t.doc)+', '+esc(short(t.who))+'</div>';
  }).join('') || '<p>На найближчі 3 дні термінових завдань немає.</p>';

  const prefix = day || iso(month).slice(0,7);
  const q = $('search').value.toLowerCase();
  const list = tasks.filter(t => (q || t.due.startsWith(prefix))
    && (!$('fwho').value || t.who.split('; ').includes($('fwho').value))
    && (!$('fstatus').value || ($('fstatus').value === 'control' ? t.control : /^Що/.test($('fstatus').value) ? t.control === $('fstatus').value : t.status === $('fstatus').value))
    && (t.doc+' '+t.text).toLowerCase().includes(q))
    .sort((a,b) => urgent(b) - urgent(a) || a.due.localeCompare(b.due) * $('order').value);
  let last = '';
  const group = t => { const k = urgent(t) ? 'Терміново' : t.due.slice(0,7); if (k === last) return ''; last = k; return '<tr class="group"><td colspan="7">'+(urgent(t) ? k : new Date(k+'-01T00:00').toLocaleDateString('uk-UA',{month:'long',year:'numeric'}))+'</td></tr>'; };
  $('rows').innerHTML = list.map(t => group(t)+'<tr data-view="'+esc(t.id)+'" class="'+(isLate(t)?'late':'')+'"><td>'+esc(t.n)+'</td><td>'+esc(t.type)+'<small>'+esc(t.doc)+'</small></td><td><span style="white-space:pre-wrap">'+esc(t.text)+'</span>'+nextItem(t)+extra(t)+'</td><td>'+ua(t.due)+left(t)+'</td><td>'+esc(short(t.who))+'<small>Вніс: '+esc(short(t.author))+'</small></td><td>'
    + '<select '+(involved(t) ? '' : 'disabled title="Статус можуть змінювати виконавці, автор, керівник або адмін" ')+'class="s-'+t.status.split(' ')[0]+'" data-status="'+esc(t.id)+'" aria-label="Статус">'+STATUSES.map(s => '<option'+(s===t.status?' selected':'')+'>'+s+'</option>').join('')+'</select></td>'
    + '<td>'+menu(t)+'</td></tr>').join('')
    || '<tr><td colspan="7">Тут ще немає завдань. Натисніть «+ Нове завдання».</td></tr>';
}

function clearForm() {
  editId = '';
  ['doc','text','due','who','repeat','link','priority','regDate','from','signer','control','items','remindDays'].forEach(id => $(id).value = '');
  $('status').value = 'Новий';
  document.querySelectorAll('#co input').forEach(c => c.checked = false);
}
const coText = () => {
  const n = [...document.querySelectorAll('#co input:checked')].map(c => c.value);
  $('coSum').textContent = n.length ? n.join(', ') : 'Оберіть співвиконавців';
};
$('co').onchange = coText;
const typeChanged = () => $('docLabel').textContent = LABELS[$('type').value];
const openForm = title => { $('dlgTitle').textContent = title; $('formMsg').textContent = ''; typeChanged(); coText(); $('tpl').value = ''; $('coBox').open = false; $('dlg').showModal(); };
const shift = (m) => { month.setMonth(month.getMonth()+m); day = day.length === 4 ? String(month.getFullYear()) : ''; render(); };

async function loadNames() {
  try {
    const res = await (await fetch(API_URL, {method: 'POST', body: JSON.stringify({name: 'names'})})).json();
    if (res.error) throw new Error(res.error);
    $('user').innerHTML = '<option value="">Оберіть себе</option>' + res.data.map(p => '<option>'+esc(p)+'</option>').join('');
  } catch (e) {
    $('msg').textContent = 'Не вдалося завантажити список: ' + e.message;
  }
}
loadNames();
$('enter').onclick = () => { auth = {u: $('user').value, p: $('code').value}; call('load', [], showApp); };
const showApp = () => { $('login').hidden = true; $('app').hidden = false; $('out').hidden = false; };
const forget = () => { try { localStorage.removeItem('diary'); } catch (e) {} };
$('out').onclick = () => { forget(); location.reload(); };
let saved = null;
try { saved = JSON.parse(localStorage.getItem('diary')); } catch (e) {}
if (saved) { auth = saved; call('load', [], showApp); }
$('code').onkeydown = e => { if (e.key === 'Enter') $('enter').click(); };
$('today').textContent = new Date().toLocaleDateString('uk-UA', {weekday:'long', day:'numeric', month:'long', year:'numeric'});
$('type').onchange = typeChanged;
$('extNo').onclick = () => $('ext').close();
$('extSend').onclick = () => {
  const d = $('extDate').value, why = $('extWhy').value.trim();
  if (!d || !why) return alert('Вкажіть дату та пояснення');
  $('ext').close();
  call('ask', [extId, d, why]);
};
$('doneNo').onclick = () => $('done').close();
$('doneSend').onclick = () => {
  const no = $('outNo').value.trim(), d = $('outDate').value;
  if (!no || !d) return alert('Вкажіть номер і дату відповіді');
  $('done').close();
  call('done', [extId, no, d]);
};
$('tpl').onchange = () => {
  const x = tpls[$('tpl').value];
  if (!x) return;
  $('type').value = x.type; $('text').value = x.text; typeChanged();
  if (Number(x.days) > 0) { const d = new Date(); d.setDate(d.getDate() + Number(x.days)); $('due').value = iso(d); }
};
$('tplSave').onclick = () => {
  const text = $('text').value.trim();
  if (!text) return alert('Спочатку впишіть зміст документа');
  const name = prompt('Назва шаблону');
  if (!name) return;
  const days = prompt('Скільки днів на виконання? (можна залишити порожнім)') || '';
  call('template', [name.trim(), $('type').value, text, days.trim()]);
};
$('statClose').onclick = () => $('stat').close();
$('stats').onclick = () => {
  const y = String(month.getFullYear()), by = {};
  all.filter(t => !t.deleted && t.due.startsWith(y)).forEach(t => {
    const r = by[t.from || 'Не вказано'] || (by[t.from || 'Не вказано'] = [0, 0, 0]);
    r[0]++;
    if (t.status === 'Виконано') r[1]++;
    if (isLate(t)) r[2]++;
  });
  const rows = Object.entries(by).sort((a,b) => b[1][0] - a[1][0]).map(([k, r]) => '<tr><td>'+esc(k)+'</td><td>'+r.join('</td><td>')+'</td></tr>').join('');
  $('statBody').innerHTML = '<b>Документи за відправниками, '+y+'</b><table><tr><th>Від кого</th><th>Усього</th><th>Виконано</th><th>Прострочено</th></tr>'+(rows || '<tr><td colspan="4">Завдань за цей рік немає.</td></tr>')+'</table>';
  $('stat').showModal();
};
$('cancel').onclick = () => $('dlg').close();
$('add').onclick = () => { clearForm(); openForm('Нове завдання'); };
$('reload').onclick = () => call('load', []);
$('trash').onclick = () => { trash = !trash; day = trash ? '2' : ''; $('trash').textContent = trash ? 'До списку' : 'Кошик'; render(); };
$('save').onclick = () => {
  const t = {id: editId};
  ['type','doc','text','due','status','repeat','link','priority','regDate','from','signer','control','items','remindDays'].forEach(k => t[k] = $(k).value.trim());
  const who = $('who').value;
  t.who = who ? [who, ...[...document.querySelectorAll('#co input:checked')].map(c => c.value).filter(n => n !== who)].join('; ') : '';
  if (t.link && !/^https?:\/\//i.test(t.link)) t.link = 'https://' + t.link;
  const same = all.find(x => !x.deleted && x.id !== editId && x.type === t.type && x.doc.trim().toLowerCase() === t.doc.toLowerCase());
  if (t.doc && same && !confirm('Такий документ уже є: ' + same.type + ' № ' + same.doc + ' (завдання ' + same.n + '). Усе одно зберегти?')) return;
  call('save', [t], () => { month = new Date(t.due.slice(0,7)+'-01T00:00'); day = day.length === 4 ? t.due.slice(0,4) : ''; $('dlg').close(); });
};
$('prev').onclick = () => shift(-1);
$('next').onclick = () => shift(1);
$('yprev').onclick = () => shift(-12);
$('ynext').onclick = () => shift(12);
$('mine').onclick = () => { $('fwho').value = $('fwho').value === me ? '' : me; render(); };
$('all').onclick = () => { day = '2'; render(); };
$('cal').onclick = e => { const d = e.target.dataset.day; if (d) { day = day === d ? '' : d; render(); } };
$('months').onchange = e => {
  const k = e.target.value;
  if (k.length === 4) day = k; else { month = new Date(k+'-01T00:00'); day = ''; }
  render();
};
['order','fwho','fstatus','search'].forEach(id => $(id).oninput = render);
function setStatus(id, value) {
  const t = all.find(x => x.id === id), old = t.status;
  let ok = false;
  t.status = value;
  render();
  call('status', [id, value], () => ok = true).then(() => {
    if (ok) return;
    all.filter(x => x.id === id).forEach(x => x.status = old);
    render();
    $('view').close();
    alert('Не вдалося підтвердити збереження статусу. Натисніть «Оновити» та перевірте.\n' + $('msg').textContent);
  });
}
$('rows').onchange = e => { const id = e.target.dataset.status; if (id) setStatus(id, e.target.value); };
$('viewClose').onclick = () => $('view').close();
function show(t) {
  const box = (k, html, cls) => '<div class="f '+(cls || '')+'"><dt>'+k+'</dt><dd>'+html+'</dd></div>';
  const row = (k, v, cls) => v ? box(k, esc(v), cls) : '';
  const people = (k, list) => list.length ? box(k, list.map(n => '<span class="chip"><i>'+esc(n.split(' ').slice(0,2).map(x => x[0]).join(''))+'</i>'+esc(n)+'</span>').join(''), 'full') : '';
  $('viewBody').innerHTML = '<div class="vhead"><b>'+esc(t.type)+' № '+esc(t.doc)+'</b><div><span>'+esc(t.status)+'</span>'+(t.due ? '<span>📅 до '+ua(t.due)+'</span>' : '')+'</div></div>'
    + (t.text ? '<div class="vtext">'+esc(t.text)+'</div>' : '') + '<dl>'
    + row('# Порядковий №', t.n) + row('🗓 Дата реєстрації', t.regDate && ua(t.regDate)) + row('🏛 Від кого', t.from) + row('✍️ За підписом', t.signer) + row('⏰ Термін виконання', ua(t.due)) + row('👁 Контроль', t.control) + row('Відповідь', t.outNo && '№ ' + t.outNo + ' від ' + ua(t.outDate))
    + row('🔥 Пріоритет', t.priority, 'hot') + people('👤 Відповідальний', t.who.split('; ').slice(0,1).filter(Boolean)) + people('👥 Співвиконавці', t.who.split('; ').slice(1))
    + row('📝 Вніс', t.author, 'full meta') + row('Внесено', t.created, 'meta') + row('Змінено', t.changed, 'meta') + row('🔁 Повтор', t.repeat ? t.repeat + '\n' + repeatInfo(t) : '', 'full') + row('🔔 Нагадати за (днів)', t.remindDays)
    + row('Запит на новий термін', t.newDue ? ua(t.newDue) + ': ' + t.reason : '', 'full') + row('💬 Коментарі', t.comments, 'full') + '</dl>'
    + (/^https?:\/\//i.test(t.link) ? '<a class="doclink" href="'+esc(t.link)+'" target="_blank" rel="noopener"><i>📄</i><span><strong>Відкрити документ</strong><small>'+esc(t.link.split('/')[2])+'</small></span><em>→</em></a>' : '<p>Посилання: ' + esc(t.link || 'не додано') + '</p>');
  (t.items || '').split('\n').forEach((s, i) => {
    if (!s.trim()) return;
    const p = document.createElement('p'), c = document.createElement('input');
    c.type = 'checkbox'; c.checked = s.startsWith('✓'); c.disabled = !involved(t) || !!t.deleted;
    c.onchange = () => { $('view').close(); call('item', [t.id, i]); };
    p.append(c, ' ' + s.replace(/^✓ /, ''));
    $('viewBody').append(p);
  });
  const bar = document.createElement('div');
  bar.className = 'vacts';
  bar.innerHTML = (involved(t) && !t.deleted ? '<div class="vstat">' + STATUSES.map(v => '<button data-set="'+v+'"'+(v === t.status ? ' class="on" aria-pressed="true"' : '')+'>'+(v === t.status ? '✓ ' : '')+v+'</button>').join('') + '</div>' : '')
    + '<div>' + decide(t) + acts(t) + '</div>';
  bar.onclick = e => {
    const b = e.target.closest('button');
    if (!b) return;
    $('view').close();
    if (!b.dataset.set) return rowClick(e);
    if (b.dataset.set !== t.status) setStatus(t.id, b.dataset.set);
    show(all.find(x => x.id === t.id));
  };
  $('viewBody').append(bar);
  $('view').showModal();
  $('view').scrollTop = 0;
}
['late','remind'].forEach(id => {
  $(id).onclick = e => {
    const el = e.target.closest('[data-view]');
    if (el) show(all.find(t => t.id === el.dataset.view));
  };
  $(id).onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); } };
});
function rowClick(e) {
  if (!e.target.closest('button,select,a,.menu')) {
    const row = e.target.closest('tr[data-view]');
    if (row) show(all.find(t => t.id === row.dataset.view));
  }
  const {edit, del, back, com, ext, yes, no, fin, copy} = e.target.dataset;
  if (copy) {
    const t = all.find(x => x.id === copy), w = t.who.split('; ');
    clearForm();
    ['type','text','priority','from','signer','control','items','remindDays'].forEach(k => $(k).value = t[k] || '');
    $('who').value = w[0];
    document.querySelectorAll('#co input').forEach(c => c.checked = w.slice(1).includes(c.value));
    openForm('Копія завдання: вкажіть № і термін');
  }
  if (fin) { const t = all.find(x => x.id === fin); extId = fin; $('outNo').value = t.outNo; $('outDate').value = t.outDate || iso(new Date()); $('done').showModal(); }
  if (ext) { extId = ext; $('extDate').value = $('extWhy').value = ''; $('ext').showModal(); }
  if (yes) call('decide', [yes, true]);
  if (no) call('decide', [no, false]);
  if (del && confirm('Перемістити в кошик?')) call('trash', [del, true]);
  if (back) call('trash', [back, false]);
  if (com) { const text = prompt('Ваш коментар'); if (text) call('comment', [com, text]); }
  if (edit) {
    const t = all.find(x => x.id === edit), w = t.who.split('; ');
    clearForm();
    editId = edit;
    ['type','doc','text','due','status','repeat','link','priority','regDate','from','signer','control','items','remindDays'].forEach(k => $(k).value = t[k] || '');
    $('who').value = w[0];
    document.querySelectorAll('#co input').forEach(c => c.checked = w.slice(1).includes(c.value));
    openForm('Зміна завдання');
  }
}
$('rows').onclick = rowClick;
