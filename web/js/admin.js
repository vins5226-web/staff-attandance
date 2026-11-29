import {
  sb, configured, h, put, add, $, toast, errMsg, modal, loadSettings, settings, applyBrand, fmtTime, fmtDate, fmtDateTime,
  todayStr, addDays, isoDow, mins, getPosition, registerSW, notConfiguredScreen, selfieUrl, mapLink,
  localToIso, isoToLocalParts, monthRange,
} from './common.js';
import { authScreen, signOut } from './auth.js';

const root = $('#app');
let me = null;
let staff = [];   // all profiles
let shifts = [];
let sites = [];
let page = location.hash.slice(1) || 'today';

const PAGES = [
  ['today', 'Today'], ['attendance', 'Attendance'], ['reports', 'Reports'], ['leave', 'Leave'],
  ['roster', 'Roster'], ['staff', 'Staff'], ['settings', 'Settings'],
];

registerSW();
start();
window.addEventListener('hashchange', () => { page = location.hash.slice(1) || 'today'; render(); });

async function start() {
  if (!configured) return notConfiguredScreen(root);
  await loadSettings();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return authScreen(root, start, { adminHint: true });
  await loadSettings();
  const { data } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  me = data;
  if (!me || me.role !== 'admin' || !me.active) {
    put(root, h('div', { class: 'auth-card' }, h('h2', {}, 'Admins only'),
      h('p', {}, 'This page is for admins. Staff use the clock-in app.'),
      h('a', { class: 'btn primary block', href: '/' }, 'Open the staff app'),
      h('p', { class: 'center' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); signOut(); } }, 'Sign out'))));
    return;
  }
  await reloadRefs();
  render();
  housekeeping();
}

async function reloadRefs() {
  const [a, b, c] = await Promise.all([
    sb.from('profiles').select('*').order('full_name'),
    sb.from('shifts').select('*').order('start_time'),
    sb.from('sites').select('*').order('name'),
  ]);
  staff = a.data || []; shifts = b.data || []; sites = c.data || [];
}
const staffName = (id) => staff.find((s) => s.id === id)?.full_name || '—';
const activeStaff = () => staff.filter((s) => s.active);

// ---------------------------------------------------------------- layout
function render() {
  const pending = staff.filter((s) => !s.active).length;
  put(root, 
    h('div', { class: 'admin' },
      h('aside', { class: 'side' },
        h('div', { class: 'side-brand' }, h('img', { src: '/icons/icon.svg', alt: '' }), h('span', { 'data-company': '' }, settings.company_name)),
        h('nav', {}, PAGES.map(([k, label]) => h('a', { href: `#${k}`, class: page === k ? 'active' : '' }, label,
          k === 'staff' && pending ? h('span', { class: 'badge' }, pending) : null))),
        h('div', { class: 'side-foot' },
          h('a', { href: '/' }, 'Staff app'), ' · ',
          h('a', { href: '#', onclick: (e) => { e.preventDefault(); signOut(); } }, 'Sign out'))),
      h('main', { class: 'admin-main', id: 'page' })));
  const el = $('#page');
  backupBanner(el);
  const fn = { today: todayPage, attendance: attendancePage, reports: reportsPage, leave: leavePage, roster: rosterPage, staff: staffPage, settings: settingsPage }[page] || todayPage;
  fn(el);
}

function backupBanner(el) {
  const last = settings.last_backup_at ? new Date(settings.last_backup_at) : null;
  if (!last || Date.now() - last > 7 * 86400e3) {
    add(el, h('div', { class: 'banner' },
      h('span', {}, last ? `Last backup was ${fmtDate(last)}. ` : 'No backup yet. ', 'The free database plan has no automatic backups, so please download one each week.'),
      h('button', { class: 'btn small', onclick: backupAll }, 'Download backup')));
  }
}

// ---------------------------------------------------------------- TODAY
async function todayPage(el) {
  const dateIn = h('input', { type: 'date', value: todayStr() });
  const body = h('div');
  add(el, h('div', { class: 'page-head' }, h('h2', {}, 'Who is in'), dateIn), body);
  const load = async () => {
    const { data, error } = await sb.rpc('daily_status', { p_date: dateIn.value });
    if (error) return toast(errMsg(error), 'err');
    const count = (k) => data.filter((r) => k.includes(r.status)).length;
    const labels = { in: 'In', late: 'Late (in)', 'late-out': 'Late (left)', out: 'Left', leave: 'On leave', off: 'Rest day', 'not-yet': 'Not started', absent: 'Absent' };
    const cls = { in: 'ok', late: 'warn', 'late-out': 'warn', out: '', leave: 'info', off: '', 'not-yet': '', absent: 'bad' };
    const mapEl = h('div', { class: 'map' });
    put(body, 
      h('div', { class: 'stats' },
        statBox('Present', count(['in', 'late', 'late-out', 'out'])),
        statBox('Late', count(['late', 'late-out'])),
        statBox('Absent', count(['absent'])),
        statBox('On leave', count(['leave'])),
        statBox('Field check-ins', data.filter((r) => r.in_type === 'field').length)),
      mapEl,
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Name', 'Shift', 'Status', 'In', 'Out', 'Where', 'Selfie'].map((t) => h('th', {}, t)))),
        h('tbody', {}, data.map((r) => h('tr', {},
          h('td', {}, r.full_name, r.field_staff ? h('span', { class: 'tag' }, 'field') : null),
          h('td', {}, r.shift_name || '—'),
          h('td', {}, h('span', { class: `tag ${cls[r.status]}` }, r.status === 'leave' ? r.leave_name : labels[r.status]),
            r.late_minutes ? h('span', { class: 'small muted' }, ` ${mins(r.late_minutes)}`) : null),
          h('td', {}, fmtTime(r.clock_in_at)),
          h('td', {}, fmtTime(r.clock_out_at)),
          h('td', {}, r.in_lat ? h('a', { href: mapLink(r.in_lat, r.in_lng), target: '_blank', rel: 'noopener' },
            r.in_type === 'field' ? (r.in_place || 'Field') : 'Office') : '—',
            r.in_address ? h('div', { class: 'small muted' }, r.in_address) : null),
          h('td', {}, r.selfie_path ? selfieThumb(r.selfie_path) : '—')))))));
    drawMap(mapEl, data.filter((r) => r.in_lat).map((r) => ({
      lat: r.in_lat, lng: r.in_lng, label: `${r.full_name} · ${fmtTime(r.clock_in_at)}${r.in_place ? ' · ' + r.in_place : ''}`, field: r.in_type === 'field',
    })));
  };
  dateIn.onchange = load;
  load();
}
const statBox = (label, val) => h('div', { class: 'stat' }, h('div', { class: 'sv' }, String(val)), h('div', { class: 'sl' }, label));

function selfieThumb(path) {
  const img = h('img', { class: 'thumb', alt: 'selfie', loading: 'lazy' });
  selfieUrl(path).then((u) => { if (u) img.src = u; });
  img.onclick = () => modal('Selfie', h('img', { src: img.src, style: { width: '100%', borderRadius: '12px' } }));
  return img;
}

function drawMap(el, points, { onClick, circle } = {}) {
  if (!window.L) { el.textContent = 'Map could not load.'; return null; }
  const center = points[0] || (sites[0] ? { lat: sites[0].lat, lng: sites[0].lng } : { lat: 3.139, lng: 101.6869 });
  const map = L.map(el).setView([center.lat, center.lng], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  sites.forEach((s) => L.circle([s.lat, s.lng], { radius: s.radius_m, color: settings.brand_color, weight: 1 }).addTo(map).bindTooltip(s.name));
  const bounds = [];
  points.forEach((p) => {
    L.circleMarker([p.lat, p.lng], { radius: 7, color: p.field ? '#b45309' : settings.brand_color, fillOpacity: 0.85 }).addTo(map).bindPopup(p.label);
    bounds.push([p.lat, p.lng]);
  });
  sites.forEach((s) => bounds.push([s.lat, s.lng]));
  if (bounds.length > 1 && !circle) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  if (onClick) map.on('click', (e) => onClick(e.latlng, map));
  setTimeout(() => map.invalidateSize(), 100);
  return map;
}

// ---------------------------------------------------------------- ATTENDANCE
async function attendancePage(el) {
  const from = h('input', { type: 'date', value: addDays(todayStr(), -6) });
  const to = h('input', { type: 'date', value: todayStr() });
  const who = h('select', {}, h('option', { value: '' }, 'All staff'), staff.map((s) => h('option', { value: s.id }, s.full_name)));
  const body = h('div');
  add(el, 
    h('div', { class: 'page-head' }, h('h2', {}, 'Attendance records'),
      h('button', { class: 'btn primary', onclick: () => editAttendance(null, load) }, '+ Add missed clock-in')),
    h('div', { class: 'filters' }, h('label', {}, 'From', from), h('label', {}, 'To', to), h('label', {}, 'Staff', who)),
    body);
  const load = async () => {
    let q = sb.from('attendance').select('*').gte('work_date', from.value).lte('work_date', to.value).order('clock_in_at', { ascending: false }).limit(1000);
    if (who.value) q = q.eq('staff_id', who.value);
    const { data, error } = await q;
    if (error) return toast(errMsg(error), 'err');
    put(body, data.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Date', 'Name', 'Shift', 'In', 'Out', 'Late', 'OT', 'Worked', 'Where', 'Selfie', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.map((r) => h('tr', {},
        h('td', {}, fmtDate(r.work_date)),
        h('td', {}, staffName(r.staff_id)),
        h('td', {}, r.shift_name || '—'),
        h('td', {}, fmtTime(r.clock_in_at), r.in_type === 'manual' ? h('span', { class: 'tag' }, 'manual') : null),
        h('td', {}, r.clock_out_at ? fmtTime(r.clock_out_at) : h('span', { class: 'tag bad' }, 'missing')),
        h('td', {}, r.late_minutes ? h('span', { class: 'tag warn' }, mins(r.late_minutes)) : '—'),
        h('td', {}, r.ot_minutes ? mins(r.ot_minutes) : '—'),
        h('td', {}, mins(r.worked_minutes)),
        h('td', {}, r.in_lat ? h('a', { href: mapLink(r.in_lat, r.in_lng), target: '_blank', rel: 'noopener' }, r.in_type === 'field' ? (r.in_place || 'Field') : (sites.find((s) => s.id === r.in_site_id)?.name || 'Office')) : '—',
          r.in_type === 'field' && r.in_address ? h('div', { class: 'small muted' }, r.in_address) : null),
        h('td', {}, r.selfie_path ? selfieThumb(r.selfie_path) : (r.selfie_deleted ? h('span', { class: 'small muted' }, 'deleted') : '—')),
        h('td', {}, h('button', { class: 'link', onclick: () => editAttendance(r, load) }, 'Edit'),
          r.edited ? h('span', { class: 'tag', title: r.note || '' }, 'edited') : null)))))) : h('p', { class: 'muted' }, 'No records.'));
  };
  [from, to, who].forEach((i) => { i.onchange = load; });
  load();
}

function editAttendance(r, done) {
  const who = h('select', { required: true, disabled: !!r }, activeStaff().map((s) => h('option', { value: s.id, selected: r?.staff_id === s.id }, s.full_name)));
  const inP = r ? isoToLocalParts(r.clock_in_at) : { date: todayStr(), time: '09:00' };
  const outP = r?.clock_out_at ? isoToLocalParts(r.clock_out_at) : { date: inP.date, time: '' };
  const wd = h('input', { type: 'date', required: true, value: r?.work_date || todayStr() });
  const inD = h('input', { type: 'date', required: true, value: inP.date });
  const inT = h('input', { type: 'time', required: true, value: inP.time });
  const outD = h('input', { type: 'date', value: outP.date });
  const outT = h('input', { type: 'time', value: outP.time });
  const reason = h('input', { type: 'text', required: true, placeholder: 'e.g. Forgot to clock out, confirmed with supervisor' });
  wd.onchange = () => { inD.value = wd.value; outD.value = wd.value; };
  const save = async () => {
    if (!reason.value.trim()) return toast('Please give a reason.', 'err');
    const { error } = await sb.rpc('admin_save_attendance', {
      p_id: r?.id || null, p_staff: r?.staff_id || who.value, p_work_date: wd.value,
      p_clock_in: localToIso(inD.value, inT.value), p_clock_out: outT.value ? localToIso(outD.value, outT.value) : null, p_reason: reason.value,
    });
    if (error) return toast(errMsg(error), 'err');
    toast('Saved. The change is logged.'); m.close(); done();
  };
  const del = async () => {
    if (!reason.value.trim()) return toast('Type a reason first, then delete.', 'err');
    if (!confirm('Delete this record? This is logged.')) return;
    const { error } = await sb.rpc('admin_delete_attendance', { p_id: r.id, p_reason: reason.value });
    if (error) return toast(errMsg(error), 'err');
    toast('Deleted.'); m.close(); done();
  };
  const m = modal(r ? `Edit ${staffName(r.staff_id)} · ${fmtDate(r.work_date)}` : 'Add attendance', h('div', { class: 'stack' },
    h('label', {}, 'Staff', who),
    h('label', {}, 'Work date', wd),
    h('div', { class: 'grid2' }, h('label', {}, 'Clock in date', inD), h('label', {}, 'Clock in time', inT)),
    h('div', { class: 'grid2' }, h('label', {}, 'Clock out date', outD), h('label', {}, 'Clock out time (blank = not yet)', outT)),
    h('label', {}, 'Reason (required, saved in the log)', reason),
    r ? h('p', { class: 'small muted' }, `Original: in ${fmtDateTime(r.clock_in_at)} (${r.in_type}), out ${fmtDateTime(r.clock_out_at)}`) : null),
  [r ? h('button', { class: 'btn danger', onclick: del }, 'Delete') : null, h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')]);
}

// ---------------------------------------------------------------- REPORTS
async function reportsPage(el) {
  const month = h('input', { type: 'month', value: todayStr().slice(0, 7) });
  const body = h('div');
  let rows = [];
  add(el, 
    h('div', { class: 'page-head' }, h('h2', {}, 'Monthly report'),
      h('div', { class: 'row' }, month, h('button', { class: 'btn primary', onclick: () => exportMonth(month.value, rows) }, 'Export to Excel'))),
    h('p', { class: 'muted small' }, 'Late, overtime and absence are counted against each person\'s own shift. Use this for payroll.'),
    body);
  const load = async () => {
    const { from, to } = monthRange(month.value);
    const { data, error } = await sb.rpc('monthly_report', { p_from: from, p_to: to });
    if (error) return toast(errMsg(error), 'err');
    rows = data;
    put(body, h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Name', 'Staff no.', 'Scheduled', 'Worked', 'Absent', 'Leave', 'Unpaid leave', 'Late (times)', 'Late (mins)', 'Early out', 'OT hours', 'Hours worked', 'Field', 'No clock-out'].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.map((r) => h('tr', {},
        h('td', {}, r.full_name), h('td', {}, r.employee_no || ''), h('td', {}, r.scheduled_days), h('td', {}, r.days_worked),
        h('td', {}, r.absent_days ? h('span', { class: 'tag bad' }, r.absent_days) : 0), h('td', {}, Number(r.leave_days)), h('td', {}, Number(r.unpaid_leave_days)),
        h('td', {}, r.late_count), h('td', {}, r.late_minutes), h('td', {}, r.early_out_minutes), h('td', {}, (r.ot_minutes / 60).toFixed(2)),
        h('td', {}, (r.worked_minutes / 60).toFixed(1)), h('td', {}, r.field_checkins), h('td', {}, r.missing_clock_out)))))));
  };
  month.onchange = load;
  load();
}

async function xlsx() {
  return import('https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs');
}

async function exportMonth(ym, summary) {
  try {
    const XLSX = await xlsx();
    const { from, to } = monthRange(ym);
    const { data: recs } = await sb.from('attendance').select('*').gte('work_date', from).lte('work_date', to).order('work_date').limit(10000);
    const { data: leaves } = await sb.from('leave_requests').select('*, leave_types(name, paid)').eq('status', 'approved').lte('start_date', to).gte('end_date', from);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.map((r) => ({
      Name: r.full_name, 'Staff no.': r.employee_no || '', 'Scheduled days': r.scheduled_days, 'Days worked': r.days_worked,
      'Absent days': r.absent_days, 'Leave days': Number(r.leave_days), 'Unpaid leave days': Number(r.unpaid_leave_days),
      'Late (times)': r.late_count, 'Late (minutes)': r.late_minutes, 'Early out (minutes)': r.early_out_minutes,
      'OT (hours)': +(r.ot_minutes / 60).toFixed(2), 'Hours worked': +(r.worked_minutes / 60).toFixed(2),
      'Field check-ins': r.field_checkins, 'Missing clock-out': r.missing_clock_out,
    }))), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((recs || []).map((r) => ({
      Date: r.work_date, Name: staffName(r.staff_id), Shift: r.shift_name || '', 'Clock in': fmtTime(r.clock_in_at),
      'Clock out': r.clock_out_at ? fmtTime(r.clock_out_at) : '', 'Late (min)': r.late_minutes, 'Early out (min)': r.early_out_minutes,
      'OT (min)': r.ot_minutes, 'Worked (min)': r.worked_minutes, Type: r.in_type, Place: r.in_place || '', Address: r.in_address || '',
      Latitude: r.in_lat, Longitude: r.in_lng, Edited: r.edited ? 'yes' : '', Note: r.note || '',
    }))), 'Daily records');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((leaves || []).map((l) => ({
      Name: staffName(l.staff_id), Type: l.leave_types?.name, Paid: l.leave_types?.paid ? 'yes' : 'no', From: l.start_date, To: l.end_date, Days: Number(l.days), Reason: l.reason || '',
    }))), 'Leave');
    XLSX.writeFile(wb, `attendance-${ym}.xlsx`);
  } catch (e) { toast(errMsg(e), 'err'); }
}

async function backupAll() {
  try {
    toast('Preparing backup…');
    const XLSX = await xlsx();
    const tables = ['profiles', 'sites', 'shifts', 'roster', 'attendance', 'attendance_edits', 'leave_types', 'leave_overrides', 'leave_requests', 'settings'];
    const wb = XLSX.utils.book_new();
    for (const t of tables) {
      const all = [];
      for (let off = 0; ; off += 1000) {
        const { data, error } = await sb.from(t).select('*').range(off, off + 999);
        if (error) throw error;
        all.push(...data);
        if (data.length < 1000) break;
      }
      const flat = all.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' ? JSON.stringify(v) : v])));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(flat.length ? flat : [{}]), t.slice(0, 31));
    }
    XLSX.writeFile(wb, `backup-${todayStr()}.xlsx`);
    await sb.from('settings').update({ last_backup_at: new Date().toISOString() }).eq('id', 1);
    await loadSettings();
    toast('Backup downloaded. Keep it somewhere safe, e.g. Google Drive.');
    render();
  } catch (e) { toast(errMsg(e), 'err'); }
}

// ---------------------------------------------------------------- LEAVE
async function leavePage(el) {
  const show = h('select', {}, ['pending', 'approved', 'rejected', 'cancelled', 'all'].map((s) => h('option', { value: s }, s[0].toUpperCase() + s.slice(1))));
  const body = h('div');
  add(el, h('div', { class: 'page-head' }, h('h2', {}, 'Leave requests'), show), body);
  const load = async () => {
    let q = sb.from('leave_requests').select('*, leave_types(name, code)').order('start_date', { ascending: false }).limit(300);
    if (show.value !== 'all') q = q.eq('status', show.value);
    const { data, error } = await q;
    if (error) return toast(errMsg(error), 'err');
    put(body, data.length ? h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Name', 'Type', 'Dates', 'Days', 'Reason', 'Status', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, data.map((r) => h('tr', {},
        h('td', {}, staffName(r.staff_id)), h('td', {}, r.leave_types?.name),
        h('td', {}, `${fmtDate(r.start_date)}${r.end_date !== r.start_date ? ' – ' + fmtDate(r.end_date) : ''}`),
        h('td', {}, Number(r.days)), h('td', {}, r.reason || ''),
        h('td', {}, h('span', { class: `tag ${({ approved: 'ok', rejected: 'bad', pending: 'warn' })[r.status] || ''}` }, r.status), r.admin_note ? h('div', { class: 'small muted' }, r.admin_note) : null),
        h('td', {}, r.status === 'pending' ? [
          h('button', { class: 'btn small primary', onclick: () => decide(r, 'approved') }, 'Approve'), ' ',
          h('button', { class: 'btn small', onclick: () => decide(r, 'rejected') }, 'Reject'), ' ',
          h('button', { class: 'link', onclick: () => showBalance(r.staff_id) }, 'Balance')]
          : r.status === 'approved' ? h('button', { class: 'link', onclick: () => decide(r, 'cancelled') }, 'Cancel') : null)))))) : h('p', { class: 'muted' }, 'Nothing here.'));
  };
  const decide = async (r, status) => {
    const note = status === 'approved' ? null : prompt(status === 'rejected' ? 'Reason for rejecting (shown to staff):' : 'Reason for cancelling:');
    if (status !== 'approved' && note === null) return;
    const { error } = await sb.from('leave_requests').update({ status, admin_note: note, decided_by: me.id, decided_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return toast(errMsg(error), 'err');
    toast(`Leave ${status}.`); load();
  };
  show.onchange = load;
  load();
}

async function showBalance(staffId) {
  const year = Number(todayStr().slice(0, 4));
  const { data, error } = await sb.rpc('leave_balances', { p_staff: staffId, p_year: year });
  if (error) return toast(errMsg(error), 'err');
  modal(`${staffName(staffId)} · leave ${year}`, balanceTable(data));
}
const n = (v) => (v == null ? '—' : String(Number(v)));
const balanceTable = (data) => h('table', {},
  h('thead', {}, h('tr', {}, ['Type', 'Entitled', 'Taken', 'Pending', 'Left'].map((t) => h('th', {}, t)))),
  h('tbody', {}, data.map((b) => h('tr', {}, h('td', {}, b.name), h('td', {}, b.unlimited ? '—' : n(b.entitled)), h('td', {}, n(b.taken)), h('td', {}, n(b.pending)), h('td', {}, b.unlimited ? '—' : n(b.remaining))))));

// ---------------------------------------------------------------- ROSTER
let rosterWeek = null;
async function rosterPage(el) {
  if (!rosterWeek) { const t = todayStr(); rosterWeek = addDays(t, 1 - isoDow(t)); }
  const days = [...Array(7)].map((_, i) => addDays(rosterWeek, i));
  const { data: entries } = await sb.from('roster').select('*').gte('work_date', days[0]).lte('work_date', days[6]);
  const get = (sid, d) => (entries || []).find((e) => e.staff_id === sid && e.work_date === d);
  const shiftOpt = (sel) => [
    h('option', { value: '', selected: sel === undefined }, '· default ·'),
    h('option', { value: 'off', selected: sel === null }, 'Off'),
    shifts.filter((s) => s.active).map((s) => h('option', { value: s.id, selected: sel === s.id }, s.name)),
  ];
  const setCell = async (sid, d, v) => {
    const { error } = v === ''
      ? await sb.from('roster').delete().eq('staff_id', sid).eq('work_date', d)
      : await sb.from('roster').upsert({ staff_id: sid, work_date: d, shift_id: v === 'off' ? null : v });
    if (error) toast(errMsg(error), 'err');
  };
  const copyLast = async () => {
    const prev = [...Array(7)].map((_, i) => addDays(rosterWeek, i - 7));
    const { data } = await sb.from('roster').select('*').gte('work_date', prev[0]).lte('work_date', prev[6]);
    if (!data?.length) return toast('Last week has no roster entries to copy.', 'err');
    const { error } = await sb.from('roster').upsert(data.map((e) => ({ staff_id: e.staff_id, work_date: addDays(e.work_date, 7), shift_id: e.shift_id })));
    if (error) return toast(errMsg(error), 'err');
    toast('Copied last week.'); render();
  };
  const defName = (p) => shifts.find((s) => s.id === p.default_shift_id)?.name || 'none';
  add(el, 
    h('div', { class: 'page-head' }, h('h2', {}, 'Weekly roster'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => { rosterWeek = addDays(rosterWeek, -7); render(); } }, '‹ Prev'),
        h('b', {}, `${fmtDate(days[0])} – ${fmtDate(days[6])}`),
        h('button', { class: 'btn', onclick: () => { rosterWeek = addDays(rosterWeek, 7); render(); } }, 'Next ›'),
        h('button', { class: 'btn', onclick: copyLast }, 'Copy last week'))),
    h('p', { class: 'muted small' }, '"Default" uses the person\'s usual shift on company work days (set under Staff and Settings). Pick a shift or Off to override a day. Changes save instantly.'),
    shifts.length ? null : h('p', { class: 'banner' }, 'Add your shifts first under Settings.'),
    h('div', { class: 'table-wrap' }, h('table', { class: 'roster' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Staff'), days.map((d) => h('th', {}, fmtDate(d).split(',')[0] + ' ' + d.slice(8))))),
      h('tbody', {}, activeStaff().map((p) => h('tr', {},
        h('td', {}, p.full_name, h('div', { class: 'small muted' }, `usual: ${defName(p)}`)),
        days.map((d) => {
          const e = get(p.id, d);
          const sel = h('select', { class: e ? 'set' : '', onchange: (ev) => { ev.target.className = ev.target.value ? 'set' : ''; setCell(p.id, d, ev.target.value); } },
            shiftOpt(e ? e.shift_id : undefined));
          return h('td', {}, sel);
        })))))));
}

// ---------------------------------------------------------------- STAFF
function staffPage(el) {
  const pending = staff.filter((s) => !s.active);
  add(el, 
    h('div', { class: 'page-head' }, h('h2', {}, 'Staff')),
    h('p', { class: 'muted small' }, 'New staff sign up on the staff app with their phone number or email. Approve them here and set their shift.'),
    pending.length ? h('div', { class: 'card' }, h('h3', {}, `Waiting for approval (${pending.length})`),
      pending.map((p) => h('div', { class: 'row-line' }, h('span', {}, p.full_name, ' ', h('span', { class: 'muted small' }, p.email || (p.phone ? '+' + p.phone : ''))),
        h('button', { class: 'btn small primary', onclick: () => editStaff(p) }, 'Review & approve')))) : null,
    h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Name', 'Staff no.', 'Login', 'Type', 'Usual shift', 'Role', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, staff.filter((s) => s.active).map((p) => h('tr', {},
        h('td', {}, p.full_name), h('td', {}, p.employee_no || ''), h('td', {}, p.email || (p.phone ? '+' + p.phone : '')),
        h('td', {}, p.field_staff ? 'Field / sales' : 'Office'), h('td', {}, shifts.find((s) => s.id === p.default_shift_id)?.name || h('span', { class: 'tag warn' }, 'not set')),
        h('td', {}, p.role), h('td', {}, h('button', { class: 'link', onclick: () => editStaff(p) }, 'Edit'))))))));
}

async function editStaff(p) {
  const year = Number(todayStr().slice(0, 4));
  const f = {
    full_name: h('input', { value: p.full_name }),
    employee_no: h('input', { value: p.employee_no || '' }),
    phone: h('input', { value: p.phone || '' }),
    join_date: h('input', { type: 'date', value: p.join_date || '' }),
    gender: h('select', {}, [['', '—'], ['male', 'Male'], ['female', 'Female']].map(([v, l]) => h('option', { value: v, selected: (p.gender || '') === v }, l))),
    default_shift_id: h('select', {}, h('option', { value: '' }, '— none —'), shifts.map((s) => h('option', { value: s.id, selected: p.default_shift_id === s.id }, s.name))),
    field_staff: h('input', { type: 'checkbox', checked: p.field_staff }),
    role: h('select', { disabled: p.id === me.id }, ['staff', 'admin'].map((r) => h('option', { value: r, selected: p.role === r }, r))),
    active: h('input', { type: 'checkbox', checked: true /* approving a sign-up ticks this */, disabled: p.id === me.id }),
  };
  const { data: bal } = await sb.rpc('leave_balances', { p_staff: p.id, p_year: year });
  const { data: types } = await sb.from('leave_types').select('*').eq('active', true).order('sort');
  const overrides = {};
  const leaveRows = (types || []).filter((t) => t.rule !== 'unlimited').map((t) => {
    const b = (bal || []).find((x) => x.leave_type_id === t.id);
    const inp = h('input', { type: 'number', step: '0.5', min: '0', placeholder: b ? n(b.entitled) : '', style: { width: '6em' } });
    overrides[t.id] = inp;
    return h('tr', {}, h('td', {}, t.name), h('td', {}, b ? n(b.entitled) : '—'), h('td', {}, b ? n(b.taken) : '—'), h('td', {}, inp));
  });
  const newPw = h('input', { type: 'text', placeholder: 'New password (min 6)', minlength: 6 });

  const save = async () => {
    const row = {
      full_name: f.full_name.value.trim(), employee_no: f.employee_no.value.trim() || null, phone: f.phone.value.trim() || null,
      join_date: f.join_date.value || null, gender: f.gender.value || null, default_shift_id: f.default_shift_id.value || null,
      field_staff: f.field_staff.checked,
    };
    if (p.id !== me.id) { row.role = f.role.value; row.active = f.active.checked; }
    const { error } = await sb.from('profiles').update(row).eq('id', p.id);
    if (error) return toast(errMsg(error), 'err');
    const ups = Object.entries(overrides).filter(([, i]) => i.value !== '').map(([tid, i]) => ({ staff_id: p.id, year, leave_type_id: tid, days: Number(i.value) }));
    if (ups.length) { const { error: e2 } = await sb.from('leave_overrides').upsert(ups); if (e2) return toast(errMsg(e2), 'err'); }
    toast('Saved.'); m.close(); await reloadRefs(); render();
  };
  const resetPw = async () => {
    const { error } = await sb.rpc('admin_set_password', { p_user: p.id, p_password: newPw.value });
    if (error) return toast(errMsg(error), 'err');
    toast(`Password changed. Tell ${p.full_name} their new password.`); newPw.value = '';
  };
  const remove = async () => {
    if (!confirm(`Remove ${p.full_name}? Their attendance history will also be deleted. To keep history, untick "Active" instead.`)) return;
    const { error } = await sb.from('profiles').delete().eq('id', p.id);
    if (error) return toast(errMsg(error), 'err');
    toast('Removed.'); m.close(); await reloadRefs(); render();
  };
  const m = modal(p.active ? `Edit ${p.full_name}` : `Approve ${p.full_name}`, h('div', { class: 'stack' },
    h('div', { class: 'grid2' }, h('label', {}, 'Full name', f.full_name), h('label', {}, 'Staff no.', f.employee_no)),
    h('div', { class: 'grid2' }, h('label', {}, 'Phone', f.phone), h('label', {}, 'Join date (for leave entitlement)', f.join_date)),
    h('div', { class: 'grid2' }, h('label', {}, 'Gender (for maternity / paternity)', f.gender), h('label', {}, 'Usual shift', f.default_shift_id)),
    h('label', { class: 'check' }, f.field_staff, 'Field / sales staff: may clock in at customer locations'),
    h('div', { class: 'grid2' }, h('label', {}, 'Role', f.role), h('label', { class: 'check' }, f.active, 'Active (can use the app)')),
    h('h4', {}, `Leave entitlement ${year}`),
    h('p', { class: 'small muted' }, 'Defaults follow the Employment Act by years of service. Type a number to override (include any carried-forward days).'),
    h('table', {}, h('thead', {}, h('tr', {}, ['Type', 'Entitled', 'Taken', 'Override'].map((t) => h('th', {}, t)))), h('tbody', {}, leaveRows)),
    h('h4', {}, 'Reset password'),
    h('div', { class: 'row' }, newPw, h('button', { class: 'btn', onclick: resetPw }, 'Set password'))),
  [p.id !== me.id ? h('button', { class: 'btn danger', onclick: remove }, 'Remove') : null,
    h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, p.active ? 'Save' : 'Approve')]);
}

// ---------------------------------------------------------------- SETTINGS
async function settingsPage(el) {
  const s = settings;
  const f = {
    company_name: h('input', { value: s.company_name }),
    brand_color: h('input', { type: 'color', value: s.brand_color }),
    require_selfie: h('input', { type: 'checkbox', checked: s.require_selfie }),
    selfie_retention_days: h('input', { type: 'number', min: 7, max: 365, value: s.selfie_retention_days }),
    ot_min_minutes: h('input', { type: 'number', min: 0, max: 240, value: s.ot_min_minutes }),
    gps_tolerance_m: h('input', { type: 'number', min: 0, max: 500, value: s.gps_tolerance_m }),
  };
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const dayBoxes = dayNames.map((d, i) => h('input', { type: 'checkbox', checked: (s.work_days || []).includes(i + 1) }));
  const saveCompany = async () => {
    const row = {
      company_name: f.company_name.value.trim() || 'Our Company', brand_color: f.brand_color.value, require_selfie: f.require_selfie.checked,
      selfie_retention_days: Number(f.selfie_retention_days.value), ot_min_minutes: Number(f.ot_min_minutes.value), gps_tolerance_m: Number(f.gps_tolerance_m.value),
      work_days: dayBoxes.map((b, i) => (b.checked ? i + 1 : null)).filter(Boolean), updated_at: new Date().toISOString(),
    };
    const { error } = await sb.from('settings').update(row).eq('id', 1);
    if (error) return toast(errMsg(error), 'err');
    await loadSettings(); applyBrand(); toast('Settings saved.'); render();
  };

  const { data: ltypes } = await sb.from('leave_types').select('*').order('sort');

  add(el, 
    h('div', { class: 'page-head' }, h('h2', {}, 'Settings')),
    h('section', { class: 'card' }, h('h3', {}, 'Company'),
      h('div', { class: 'grid2' }, h('label', {}, 'Company name (shown in the app)', f.company_name), h('label', {}, 'Brand colour', f.brand_color)),
      h('label', {}, 'Normal work days (used when someone has no roster entry)'),
      h('div', { class: 'row' }, dayNames.map((d, i) => h('label', { class: 'check' }, dayBoxes[i], d))),
      h('div', { class: 'grid3' },
        h('label', {}, 'Ignore overtime shorter than (minutes)', f.ot_min_minutes),
        h('label', {}, 'Extra GPS allowance (metres)', f.gps_tolerance_m),
        h('label', {}, 'Delete selfies after (days)', f.selfie_retention_days)),
      h('label', { class: 'check' }, f.require_selfie, 'Selfie required at clock-in'),
      h('button', { class: 'btn primary', onclick: saveCompany }, 'Save')),

    h('section', { class: 'card' }, h('div', { class: 'page-head' }, h('h3', {}, 'Office locations (geofence)'), h('button', { class: 'btn', onclick: () => editSite(null) }, '+ Add location')),
      sites.length ? h('table', {}, h('tbody', {}, sites.map((x) => h('tr', {}, h('td', {}, x.name), h('td', {}, `${x.radius_m} m radius`),
        h('td', {}, x.active ? '' : h('span', { class: 'tag' }, 'inactive')), h('td', {}, h('button', { class: 'link', onclick: () => editSite(x) }, 'Edit'))))))
        : h('p', { class: 'banner' }, 'Add your office so staff can clock in.')),

    h('section', { class: 'card' }, h('div', { class: 'page-head' }, h('h3', {}, 'Shifts'), h('button', { class: 'btn', onclick: () => editShift(null) }, '+ Add shift')),
      shifts.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Hours', 'Break', 'Grace', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, shifts.map((x) => h('tr', {}, h('td', {}, x.name, x.active ? null : h('span', { class: 'tag' }, 'inactive')),
          h('td', {}, `${x.start_time.slice(0, 5)} – ${x.end_time.slice(0, 5)}${x.end_time <= x.start_time ? ' (next day)' : ''}`),
          h('td', {}, `${x.break_minutes} min`), h('td', {}, `${x.grace_minutes} min`), h('td', {}, h('button', { class: 'link', onclick: () => editShift(x) }, 'Edit'))))))
        : h('p', { class: 'banner' }, 'Add at least one shift, e.g. Office 9:00 – 18:00.')),

    h('section', { class: 'card' }, h('h3', {}, 'Leave types'),
      h('p', { class: 'small muted' }, 'Annual and sick leave follow the Employment Act by years of service (8/12/16 and 14/18/22 days). Emergency leave is taken from annual leave.'),
      h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Days', 'Paid', 'Active', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, (ltypes || []).map((t) => {
          const name = h('input', { value: t.name });
          const days = t.rule === 'fixed' ? h('input', { type: 'number', min: 0, step: '0.5', value: Number(t.fixed_days), style: { width: '6em' } }) : null;
          const paid = h('input', { type: 'checkbox', checked: t.paid });
          const act = h('input', { type: 'checkbox', checked: t.active });
          return h('tr', {}, h('td', {}, name), h('td', {}, days || ({ annual: 'by service', sick: 'by service', unlimited: 'no limit' })[t.rule]),
            h('td', {}, paid), h('td', {}, act),
            h('td', {}, h('button', { class: 'link', onclick: async () => {
              const { error } = await sb.from('leave_types').update({ name: name.value, paid: paid.checked, active: act.checked, ...(days ? { fixed_days: Number(days.value) } : {}) }).eq('id', t.id);
              toast(error ? errMsg(error) : 'Saved.', error ? 'err' : 'ok');
            } }, 'Save')));
        })))),

    h('section', { class: 'card' }, h('h3', {}, 'Data'),
      h('p', { class: 'small' }, `Last backup: ${settings.last_backup_at ? fmtDateTime(settings.last_backup_at) : 'never'}. Last selfie clean-up: ${settings.last_selfie_cleanup ? fmtDateTime(settings.last_selfie_cleanup) : 'never'}.`),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: backupAll }, 'Download full backup (Excel)'),
        h('button', { class: 'btn', onclick: () => cleanupSelfies(true) }, 'Delete expired selfies now'))));
}

function editSite(x) {
  const name = h('input', { value: x?.name || 'Office', required: true });
  const radius = h('input', { type: 'number', min: 20, max: 5000, value: x?.radius_m || 150 });
  const lat = h('input', { type: 'number', step: 'any', value: x?.lat ?? '' });
  const lng = h('input', { type: 'number', step: 'any', value: x?.lng ?? '' });
  const active = h('input', { type: 'checkbox', checked: x ? x.active : true });
  const mapEl = h('div', { class: 'map small-map' });
  let marker = null; let circle = null; let map = null;
  const place = () => {
    if (!map || lat.value === '' || lng.value === '') return;
    const ll = [Number(lat.value), Number(lng.value)];
    marker ? marker.setLatLng(ll) : (marker = L.marker(ll).addTo(map));
    circle ? circle.setLatLng(ll).setRadius(Number(radius.value)) : (circle = L.circle(ll, { radius: Number(radius.value), color: settings.brand_color }).addTo(map));
    map.setView(ll, Math.max(map.getZoom(), 16));
  };
  const here = async () => {
    try { const p = await getPosition(); lat.value = p.lat.toFixed(6); lng.value = p.lng.toFixed(6); place(); toast(`Location set (accuracy about ${Math.round(p.accuracy)} m).`); }
    catch (e) { toast(errMsg(e), 'err'); }
  };
  [lat, lng, radius].forEach((i) => { i.oninput = place; });
  const save = async () => {
    if (lat.value === '' || lng.value === '') return toast('Tap the map or use "My current location" to set the pin.', 'err');
    const row = { name: name.value.trim(), radius_m: Number(radius.value), lat: Number(lat.value), lng: Number(lng.value), active: active.checked };
    const { error } = x ? await sb.from('sites').update(row).eq('id', x.id) : await sb.from('sites').insert(row);
    if (error) return toast(errMsg(error), 'err');
    toast('Location saved.'); m.close(); await reloadRefs(); render();
  };
  const m = modal(x ? `Edit ${x.name}` : 'Add office location', h('div', { class: 'stack' },
    h('div', { class: 'grid2' }, h('label', {}, 'Name', name), h('label', {}, 'Radius (metres)', radius)),
    h('p', { class: 'small muted' }, 'Tap the map on your office, or stand in the office and use your current location. Staff must be inside the circle to clock in.'),
    h('button', { class: 'btn', onclick: here }, '📍 My current location'),
    mapEl,
    h('div', { class: 'grid2' }, h('label', {}, 'Latitude', lat), h('label', {}, 'Longitude', lng)),
    h('label', { class: 'check' }, active, 'Active')),
  [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')]);
  setTimeout(() => {
    map = drawMap(mapEl, [], { circle: true, onClick: (ll) => { lat.value = ll.lat.toFixed(6); lng.value = ll.lng.toFixed(6); place(); } });
    if (x) place();
  }, 50);
}

function editShift(x) {
  const f = {
    name: h('input', { value: x?.name || '', placeholder: 'e.g. Morning', required: true }),
    start_time: h('input', { type: 'time', value: x?.start_time?.slice(0, 5) || '09:00' }),
    end_time: h('input', { type: 'time', value: x?.end_time?.slice(0, 5) || '18:00' }),
    break_minutes: h('input', { type: 'number', min: 0, max: 240, value: x?.break_minutes ?? 60 }),
    grace_minutes: h('input', { type: 'number', min: 0, max: 120, value: x?.grace_minutes ?? 5 }),
    active: h('input', { type: 'checkbox', checked: x ? x.active : true }),
  };
  const save = async () => {
    if (!f.name.value.trim()) return toast('Give the shift a name.', 'err');
    const row = { name: f.name.value.trim(), start_time: f.start_time.value, end_time: f.end_time.value, break_minutes: Number(f.break_minutes.value), grace_minutes: Number(f.grace_minutes.value), active: f.active.checked };
    const { error } = x ? await sb.from('shifts').update(row).eq('id', x.id) : await sb.from('shifts').insert(row);
    if (error) return toast(errMsg(error), 'err');
    toast('Shift saved.'); m.close(); await reloadRefs(); render();
  };
  const m = modal(x ? `Edit ${x.name}` : 'Add shift', h('div', { class: 'stack' },
    h('label', {}, 'Name', f.name),
    h('div', { class: 'grid2' }, h('label', {}, 'Starts', f.start_time), h('label', {}, 'Ends (earlier than start = next day)', f.end_time)),
    h('div', { class: 'grid2' }, h('label', {}, 'Unpaid break (minutes)', f.break_minutes), h('label', {}, 'Late after (minutes grace)', f.grace_minutes)),
    h('label', { class: 'check' }, f.active, 'Active')),
  [h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')]);
}

// ---------------------------------------------------------------- housekeeping
// Free plan: keep storage small by deleting selfies past the retention period (runs at most once a day).
async function housekeeping() {
  const last = settings.last_selfie_cleanup ? new Date(settings.last_selfie_cleanup) : null;
  if (!last || Date.now() - last > 86400e3) cleanupSelfies(false);
}
async function cleanupSelfies(verbose) {
  try {
    let total = 0;
    for (let round = 0; round < 20; round++) {
      const { data, error } = await sb.rpc('expired_selfies', { p_limit: 100 });
      if (error) throw error;
      if (!data.length) break;
      const { error: e2 } = await sb.storage.from('selfies').remove(data.map((d) => d.selfie_path));
      if (e2) throw e2;
      const { error: e3 } = await sb.rpc('mark_selfies_deleted', { p_ids: data.map((d) => d.id) });
      if (e3) throw e3;
      total += data.length;
    }
    if (!total) await sb.rpc('mark_selfies_deleted', { p_ids: [] });
    await loadSettings();
    if (verbose) toast(total ? `Deleted ${total} old selfies.` : 'No selfies are old enough to delete.');
  } catch (e) { if (verbose) toast(errMsg(e), 'err'); }
}
