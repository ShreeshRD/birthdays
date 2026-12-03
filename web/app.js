/* Birthday tracker — shared UI (laptop browser + APK WebView). */
"use strict";

const $ = (id) => document.getElementById(id);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const AVATAR_HUES = [262, 174, 32, 350, 200, 12, 190, 280, 60, 320];

const state = {
  items: [],          // live records (server-authoritative)
  pending: { changes: [], deletes: [] },
  rev: 0,
  lastSyncAt: 0,
  search: "",
  group: "*",
  editingId: null,
  syncing: false,
  server: ""
};
let view = "list";
let calendarMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
let calendarDay = null;
let calendarOverview = true;

/* ---------------- storage ---------------- */

const DEFAULT_PORT = 8787;

function knownServers() {
  try { return JSON.parse(localStorage.getItem("bd_known") || "[]"); }
  catch (e) { return []; }
}

function rememberServer(url) {
  const clean = String(url).replace(/\/$/, "");
  if (!clean || knownServers().includes(clean)) return;
  const list = knownServers().concat(clean).slice(-6);
  localStorage.setItem("bd_known", JSON.stringify(list));
}

function serverCandidates() {
  const out = [];
  const push = (u) => {
    u = String(u || "").replace(/\/$/, "");
    if (u && !out.includes(u)) out.push(u);
  };
  knownServers().forEach(push);          // URLs that have worked before
  if (/^https?:/.test(location.origin)) push(location.origin);  // laptop browser
  push((window.BIRTHDAY_CONFIG || {}).defaultServer);          // baked LAN IP
  push("http://localhost:" + DEFAULT_PORT);
  return out;
}

async function probe(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms || 2500);
  try {
    const r = await fetch(url + "/api/health", { signal: ctl.signal });
    return r.ok;
  } catch (e) {
    return false;
  } finally {
    clearTimeout(t);
  }
}

function resolveServer() {
  const override = (localStorage.getItem("bd_server") || "").trim();
  if (override) return Promise.resolve(override);  // explicit setting wins
  return (async () => {
    for (const c of serverCandidates()) {
      if (await probe(c)) { rememberServer(c); return c; }
    }
    return serverCandidates()[0] || "http://localhost:" + DEFAULT_PORT;
  })();
}

function saveState() {
  localStorage.setItem("bd_data", JSON.stringify(state.items));
  localStorage.setItem("bd_pending", JSON.stringify(state.pending));
  localStorage.setItem("bd_rev", String(state.rev));
  localStorage.setItem("bd_lastsync", String(state.lastSyncAt));
  if (window.BirthdayNative) window.BirthdayNative.updateBirthdays(JSON.stringify(state.items));
}

function restoreState() {
  try {
    state.items = JSON.parse(localStorage.getItem("bd_data") || "[]");
    state.pending = JSON.parse(localStorage.getItem("bd_pending") || "null")
      || { changes: [], deletes: [] };
    state.rev = parseInt(localStorage.getItem("bd_rev") || "0", 10) || 0;
    state.lastSyncAt = parseInt(localStorage.getItem("bd_lastsync") || "0", 10) || 0;
  } catch (e) {
    state.items = [];
    state.pending = { changes: [], deletes: [] };
  }
  const override = (localStorage.getItem("bd_server") || "").trim();
  state.server = override || (serverCandidates()[0] || "http://localhost:" + DEFAULT_PORT);
  $("sUrl").value = state.server;
  if (window.BirthdayNative) window.BirthdayNative.updateBirthdays(JSON.stringify(state.items));
}

/* ---------------- date helpers ---------------- */

function pad(n) { return String(n).padStart(2, "0"); }

function nextOccurrence(mmdd, from) {
  const [m, d] = mmdd.split("-").map(Number);
  const now = from || new Date();
  const y = now.getFullYear();
  const today = new Date(y, now.getMonth(), now.getDate());
  let next = new Date(y, m - 1, d);
  if (next < today) next = new Date(y + 1, m - 1, d);
  return next;
}

function daysUntil(dateObj, from) {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  return Math.round((b - a) / 86400000);
}

function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }

function zodiacOf(m, d) {
  // zodiac start dates in calendar order; keep the latest start <= (m, d)
  const starts = [
    [1, 20, "Aquarius", "♒"], [2, 19, "Pisces", "♓"], [3, 21, "Aries", "♈"],
    [4, 20, "Taurus", "♉"], [5, 21, "Gemini", "♊"], [6, 21, "Cancer", "♋"],
    [7, 23, "Leo", "♌"], [8, 23, "Virgo", "♍"], [9, 23, "Libra", "♎"],
    [10, 23, "Scorpio", "♏"], [11, 22, "Sagittarius", "♐"], [12, 22, "Capricorn", "♑"]
  ];
  let result = ["Capricorn", "♑"];
  for (const [sm, sd, name, g] of starts) {
    if (m > sm || (m === sm && d >= sd)) result = [name, g];
  }
  return result;
}

function countdown(days) {
  if (days <= 0) return ["Today!", "today"];
  if (days === 1) return ["Tomorrow", "soon"];
  if (days > 365) {
    const y = Math.floor(days / 365);
    const rem = days - y * 365;
    return [`in ${y}y ${rem}d`, ""];
  }
  return [`in ${days} days`, days <= 7 ? "soon" : ""];
}

function turningAge(item, occurrence) {
  if (item.year == null) return null;
  return occurrence.getFullYear() - item.year;
}

function initial(name) {
  const m = name.match(/[A-Za-z0-9]/);
  return m ? m[0].toUpperCase() : "?";
}

function hueFor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_HUES[h % AVATAR_HUES.length];
}

/* ---------------- sync ---------------- */

function setDot(cls) {
  $("syncDot").className = "dot " + cls;
}

function syncInfo(msg) {
  $("syncInfo").textContent = msg;
}

async function sync() {
  if (state.syncing) return;
  state.syncing = true;
  setDot("pending");
  const sentChanges = state.pending.changes.slice();
  const sentDeletes = state.pending.deletes.slice();
  try {
    const res = await fetch(state.server.replace(/\/$/, "") + "/api/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientTime: Date.now(),
        changes: sentChanges,
        deletes: sentDeletes
      })
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    state.pending.changes = state.pending.changes.filter(c => !sentChanges.includes(c));
    state.pending.deletes = state.pending.deletes.filter(id => !sentDeletes.includes(id));
    const pendingIds = new Set(state.pending.changes.map(c => c.id));
    const deletedIds = new Set(state.pending.deletes);
    state.items = (data.birthdays || []).filter(c => !pendingIds.has(c.id) && !deletedIds.has(c.id))
      .concat(state.pending.changes);
    state.rev = data.rev || 0;
    state.lastSyncAt = Date.now();
    rememberServer(state.server);
    saveState();
    setDot("ok");
    syncInfo(`Synced ${state.items.length} records · rev ${state.rev}`);
    render();
  } catch (e) {
    setDot("offline");
    syncInfo(`Offline (${state.server}) — ${e.message}. Changes are queued.`);
  } finally {
    state.syncing = false;
  }
}

function queueChange(rec) {
  state.pending.changes = state.pending.changes.filter((c) => c.id !== rec.id);
  state.pending.changes.push(rec);
  saveState();
}

function queueDelete(id) {
  state.pending.changes = state.pending.changes.filter((c) => c.id !== id);
  if (!state.pending.deletes.includes(id)) state.pending.deletes.push(id);
  saveState();
}

/* ---------------- rendering ---------------- */

function visibleItems() {
  const q = state.search.trim().toLowerCase();
  const now = new Date();
  return state.items
    .map((it) => {
      const occ = nextOccurrence(it.date, now);
      return { ...it, _occ: occ, _days: daysUntil(occ, now), _turn: turningAge(it, occ) };
    })
    .filter((it) => {
      if (state.group !== "*" && !(it.groups || []).includes(state.group)) return false;
      if (q && !it.name.toLowerCase().includes(q) && !(it.notes || "").toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => a._days - b._days || a.name.localeCompare(b.name));
}

function selectGroup(group, direction) {
  if (direction && group !== state.group) {
    const content = $("viewBody");
    content.classList.remove("slide-left", "slide-right");
    void content.offsetWidth;
    content.classList.add(direction < 0 ? "slide-left" : "slide-right");
  }
  state.group = group;
  document.querySelectorAll(".chip").forEach((c) => {
    c.classList.toggle("active", c.dataset.group === group);
    c.setAttribute("aria-pressed", String(c.dataset.group === group));
  });
  render();
}

function render() {
  const list = $("list");
  let items = visibleItems();
  $("calendar").classList.toggle("hidden", view !== "calendar");
  if (view === "calendar") {
    renderCalendar(items);
    items = items.filter(it => {
      if (calendarOverview) return false;
      const [m, d] = it.date.split("-").map(Number);
      return m === calendarMonth.getMonth() + 1 && (calendarDay === null || d === calendarDay);
    });
    items.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    items = items.map(it => {
      const [m, d] = it.date.split("-").map(Number);
      const occurrence = new Date(calendarMonth.getFullYear(), m - 1, d);
      return { ...it, _occ: occurrence, _turn: turningAge(it, occurrence) };
    });
  }
  $("empty").classList.toggle("hidden", items.length > 0 || (view === "calendar" && calendarOverview));
  if (!items.length) { list.innerHTML = ""; return; }

  let lastMonth = null;
  let html = "";
  for (const it of items) {
    const [m, d] = it.date.split("-").map(Number);
    if (view === "list" && state.search === "" && state.group === "*") {
      if (m !== lastMonth) {
        lastMonth = m;
        html += `<div class="month-label">${MONTHS_LONG[m - 1]}</div>`;
      }
    }
    const [zName, zGlyph] = zodiacOf(m, d);
    const [cdText, cdCls] = countdown(it._days);
    const hue = hueFor(it.name);
    const kindBadge = it.kind && it.kind !== "birthday"
      ? `<span class="badge kind">${it.kind}</span>` : "";
    const groupBadges = (it.groups || []).map((g) => `<span class="badge">${g}</span>`).join("");
    const youBadge = /your own/i.test(it.notes || "") ? `<span class="badge">★ you</span>` : "";
    const sub = `on ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][it._occ.getDay()]}, ` +
      `${MONTHS[m - 1]} ${d}` +
      (it._turn != null ? ` · turning ${it._turn}` : "") +
      (it.kind && it.kind !== "birthday" ? ` · ${it.kind}` : "");
    html += `
      <div class="card ${it._days === 0 ? "today" : ""}" data-id="${it.id}">
        <div class="avatar" style="background:hsl(${hue} 55% 45%)">
          ${initial(it.name)}<span class="zod" title="${zName}">${zGlyph}</span>
        </div>
        <div class="card-main">
          <div class="card-name">${esc(it.name)}</div>
          <div class="card-sub">${sub}<span class="badges">${groupBadges}${kindBadge}${youBadge}</span></div>
        </div>
        <div class="count">
          <span class="d ${cdCls}">${cdText}</span>
          <span class="small">${zName}</span>
        </div>
      </div>`;
  }
  list.innerHTML = html;
}

function calendarCells(year, month, items, compact) {
  const byDay = {};
  items.forEach(it => {
    const [m, day] = it.date.split("-").map(Number);
    if (m !== month + 1) return;
    (byDay[day] ||= []).push(it.name);
  });
  let cells = '<span></span>'.repeat(new Date(year, month, 1).getDay());
  for (let day = 1; day <= daysInMonth(year, month + 1); day++) {
    const names = byDay[day] || [];
    const badges = names.map(name => `<span class="birthday-badge" style="--birthday-hue:${hueFor(name)}" aria-hidden="true">${esc(initial(name))}</span>`).join("");
    const today = new Date();
    const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
    const label = `${MONTHS_LONG[month]} ${day}${names.length ? ': ' + names.join(', ') : ''}`;
    const tag = compact ? 'span' : 'button';
    const attrs = compact ? '' : ` type="button" data-day="${day}"`;
    cells += `<${tag}${attrs} class="calendar-day ${names.length ? 'has-birthday' : ''} ${calendarDay === day && !compact ? 'selected' : ''} ${isToday ? 'today' : ''}" aria-label="${esc(label)}" title="${esc(label)}">${badges ? `<span class="birthday-badges">${badges}</span>` : ''}<span class="calendar-date">${day}</span></${tag}>`;
  }
  return cells;
}

function renderCalendar(items) {
  const year = calendarMonth.getFullYear(), month = calendarMonth.getMonth();
  const weekdays = ['S','M','T','W','T','F','S'].map(d => `<span class="weekday">${d}</span>`).join('');
  if (calendarOverview) {
    const months = MONTHS_LONG.map((name, m) => `<button type="button" class="year-month" data-open-month="${m}" aria-label="Open ${name} ${year}"><strong>${name}</strong><span class="calendar-grid">${weekdays}${calendarCells(year, m, items, true)}</span></button>`).join('');
    $("calendar").innerHTML = `<div class="calendar-head"><button type="button" data-year="-1" aria-label="Previous year">‹</button><strong>${year}</strong><button type="button" data-year="1" aria-label="Next year">›</button></div><div class="year-grid">${months}</div><p class="calendar-hint">Select a month to see its events</p>`;
  } else {
    $("calendar").innerHTML = `<button type="button" class="calendar-back" data-calendar-back>‹ ${year} overview</button><div class="calendar-head"><button type="button" data-month="-1" aria-label="Previous month">‹</button><strong>${MONTHS_LONG[month]} ${year}</strong><button type="button" data-month="1" aria-label="Next month">›</button></div><div class="calendar-grid">${weekdays}${calendarCells(year, month, items, false)}</div><p class="calendar-hint">${calendarDay === null ? 'Select a day to filter' : `Events on ${MONTHS[month]} ${calendarDay} · tap again to show month`}</p>`;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

/* ---------------- toast ---------------- */

let toastTimer = null;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 2200);
}

/* ---------------- add / edit / delete ---------------- */

function fillSelects() {
  const month = $("fMonth");
  month.innerHTML = MONTHS.map((m, i) => `<option value="${i + 1}">${m}</option>`).join("");
  const day = $("fDay");
  day.innerHTML = Array.from({ length: 31 }, (_, i) =>
    `<option value="${i + 1}">${i + 1}</option>`).join("");
  month.addEventListener("change", clampDay);
}

function clampDay() {
  const y = new Date().getFullYear();
  const m = parseInt($("fMonth").value, 10);
  const d = parseInt($("fDay").value, 10);
  const max = daysInMonth(y, m);
  $("fDay").innerHTML = Array.from({ length: max }, (_, i) =>
    `<option value="${i + 1}">${i + 1}</option>`).join("");
  $("fDay").value = String(Math.min(d, max));
  updateTurningHint();
}

function updateTurningHint() {
  const ord = parseInt($("fOrdinal").value, 10);
  if (!Number.isFinite(ord)) return;
  const now = new Date();
  const m = parseInt($("fMonth").value, 10);
  const d = parseInt($("fDay").value, 10);
  const occ = nextOccurrence(pad(m) + "-" + pad(d), now);
  const year = occ.getFullYear() - ord;
  $("fOrdinal").placeholder = `e.g. 26 → born ${year}`;
}

function openSheet(item) {
  state.editingId = item ? item.id : null;
  $("sheetTitle").textContent = item ? "Edit entry" : "Add birthday";
  $("deleteBtn").classList.toggle("hidden", !item);
  const src = item || {};
  $("fName").value = src.name || "";
  const [m, d] = (src.date || pad(new Date().getMonth() + 1) + "-" + pad(new Date().getDate()))
    .split("-").map(Number);
  $("fMonth").value = String(m);
  $("fDay").innerHTML = Array.from({ length: daysInMonth(new Date().getFullYear(), m) }, (_, i) =>
    `<option value="${i + 1}">${i + 1}</option>`).join("");
  $("fDay").value = String(d);
  $("fOrdinal").value = src.ordinal != null ? src.ordinal : "";
  $("fKind").value = src.kind || "birthday";
  $("fGroups").value = (src.groups || []).join(", ");
  $("fNotes").value = src.notes || "";
  $("fRaw").value = src.raw || "";
  $("fSource").value = src.source || "";
  updateTurningHint();
  $("sheetWrap").classList.remove("hidden");
}

function closeSheet() { $("sheetWrap").classList.add("hidden"); }

function saveForm(e) {
  e.preventDefault();
  const name = $("fName").value.trim();
  if (!name) { toast("Name is required"); return; }
  const m = parseInt($("fMonth").value, 10);
  const d = parseInt($("fDay").value, 10);
  const date = pad(m) + "-" + pad(d);
  const ord = $("fOrdinal").value === "" ? null : parseInt($("fOrdinal").value, 10);
  const occ = nextOccurrence(date, new Date());
  const year = ord == null ? null : occ.getFullYear() - ord;
  const groups = $("fGroups").value.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const kind = $("fKind").value;
  const notes = $("fNotes").value.trim();
  const raw = $("fRaw").value;
  const source = $("fSource").value.trim();

  const existing = state.items.find((it) => it.id === state.editingId);
  const rec = {
    id: existing ? existing.id : "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
    name, date, ordinal: ord, year, groups, kind, notes, raw, source,
    updatedAt: Date.now()
  };
  if (existing) Object.assign(rec, { createdAt: existing.createdAt });
  queueChange(rec);
  state.items = existing
    ? state.items.map((it) => (it.id === rec.id ? { ...rec, updatedAt: Date.now() } : it))
    : state.items.concat([rec]);
  saveState();
  closeSheet();
  render();
  toast("Saved — syncing…");
  sync();
}

function deleteItem() {
  const id = state.editingId;
  if (!id) return;
  queueDelete(id);
  state.items = state.items.filter((it) => it.id !== id);
  saveState();
  closeSheet();
  render();
  toast("Deleted — syncing…");
  sync();
}

function exportJson() {
  const payload = {
    exportedAt: new Date().toISOString(),
    rev: state.rev,
    birthdays: state.items
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "birthdays-export.json";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------------- wiring ---------------- */

async function init() {
  restoreState();
  fillSelects();
  render();
  syncInfo(state.lastSyncAt
    ? `Last synced ${new Date(state.lastSyncAt).toLocaleString()} · rev ${state.rev} · ${state.items.length} records`
    : "Not synced yet.");
  setDot(state.pending.changes.length || state.pending.deletes.length ? "pending" : "offline");

  // pick the first reachable server (unless the user set an explicit URL)
  if (!(localStorage.getItem("bd_server") || "").trim()) {
    state.server = await resolveServer();
    $("sUrl").value = state.server;
  }

  $("search").addEventListener("input", (e) => { state.search = e.target.value; render(); });
  $("groupChips").addEventListener("click", (e) => {
    const btn = e.target.closest(".chip");
    if (!btn) return;
    selectGroup(btn.dataset.group);
  });
  const groups = ["*", "BH", "PES", "NH"];
  let touchStart = null;
  $("content").addEventListener("touchstart", (e) => {
    if (e.touches.length === 1) touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    else touchStart = null;
  }, { passive: true });
  $("content").addEventListener("touchend", (e) => {
    if (!touchStart || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - touchStart.x;
    const dy = e.changedTouches[0].clientY - touchStart.y;
    touchStart = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const next = Math.max(0, Math.min(groups.length - 1, groups.indexOf(state.group) + (dx < 0 ? 1 : -1)));
    selectGroup(groups[next], dx);
  }, { passive: true });
  $("content").addEventListener("touchcancel", () => { touchStart = null; }, { passive: true });
  selectGroup(state.group);
  $("list").addEventListener("click", (e) => {
    const card = e.target.closest(".card");
    if (!card) return;
    const item = state.items.find((it) => it.id === card.dataset.id);
    if (item) openSheet(item);
  });
  $("addBtn").addEventListener("click", () => openSheet(null));
  $("sheetClose").addEventListener("click", closeSheet);
  $("sheetWrap").addEventListener("click", e => { if (e.target === $("sheetWrap")) closeSheet(); });
  ["listView", "calendarView"].forEach(id => $(id).addEventListener("click", () => {
    view = id === "listView" ? "list" : "calendar";
    $("listView").classList.toggle("active", view === "list");
    $("calendarView").classList.toggle("active", view === "calendar");
    render();
  }));
  $("calendar").addEventListener("click", e => {
    const open = e.target.closest("[data-open-month]");
    const back = e.target.closest("[data-calendar-back]");
    const year = e.target.closest("[data-year]");
    const month = e.target.closest("[data-month]");
    const day = e.target.closest("[data-day]");
    if (open) { calendarMonth = new Date(calendarMonth.getFullYear(), Number(open.dataset.openMonth), 1); calendarOverview = false; calendarDay = null; }
    if (back) { calendarOverview = true; calendarDay = null; }
    if (year) calendarMonth = new Date(calendarMonth.getFullYear() + Number(year.dataset.year), calendarMonth.getMonth(), 1);
    if (month) { calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + Number(month.dataset.month), 1); calendarDay = null; }
    if (day) { const n = Number(day.dataset.day); calendarDay = calendarDay === n ? null : n; }
    if (open || back || year || month || day) render();
  });
  $("form").addEventListener("submit", saveForm);
  $("deleteBtn").addEventListener("click", deleteItem);
  $("fOrdinal").addEventListener("input", updateTurningHint);
  $("fMonth").addEventListener("change", updateTurningHint);
  $("fDay").addEventListener("change", updateTurningHint);

  $("settingsBtn").addEventListener("click", () => {
    $("sUrl").value = state.server;
    if (window.BirthdayNative) {
      $("reminderSettings").classList.remove("hidden");
      const settings = JSON.parse(window.BirthdayNative.getReminderSettings());
      $("reminderEnabled").checked = settings.enabled;
      $("reminderTime").value = settings.time;
      $("reminderDays").value = settings.days;
    }
    $("settingsWrap").classList.remove("hidden");
  });
  $("settingsClose").addEventListener("click", () => $("settingsWrap").classList.add("hidden"));
  $("settingsWrap").addEventListener("click", (e) => {
    if (e.target === $("settingsWrap")) $("settingsWrap").classList.add("hidden");
  });
  $("settingsSync").addEventListener("click", () => {
    const url = $("sUrl").value.trim().replace(/\/$/, "");
    if (url) {
      state.server = url;
      localStorage.setItem("bd_server", url);
      rememberServer(url);
    } else {
      localStorage.removeItem("bd_server");   // back to auto-discovery
      state.server = serverCandidates()[0] || state.server;
    }
    $("settingsWrap").classList.add("hidden");
    sync();
  });
  $("syncBtn").addEventListener("click", sync);
  $("reminderSave").addEventListener("click", () => {
    const days = Number($("reminderDays").value), time = $("reminderTime").value;
    if (!Number.isInteger(days) || days < 0 || days > 365 || !/^\d\d:\d\d$/.test(time)) { toast("Choose a time and 0–365 days"); return; }
    window.BirthdayNative.saveReminderSettings($("reminderEnabled").checked, time, days);
    toast("Reminder settings saved");
  });
  $("exportBtn").addEventListener("click", exportJson);

  // background sync: on load, on focus/online, and every 60s
  window.addEventListener("online", sync);
  window.addEventListener("focus", sync);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) sync();
  });
  setInterval(sync, 60000);
  sync();   // first sync on load
}

document.addEventListener("DOMContentLoaded", init);
