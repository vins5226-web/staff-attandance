import {
  sb, configured, h, put, $, toast, errMsg, modal, loadSettings, settings, fmtTime, fmtDate, todayStr, addDays,
  mins, getPosition, distanceM, reverseGeocode, registerSW, notConfiguredScreen, isoDow, monthRange,
} from './common.js';
import { authScreen, signOut } from './auth.js';

const root = $('#app');
let me = null;           // my profile
let sites = [];
let shifts = [];
let tab = 'home';
let clockTimer = null;

registerSW();
start();

async function start() {
  if (!configured) return notConfiguredScreen(root);
  await loadSettings();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return authScreen(root, start);
  await loadSettings();
  const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error || !data) { toast(errMsg(error || 'Profile not found'), 'err'); return authScreen(root, start); }
  me = data;
  if (!me.active) return pendingScreen();
  [{ data: sites }, { data: shifts }] = await Promise.all([
    sb.from('sites').select('*').eq('active', true),
    sb.from('shifts').select('*'),
  ]);
  sites ||= []; shifts ||= [];
  shell();
}

function pendingScreen() {
  put(root, h('div', { class: 'auth-card' },
    h('h2', {}, `Hi ${me.full_name || 'there'}`),
    h('p', {}, 'Your account is waiting for approval. Please ask your admin to approve it, then tap the button below.'),
    h('button', { class: 'btn primary block', onclick: () => start() }, 'Check again'),
    h('p', { class: 'center' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); signOut(); } }, 'Sign out'))));
}

// ---------------------------------------------------------------- layout
function shell() {
  const tabs = [
    ['home', 'Clock', '⏱'], ['history', 'History', '📅'], ['leave', 'Leave', '🌴'], ['me', 'Me', '👤'],
  ];
  put(root, 
    h('header', { class: 'topbar' },
      h('img', { src: '/icons/icon.svg', alt: '', class: 'logo' }),
      h('span', { class: 'title', 'data-company': '' }, settings.company_name),
      me.role === 'admin' ? h('a', { class: 'pill', href: '/admin.html' }, 'Admin') : null),
    h('main', { id: 'view', class: 'view' }),
    h('nav', { class: 'tabbar' }, tabs.map(([k, label, icon]) =>
      h('button', { class: tab === k ? 'active' : '', onclick: () => { tab = k; shell(); } },
        h('span', { class: 'ti' }, icon), h('span', {}, label)))));
  const view = $('#view');
  clearInterval(clockTimer);
  ({ home: homeView, history: historyView, leave: leaveView, me: meView })[tab](view);
}

// ---------------------------------------------------------------- shift for a date (mirrors the server rule)
async function myShift(dateStr) {
  const { data: r } = await sb.from('roster').select('shift_id').eq('staff_id', me.id).eq('work_date', dateStr).maybeSingle();
  let id;
  if (r) id = r.shift_id;
  else if ((settings.work_days || [1, 2, 3, 4, 5]).includes(isoDow(dateStr))) id = me.default_shift_id;
  return id ? shifts.find((s) => s.id === id) : null;
}
const t12 = (t) => { const [hh, mm] = t.split(':').map(Number); return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`; };

// ---------------------------------------------------------------- HOME
async function homeView(view) {
  const clock = h('div', { class: 'big-clock' });
  const tick = () => { clock.textContent = fmtTime(new Date()); };
  tick(); clockTimer = setInterval(tick, 1000 * 15);

  const [{ data: open }, shift, { data: todays }] = await Promise.all([
    sb.from('attendance').select('*').eq('staff_id', me.id).is('clock_out_at', null)
      .gt('clock_in_at', new Date(Date.now() - 20 * 3600e3).toISOString()).order('clock_in_at', { ascending: false }).limit(1).maybeSingle(),
    myShift(todayStr()),
    sb.from('attendance').select('*').eq('staff_id', me.id).eq('work_date', todayStr()).order('clock_in_at'),
  ]);

  const place = h('input', { type: 'text', placeholder: 'Customer or place name (optional)', maxlength: 120 });
  const locLine = h('p', { class: 'loc-line muted' }, '📍 Checking your location…');
  const btn = h('button', { class: `clock-btn ${open ? 'out' : 'in'}` },
    h('span', { class: 'cb-label' }, open ? 'Clock out' : 'Clock in'),
    h('span', { class: 'cb-sub' }, open ? `since ${fmtTime(open.clock_in_at)}` : 'tap to start'));
  btn.onclick = () => (open ? doClockOut(btn, place) : doClockIn(btn, place));

  put(view, 
    h('section', { class: 'hello' },
      h('p', { class: 'muted' }, fmtDate(todayStr())),
      clock,
      h('p', {}, `Hi ${me.full_name.split(' ')[0] || ''} · `, shift
        ? h('b', {}, `${shift.name} shift ${t12(shift.start_time)} – ${t12(shift.end_time)}`)
        : h('b', {}, 'No shift today (rest day)'))),
    h('section', { class: 'center' }, btn),
    me.field_staff ? h('section', { class: 'card' }, h('label', {}, 'Where are you? (sales / field visits)', place)) : null,
    locLine,
    (todays || []).length ? h('section', { class: 'card' },
      h('h3', {}, 'Today'),
      (todays || []).map((a) => h('div', { class: 'row-line' },
        h('span', {}, `In ${fmtTime(a.clock_in_at)}`, a.late_minutes ? h('span', { class: 'tag warn' }, `late ${mins(a.late_minutes)}`) : null),
        h('span', {}, a.clock_out_at ? `Out ${fmtTime(a.clock_out_at)}` : h('span', { class: 'tag ok' }, 'working')),
        h('span', { class: 'muted small' }, a.in_type === 'field' ? (a.in_place || 'Field') : (sites.find((s) => s.id === a.in_site_id)?.name || ''))))) : null,
  );

  // Show where the person is relative to the office, without blocking the page.
  getPosition().then((pos) => {
    if (!sites.length) { locLine.textContent = '📍 No office location set up yet. Ask your admin.'; return; }
    const near = sites.map((s) => ({ s, d: distanceM(pos, s) })).sort((a, b) => a.d - b.d)[0];
    const inside = near.d <= near.s.radius_m + Math.min(pos.accuracy || 0, settings.gps_tolerance_m ?? 50);
    locLine.textContent = inside
      ? `📍 You are at ${near.s.name}.`
      : me.field_staff
        ? `📍 ${fmtKm(near.d)} from ${near.s.name}. A field check-in will be recorded.`
        : `📍 You are ${fmtKm(near.d)} from ${near.s.name}. You need to be at the office to clock in.`;
    locLine.className = `loc-line ${inside || me.field_staff ? 'ok-text' : 'warn-text'}`;
  }).catch((e) => { locLine.textContent = '📍 ' + e.message; locLine.className = 'loc-line warn-text'; });
}
const fmtKm = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);

function busy(btn, on, text) {
  btn.disabled = on;
  if (on) { btn.dataset.old = btn.innerHTML; put(btn, h('span', { class: 'cb-label' }, text)); }
  else if (btn.dataset.old) btn.innerHTML = btn.dataset.old;
}

async function doClockIn(btn, placeInput) {
  busy(btn, true, 'Getting location…');
  try {
    const pos = await getPosition();
    if (!me.field_staff && sites.length) {
      const near = sites.map((s) => ({ s, d: distanceM(pos, s) })).sort((a, b) => a.d - b.d)[0];
      if (near.d > near.s.radius_m + Math.min(pos.accuracy || 0, settings.gps_tolerance_m ?? 50)) {
        throw new Error(`You are ${fmtKm(near.d)} from ${near.s.name}. Please clock in at the office.`);
      }
    }
    let selfiePath = null;
    if (settings.require_selfie !== false) {
      busy(btn, true, 'Selfie…');
      const blob = await takeSelfie();
      if (!blob) { busy(btn, false); return; }
      busy(btn, true, 'Uploading…');
      selfiePath = `${me.id}/${todayStr()}/${Date.now()}.jpg`;
      const { error: upErr } = await sb.storage.from('selfies').upload(selfiePath, blob, { contentType: 'image/jpeg' });
      if (upErr) throw upErr;
    }
    busy(btn, true, 'Clocking in…');
    let address = null;
    const atOffice = sites.some((s) => distanceM(pos, s) <= s.radius_m);
    if (!atOffice) address = await reverseGeocode(pos.lat, pos.lng);
    const { data, error } = await sb.rpc('clock_in', {
      p_lat: pos.lat, p_lng: pos.lng, p_accuracy: pos.accuracy, p_selfie_path: selfiePath,
      p_place: placeInput.value || null, p_address: address,
    });
    if (error) throw error;
    toast(data.late_minutes ? `Clocked in at ${fmtTime(data.clock_in_at)} (late ${mins(data.late_minutes)})` : `Clocked in at ${fmtTime(data.clock_in_at)}. Have a good day!`, data.late_minutes ? 'warn' : 'ok');
    shell();
  } catch (e) {
    toast(errMsg(e), 'err');
    busy(btn, false);
  }
}

async function doClockOut(btn, placeInput) {
  busy(btn, true, 'Getting location…');
  try {
    const pos = await getPosition();
    const atOffice = sites.some((s) => distanceM(pos, s) <= s.radius_m);
    busy(btn, true, 'Clocking out…');
    const address = atOffice ? null : await reverseGeocode(pos.lat, pos.lng);
    const { data, error } = await sb.rpc('clock_out', {
      p_lat: pos.lat, p_lng: pos.lng, p_accuracy: pos.accuracy, p_place: placeInput.value || null, p_address: address,
    });
    if (error) throw error;
    toast(`Clocked out at ${fmtTime(data.clock_out_at)}. Worked ${mins(data.worked_minutes)}${data.ot_minutes ? `, overtime ${mins(data.ot_minutes)}` : ''}.`);
    shell();
  } catch (e) {
    toast(errMsg(e), 'err');
    busy(btn, false);
  }
}

// Front camera with live preview. Resolves to a small JPEG blob, or null if cancelled.
function takeSelfie() {
  return new Promise((resolve) => {
    let stream = null;
    const video = h('video', { autoplay: true, playsinline: true, muted: true, class: 'selfie-video' });
    const preview = h('img', { class: 'selfie-video', alt: 'Your selfie', style: { display: 'none' } });
    let blob = null;
    const finish = (val) => { stream?.getTracks().forEach((t) => t.stop()); m.close(); resolve(val); };
    const fileInput = h('input', { type: 'file', accept: 'image/*', capture: 'user', style: { display: 'none' } });
    const snap = h('button', { class: 'btn primary', onclick: async () => {
      if (blob) return finish(blob);
      if (!stream) return fileInput.click();
      blob = await compress(video);
      preview.src = URL.createObjectURL(blob); preview.style.display = ''; video.style.display = 'none';
      snap.textContent = 'Use this photo'; retake.style.display = '';
    } }, 'Take selfie');
    const retake = h('button', { class: 'btn', style: { display: 'none' }, onclick: () => {
      blob = null; preview.style.display = 'none'; video.style.display = ''; snap.textContent = 'Take selfie'; retake.style.display = 'none';
    } }, 'Retake');
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0]; if (!f) return;
      const img = new Image(); img.src = URL.createObjectURL(f); await img.decode();
      blob = await compress(img);
      preview.src = URL.createObjectURL(blob); preview.style.display = ''; snap.textContent = 'Use this photo'; retake.style.display = 'none';
    };
    const m = modal('Selfie for clock-in', h('div', { class: 'selfie-box' }, video, preview, fileInput,
      h('p', { class: 'small muted center' }, 'Your photo is only seen by admins and is deleted automatically after ' + (settings.selfie_retention_days || 90) + ' days.')),
    [h('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), retake, snap]);
    m.el.querySelector('.modal-head .icon-btn').onclick = () => finish(null);
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false })
      .then((s) => { stream = s; video.srcObject = s; })
      .catch(() => { video.style.display = 'none'; snap.textContent = 'Open camera'; });
  });
}
function compress(src) {
  const w = src.videoWidth || src.naturalWidth, hgt = src.videoHeight || src.naturalHeight;
  const scale = Math.min(1, 480 / Math.max(w, hgt));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(hgt * scale);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
}

// ---------------------------------------------------------------- HISTORY
async function historyView(view) {
  const monthInput = h('input', { type: 'month', value: todayStr().slice(0, 7) });
  const list = h('div');
  const load = async () => {
    const { from, to } = monthRange(monthInput.value);
    const [{ data: rows }, { data: leaves }] = await Promise.all([
      sb.from('attendance').select('*').eq('staff_id', me.id).gte('work_date', from).lte('work_date', to).order('clock_in_at', { ascending: false }),
      sb.from('leave_requests').select('*, leave_types(name)').eq('staff_id', me.id).eq('status', 'approved').lte('start_date', to).gte('end_date', from),
    ]);
    const tot = (rows || []).reduce((a, r) => ({ late: a.late + r.late_minutes, lateN: a.lateN + (r.late_minutes > 0), ot: a.ot + r.ot_minutes, w: a.w + r.worked_minutes }), { late: 0, lateN: 0, ot: 0, w: 0 });
    put(list, 
      h('div', { class: 'stats' },
        stat('Days worked', new Set((rows || []).map((r) => r.work_date)).size),
        stat('Late', `${tot.lateN}× · ${mins(tot.late)}`),
        stat('Overtime', mins(tot.ot)),
        stat('Hours', mins(tot.w))),
      (leaves || []).length ? h('div', { class: 'card' }, h('h3', {}, 'Leave'), leaves.map((l) => h('div', { class: 'row-line' }, h('span', {}, l.leave_types?.name), h('span', { class: 'muted small' }, `${fmtDate(l.start_date)} – ${fmtDate(l.end_date)}`)))) : null,
      (rows || []).length ? (rows || []).map((r) => h('div', { class: 'card day' },
        h('div', { class: 'row-line' }, h('b', {}, fmtDate(r.work_date)), h('span', { class: 'muted small' }, r.shift_name || 'No shift')),
        h('div', { class: 'row-line' },
          h('span', {}, `${fmtTime(r.clock_in_at)} → ${r.clock_out_at ? fmtTime(r.clock_out_at) : '…'}`),
          h('span', {},
            r.late_minutes ? h('span', { class: 'tag warn' }, `late ${mins(r.late_minutes)}`) : null,
            r.ot_minutes ? h('span', { class: 'tag info' }, `OT ${mins(r.ot_minutes)}`) : null,
            !r.clock_out_at && r.work_date < todayStr() ? h('span', { class: 'tag bad' }, 'no clock-out') : null,
            r.edited ? h('span', { class: 'tag' }, 'edited') : null)),
        r.in_type === 'field' ? h('div', { class: 'muted small' }, `📍 ${r.in_place || ''} ${r.in_address || ''}`) : null))
        : h('p', { class: 'muted center' }, 'No records this month.'));
  };
  monthInput.onchange = load;
  put(view, h('section', { class: 'card' }, h('label', {}, 'Month', monthInput)), list);
  load();
}
const stat = (label, val) => h('div', { class: 'stat' }, h('div', { class: 'sv' }, String(val)), h('div', { class: 'sl' }, label));

// ---------------------------------------------------------------- LEAVE
async function leaveView(view) {
  const year = Number(todayStr().slice(0, 4));
  const [{ data: bal, error }, { data: types }, { data: reqs }] = await Promise.all([
    sb.rpc('leave_balances', { p_staff: me.id, p_year: year }),
    sb.from('leave_types').select('*').eq('active', true).order('sort'),
    sb.from('leave_requests').select('*, leave_types(name)').eq('staff_id', me.id).order('start_date', { ascending: false }).limit(30),
  ]);
  if (error) toast(errMsg(error), 'err');
  const allowed = (types || []).filter((t) => !t.gender || !me.gender || t.gender === me.gender);

  const typeSel = h('select', { required: true }, allowed.map((t) => h('option', { value: t.id }, t.name)));
  const s = h('input', { type: 'date', required: true, value: todayStr() });
  const e = h('input', { type: 'date', required: true, value: todayStr() });
  const half = h('input', { type: 'checkbox' });
  const days = h('input', { type: 'number', step: '0.5', min: '0.5', required: true, value: '1' });
  const reason = h('textarea', { rows: 2, maxlength: 300, placeholder: 'Reason (optional)' });
  const recalc = () => {
    if (e.value < s.value) e.value = s.value;
    let n = 0; for (let d = s.value; d <= e.value; d = addDays(d, 1)) if ((settings.work_days || [1, 2, 3, 4, 5]).includes(isoDow(d))) n++;
    days.value = half.checked ? 0.5 : Math.max(n, 0.5);
  };
  s.onchange = recalc; e.onchange = recalc; half.onchange = () => { if (half.checked) e.value = s.value; recalc(); };
  recalc();
  const submit = h('button', { class: 'btn primary block', type: 'submit' }, 'Apply');
  const form = h('form', { class: 'stack', onsubmit: async (ev) => {
    ev.preventDefault(); submit.disabled = true;
    const { error: err } = await sb.from('leave_requests').insert({
      staff_id: me.id, leave_type_id: typeSel.value, start_date: s.value, end_date: e.value, days: Number(days.value), reason: reason.value || null,
    });
    submit.disabled = false;
    if (err) return toast(errMsg(err), 'err');
    toast('Leave applied. Your admin will review it.'); shell();
  } },
  h('label', {}, 'Type', typeSel),
  h('div', { class: 'grid2' }, h('label', {}, 'From', s), h('label', {}, 'To', e)),
  h('label', { class: 'check' }, half, 'Half day'),
  h('label', {}, 'Days', days),
  h('label', {}, 'Reason', reason),
  submit);

  put(view, 
    h('section', {}, h('h3', {}, `My leave ${year}`),
      h('div', { class: 'stats' }, (bal || []).filter((b) => !b.unlimited).map((b) =>
        h('div', { class: 'stat' }, h('div', { class: 'sv' }, fmtNum(b.remaining)), h('div', { class: 'sl' }, `${b.name} left of ${fmtNum(b.entitled)}`),
          Number(b.pending) ? h('div', { class: 'small muted' }, `${fmtNum(b.pending)} pending`) : null)))),
    h('section', { class: 'card' }, h('h3', {}, 'Apply for leave'), form),
    h('section', { class: 'card' }, h('h3', {}, 'My requests'),
      (reqs || []).length ? reqs.map((r) => h('div', { class: 'row-line' },
        h('span', {}, h('b', {}, r.leave_types?.name), h('br'), h('span', { class: 'small muted' }, `${fmtDate(r.start_date)}${r.end_date !== r.start_date ? ' – ' + fmtDate(r.end_date) : ''} · ${fmtNum(r.days)} day(s)`),
          r.admin_note ? h('div', { class: 'small muted' }, `Note: ${r.admin_note}`) : null),
        h('span', {}, h('span', { class: `tag ${({ approved: 'ok', rejected: 'bad', pending: 'warn' })[r.status] || ''}` }, r.status),
          r.status === 'pending' ? h('button', { class: 'link', onclick: async () => {
            const { error: err } = await sb.from('leave_requests').update({ status: 'cancelled' }).eq('id', r.id);
            if (err) toast(errMsg(err), 'err'); else shell();
          } }, 'Cancel') : null)))
        : h('p', { class: 'muted' }, 'No leave requests yet.')));
}
const fmtNum = (n) => (n == null ? '—' : String(Number(n)));

// ---------------------------------------------------------------- ME
function meView(view) {
  put(view, 
    h('section', { class: 'card' },
      h('h3', {}, me.full_name),
      h('p', {}, me.email || (me.phone ? `+${me.phone}` : '')),
      me.employee_no ? h('p', { class: 'muted' }, `Staff no. ${me.employee_no}`) : null,
      h('p', { class: 'muted' }, me.field_staff ? 'Field staff: you can clock in at customer locations.' : 'Office staff: clock in at the office.')),
    h('section', { class: 'card' },
      h('h3', {}, 'Put this app on your home screen'),
      h('p', { class: 'small' }, h('b', {}, 'Android (Chrome): '), 'tap ⋮ then "Add to Home screen" or "Install app".'),
      h('p', { class: 'small' }, h('b', {}, 'iPhone (Safari): '), 'tap the Share button then "Add to Home Screen".')),
    h('section', { class: 'card' },
      h('h3', {}, 'Your privacy'),
      h('p', { class: 'small' }, 'This app records your location only at the moment you clock in or out. It never tracks you during the day. Your selfie is used only to confirm it is you, is visible only to admins, and is deleted automatically after ' + (settings.selfie_retention_days || 90) + ' days.')),
    h('button', { class: 'btn block', onclick: signOut }, 'Sign out'));
}

