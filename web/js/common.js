import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, APP_NAME, PHONE_LOGIN_DOMAIN } from './config.js';

export const configured = !SUPABASE_URL.includes('YOUR-PROJECT') && !SUPABASE_ANON_KEY.includes('YOUR-ANON');
export const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
}) : null;

export let settings = { company_name: APP_NAME, brand_color: '#0f766e', timezone: 'Asia/Kuala_Lumpur' };

// ---------- tiny DOM helper ----------
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const $ = (sel, root = document) => root.querySelector(sel);
// Replace an element's contents, skipping empty (null / false) parts.
export function add(el, ...kids) {
  el.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
}
export function put(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
}

export function toast(msg, kind = 'ok') {
  let box = $('#toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: `toast ${kind}` }, msg);
  box.append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 7000 : 3500);
}

export function errMsg(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Wrong phone/email or password.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'No internet connection. Please try again.';
  return m;
}

export function modal(title, body, actions = []) {
  const close = () => wrap.remove();
  const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(); } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'icon-btn', onclick: close, 'aria-label': 'Close' }, '✕')),
      h('div', { class: 'modal-body' }, body),
      actions.length ? h('div', { class: 'modal-foot' }, actions) : null));
  document.body.append(wrap);
  return { close, el: wrap };
}

// ---------- login helpers ----------
export function normalisePhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '60' + d.slice(1);        // Malaysian local number
  return d;
}
export function loginEmail(idf) {
  const v = String(idf || '').trim();
  if (v.includes('@')) return { email: v.toLowerCase(), phone: null };
  const p = normalisePhone(v);
  return { email: `${p}@${PHONE_LOGIN_DOMAIN}`, phone: p };
}

// ---------- settings / branding ----------
export async function loadSettings() {
  if (!sb) return settings;
  const { data } = await sb.from('settings').select('*').eq('id', 1).maybeSingle();
  if (data) settings = data;
  applyBrand();
  return settings;
}
export function applyBrand() {
  document.documentElement.style.setProperty('--brand', settings.brand_color || '#0f766e');
  document.querySelectorAll('[data-company]').forEach((el) => { el.textContent = settings.company_name || APP_NAME; });
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = settings.brand_color || '#0f766e';
}

// ---------- dates (always shown in the company time zone) ----------
const tz = () => settings.timezone || 'Asia/Kuala_Lumpur';
export const fmtTime = (ts) => ts ? new Intl.DateTimeFormat('en-MY', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(ts)) : '—';
export const fmtDate = (d) => d ? new Intl.DateTimeFormat('en-MY', { timeZone: tz(), weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(typeof d === 'string' && d.length === 10 ? new Date(d + 'T12:00:00+08:00') : new Date(d)) : '—';
export const fmtDateTime = (ts) => ts ? `${fmtDate(ts)} ${fmtTime(ts)}` : '—';
// YYYY-MM-DD for "now" in the company time zone
export function todayStr(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(d);
}
export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// "2026-11" -> { from: "2026-11-01", to: "2026-11-30" }
export function monthRange(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
}
export function isoDow(dateStr) { const d = new Date(dateStr + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d; }
// "2026-11-29" + "09:30" -> ISO timestamp in the company time zone (Malaysia has no daylight saving)
export function localToIso(dateStr, timeStr) {
  const offset = tzOffset();
  return new Date(`${dateStr}T${timeStr}:00${offset}`).toISOString();
}
export function isoToLocalParts(ts) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ts));
  const g = (t) => parts.find((p) => p.type === t)?.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}` };
}
function tzOffset() {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz(), timeZoneName: 'longOffset' }).format(new Date());
  const m = s.match(/GMT([+-]\d{2}:\d{2})/);
  return m ? m[1] : '+08:00';
}
export const mins = (m) => {
  m = Math.round(m || 0);
  if (!m) return '0m';
  const hh = Math.floor(m / 60), mm = m % 60;
  return hh ? `${hh}h${mm ? ' ' + mm + 'm' : ''}` : `${mm}m`;
};

// ---------- location ----------
export function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This phone does not support location.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1
        ? 'Location permission is blocked. Please allow location for this app in your phone settings, then try again.'
        : 'Could not get your location. Please turn on GPS / location and try again.')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}
export function distanceM(a, b) {
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
// Free street address lookup (OpenStreetMap). Never blocks clock-in if it fails.
export async function reverseGeocode(lat, lng) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lng}`,
      { signal: ctl.signal, headers: { 'Accept-Language': 'en' } });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return j.display_name || null;
  } catch { return null; }
}
export const mapLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

export async function selfieUrl(path, seconds = 600) {
  if (!path) return null;
  const { data } = await sb.storage.from('selfies').createSignedUrl(path, seconds);
  return data?.signedUrl || null;
}

export function registerSW() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

export function notConfiguredScreen(root) {
  put(root, h('div', { class: 'auth-card' },
    h('h2', {}, 'Almost there'),
    h('p', {}, 'This app is not connected to a database yet. Open web/js/config.js and paste your Supabase Project URL and anon key, as described in the README.')));
}
