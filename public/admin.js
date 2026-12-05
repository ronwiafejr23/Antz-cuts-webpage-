/* ==========================================================================
   admin.js — Anthony's schedule page (admin.html)

   Anthony unlocks this page with the PIN from .env, then changes:
     - his weekly hours (open/closed and times for each day)
     - days off (one specific date closed)
     - blocked times (part of one day he doesn't want booked)
   "Save changes" sends it all to server.js, which writes schedule.json.
   book.html and the home page hours read it from there.

   I reuse the date/time helpers from booking.js (loaded first on this page)
   so the slots here match the booking page exactly.
   ========================================================================== */

// Index 0 = Sunday, matching JavaScript's getDay().
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PIN_KEY = "antz_admin_pin";
// Shortcut: q("save") is document.querySelector("#save").
const q = id => document.querySelector("#" + id);

let pin = "";
let draft = null;          // the schedule Anthony is editing
let dirty = false;         // unsaved changes?
const lastHours = {};      // I remember a day's times when he unchecks it, so re-checking brings them back

/* ---------- server calls ---------- */

// Sends a request to server.js with Anthony's PIN in a header. Throws with a clear message on errors.
async function api(url, options = {}) {
  let r;
  try {
    r = await fetch(url, {
      cache: "no-store",
      ...options,
      headers: { "Content-Type": "application/json", "x-admin-pin": pin },
    });
  } catch {
    throw new Error('Can\'t reach the server. Run "npm start" and open http://localhost:3000/admin.html.');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const noServer = r.status === 404 || r.status === 405;
    throw Object.assign(new Error(noServer
      ? 'This page needs the site\'s server. Run "npm start" and open http://localhost:3000/admin.html.'
      : data.error || "Something went wrong."), { status: r.status });
  }
  return data;
}

// Keeps the PIN for this tab only (sessionStorage), so a refresh doesn't ask again.
function rememberPin(value) {
  try { value ? sessionStorage.setItem(PIN_KEY, value) : sessionStorage.removeItem(PIN_KEY); } catch { }
}
function savedPin() {
  try { return sessionStorage.getItem(PIN_KEY) || ""; } catch { return ""; }
}

/* ---------- lock / unlock ---------- */

// Checks the PIN with the server. If it's right, shows the editor and loads the schedule.
async function unlock(value) {
  const msg = q("login-msg");
  pin = value;
  msg.textContent = "Checking…";
  msg.className = "hint";
  try {
    await api("/api/admin/login", { method: "POST", body: "{}" });
    const s = await api("/api/schedule");
    rememberPin(pin);
    draft = {
      weeklyHours: Object.fromEntries(DAY_NAMES.map((_, i) => [i, s.weeklyHours[i] || null])),
      daysOff: (s.daysOff || []).filter(d => d >= todayKey()),
      blocked: (s.blocked || []).filter(b => b.slice(0, 10) >= todayKey()),
    };
    dirty = false;
    q("login").hidden = true;
    q("editor").hidden = false;
    q("off-date").min = q("block-date").min = todayKey();
    renderAll();
    loadHolds();
    q("save-msg").textContent = s.updatedAt
      ? `Last saved ${new Date(s.updatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}.`
      : "Showing the starting hours. Nothing saved yet.";
  } catch (err) {
    pin = "";
    rememberPin("");
    msg.textContent = err.message;
    msg.className = "hint error";
  }
}

// Hides the editor and forgets the PIN (asks first if there are unsaved changes).
function lock() {
  if (dirty && !confirm("You have unsaved changes. Lock anyway?")) return;
  pin = "";
  rememberPin("");
  draft = null;
  dirty = false;
  q("editor").hidden = true;
  q("login").hidden = false;
  q("pin").value = "";
  q("login-msg").textContent = "";
  q("pin").focus();
}

/* ---------- helpers ---------- */

// The booking page's slot list for a day, using the hours Anthony is editing right now.
function slotsFor(key) {
  WEEKLY_HOURS = draft.weeklyHours;
  return allSlots(key);
}

// "2026-12-01" -> "Tue, Dec 1".
function shortDate(key) {
  return parseKey(key).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

// Marks unsaved changes. Save stays disabled while any day's hours are wrong.
function changed(text = "Unsaved changes.") {
  dirty = true;
  const bad = badDays();
  q("save").disabled = bad.length > 0;
  const msg = q("save-msg");
  msg.textContent = bad.length ? `Fix ${bad.join(", ")}: closing time must be after opening time.` : text;
  msg.className = bad.length ? "hint error" : "hint";
}

// Names of open days whose closing time isn't after the opening time.
function badDays() {
  return DAY_NAMES.filter((_, i) => {
    const h = draft.weeklyHours[i];
    return h && (!h.open || !h.close || h.close <= h.open);
  });
}

/* ---------- weekly hours ---------- */

// One row per weekday: an Open checkbox plus opening and closing times.
function renderWeek() {
  const box = q("week");
  box.innerHTML = "";
  DAY_NAMES.forEach((name, i) => {
    const h = draft.weeklyHours[i];
    const row = document.createElement("div");
    row.className = "week-row" + (h ? "" : " is-closed");
    row.innerHTML = `
      <label class="check"><input type="checkbox" ${h ? "checked" : ""}> <b>${name}</b></label>
      <input type="time" step="300" aria-label="${name} opens" value="${h ? h.open : ""}" ${h ? "" : "disabled"}>
      <span class="to">to</span>
      <input type="time" step="300" aria-label="${name} closes" value="${h ? h.close : ""}" ${h ? "" : "disabled"}>
      <span class="closed-tag">${h ? "" : "Closed"}</span>`;
    const [open, openAt, closeAt] = row.querySelectorAll("input");

    open.addEventListener("change", () => {
      if (open.checked) {
        draft.weeklyHours[i] = lastHours[i] || { open: "09:00", close: "17:00" };
      } else {
        lastHours[i] = draft.weeklyHours[i];
        draft.weeklyHours[i] = null;
      }
      renderWeek();
      renderBlockPicker();
      changed();
    });
    const onTime = () => {
      draft.weeklyHours[i] = { open: openAt.value, close: closeAt.value };
      row.classList.toggle("bad", !openAt.value || !closeAt.value || closeAt.value <= openAt.value);
      renderBlockPicker();
      changed();
    };
    openAt.addEventListener("change", onTime);
    closeAt.addEventListener("change", onTime);
    box.appendChild(row);
  });
}

/* ---------- days off ---------- */

// Lists the days off, each with an x button to remove it.
function renderDaysOff() {
  const list = q("off-list");
  list.innerHTML = "";
  if (!draft.daysOff.length) {
    list.innerHTML = '<li class="empty">No days off coming up.</li>';
    return;
  }
  for (const key of draft.daysOff) {
    const li = document.createElement("li");
    li.className = "chip-item";
    li.innerHTML = `<span>${prettyDate(key)}</span>`;
    const x = document.createElement("button");
    x.type = "button";
    x.className = "chip-x";
    x.setAttribute("aria-label", `Remove day off ${prettyDate(key)}`);
    x.textContent = "×";
    x.addEventListener("click", () => {
      draft.daysOff = draft.daysOff.filter(d => d !== key);
      renderDaysOff();
      changed();
    });
    li.appendChild(x);
    list.appendChild(li);
  }
}

// Add a day off.
q("off-add").addEventListener("click", () => {
  const key = q("off-date").value;
  const msg = q("off-msg");
  msg.className = "hint";
  if (!key) { msg.textContent = "Pick a day first."; msg.className = "hint error"; return; }
  if (key < todayKey()) { msg.textContent = "That day already passed."; msg.className = "hint error"; return; }
  if (draft.daysOff.includes(key)) { msg.textContent = "That day is already off."; return; }
  draft.daysOff = [...draft.daysOff, key].sort();
  // A day off overrides blocked times that day, so I clear those to keep the list tidy.
  draft.blocked = draft.blocked.filter(b => b.slice(0, 10) !== key);
  msg.textContent = slotsFor(key).length ? `${prettyDate(key)} is now off.` : `${prettyDate(key)} is already closed in your weekly hours, but I added it anyway.`;
  q("off-date").value = "";
  renderDaysOff();
  renderBlocked();
  changed();
});

/* ---------- blocked times ---------- */

// Fills the From / Through dropdowns with that day's time slots.
function renderBlockPicker() {
  const key = q("block-date").value;
  const from = q("block-from"), to = q("block-to"), add = q("block-add");
  const msg = q("block-msg");
  msg.textContent = "";
  msg.className = "hint";
  const slots = key && draft ? slotsFor(key) : [];
  const ready = slots.length > 0 && !draft.daysOff.includes(key);
  from.disabled = to.disabled = add.disabled = !ready;
  if (!key) { from.innerHTML = to.innerHTML = "<option>Pick a day</option>"; return; }
  if (!ready) {
    from.innerHTML = to.innerHTML = "<option>Closed</option>";
    msg.textContent = draft.daysOff.includes(key) ? "That's already a day off." : "You're closed that day in your weekly hours.";
    return;
  }
  const opts = slots.map(t => `<option value="${t}">${prettyTime(t)}</option>`).join("");
  from.innerHTML = to.innerHTML = opts;
}

// Lists blocked times grouped by day, each removable.
function renderBlocked() {
  const box = q("block-list");
  box.innerHTML = "";
  if (!draft.blocked.length) {
    box.innerHTML = '<p class="hint empty">No blocked times coming up.</p>';
    return;
  }
  const byDay = {};
  for (const b of draft.blocked) (byDay[b.slice(0, 10)] ||= []).push(b.slice(11));
  for (const key of Object.keys(byDay).sort()) {
    const group = document.createElement("div");
    group.className = "block-day";
    group.innerHTML = `<b>${shortDate(key)}</b>`;
    const ul = document.createElement("ul");
    ul.className = "chips";
    for (const t of byDay[key]) {
      const li = document.createElement("li");
      li.className = "chip-item";
      li.innerHTML = `<span>${prettyTime(t)}</span>`;
      const x = document.createElement("button");
      x.type = "button";
      x.className = "chip-x";
      x.setAttribute("aria-label", `Unblock ${prettyTime(t)} on ${prettyDate(key)}`);
      x.textContent = "×";
      x.addEventListener("click", () => {
        draft.blocked = draft.blocked.filter(b => b !== `${key} ${t}`);
        renderBlocked();
        changed();
      });
      li.appendChild(x);
      ul.appendChild(li);
    }
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "link-btn";
    clear.textContent = "Unblock all";
    clear.addEventListener("click", () => {
      draft.blocked = draft.blocked.filter(b => b.slice(0, 10) !== key);
      renderBlocked();
      changed();
    });
    group.append(ul, clear);
    box.appendChild(group);
  }
}

q("block-date").addEventListener("change", renderBlockPicker);
q("block-from").addEventListener("change", () => {
  // I keep "Through" from landing before "From".
  if (q("block-to").value < q("block-from").value) q("block-to").value = q("block-from").value;
});

// Block every slot from the From time through the Through time.
q("block-add").addEventListener("click", () => {
  const key = q("block-date").value;
  let a = q("block-from").value, b = q("block-to").value;
  if (b < a) [a, b] = [b, a];
  const picked = slotsFor(key).filter(t => t >= a && t <= b).map(t => `${key} ${t}`);
  draft.blocked = [...new Set([...draft.blocked, ...picked])].sort();
  const msg = q("block-msg");
  msg.textContent = `Blocked ${picked.length} time${picked.length === 1 ? "" : "s"} on ${prettyDate(key)}.`;
  msg.className = "hint ok";
  renderBlocked();
  changed();
});

/* ---------- save ---------- */

// Save: send the whole schedule to the server, which writes schedule.json.
q("save").addEventListener("click", async () => {
  const btn = q("save"), msg = q("save-msg");
  btn.disabled = true;
  msg.textContent = "Saving…";
  msg.className = "hint";
  try {
    const s = await api("/api/admin/schedule", { method: "POST", body: JSON.stringify(draft) });
    draft = { weeklyHours: s.weeklyHours, daysOff: s.daysOff, blocked: s.blocked };
    dirty = false;
    renderAll();
    msg.textContent = "Saved. Customers see the new schedule right away.";
    msg.className = "hint ok";
  } catch (err) {
    msg.textContent = err.message;
    msg.className = "hint error";
    btn.disabled = false;
    if (err.status === 401) setTimeout(lock, 1500);
  }
});

// Redraws every section of the editor.
function renderAll() {
  renderWeek();
  renderDaysOff();
  renderBlockPicker();
  renderBlocked();
  q("save").disabled = !dirty || badDays().length > 0;
}

/* ---------- No-show protection (Square cards on file) ---------- */

// Gets the saved cards (no-show holds) from the server.
async function loadHolds() {
  const msg = q("holds-msg");
  try {
    renderHolds(await api("/api/admin/holds"));
    msg.textContent = "";
  } catch (err) {
    msg.textContent = err.message;
    msg.className = "hint error";
  }
}

// Shows each hold with Charge no-show fee / Release card buttons.
function renderHolds(holds) {
  const box = q("holds-list");
  box.innerHTML = "";
  // I show cards still on hold, plus anything charged or released in the last week.
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const shown = holds.filter(h => h.status === "held" || (h.chargedAt || h.releasedAt || "") >= weekAgo);
  if (!shown.length) {
    box.innerHTML = '<p class="hint">No cards on hold right now.</p>';
    return;
  }
  for (const h of shown) {
    const b = h.booking || {};
    const row = document.createElement("div");
    row.className = "hold-row";
    const info = document.createElement("p");
    const when = b.date ? `${prettyDate(b.date)} at ${prettyTime(b.time)}` : "";
    info.innerHTML = `<b></b><br><span class="hint"></span>`;
    info.querySelector("b").textContent = `${b.name || "Customer"} · ${b.service || ""}`;
    info.querySelector("span").textContent = `${when} · ${b.phone || ""} · ${h.brand || "card"} ending ${h.last4}` +
      (h.status === "charged" ? " · no-show fee charged" : h.status === "released" ? " · released" : "");
    row.appendChild(info);
    if (h.status === "held") {
      const actions = document.createElement("div");
      for (const [act, label, cls] of [["release", "Showed up · release", "btn-ghost"], ["charge", "Charge no-show fee", "btn-primary"]]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `btn ${cls}`;
        btn.textContent = label;
        btn.addEventListener("click", () => holdAction(h, act, actions));
        actions.appendChild(btn);
      }
      row.appendChild(actions);
    }
    box.appendChild(row);
  }
}

// Charge or release one hold (asks to confirm a charge), then refresh the list.
async function holdAction(h, act, actions) {
  const who = h.booking?.name || "this customer";
  if (act === "charge" && !confirm(`Charge ${who}'s card the no-show fee?`)) return;
  actions.querySelectorAll("button").forEach(b => (b.disabled = true));
  const msg = q("holds-msg");
  try {
    await api(`/api/admin/holds/${encodeURIComponent(h.id)}/${act}`, { method: "POST", body: "{}" });
    msg.textContent = act === "charge" ? `Charged ${who}'s no-show fee.` : `Released ${who}'s card.`;
    msg.className = "hint ok";
    loadHolds();
  } catch (err) {
    msg.textContent = err.message;
    msg.className = "hint error";
    actions.querySelectorAll("button").forEach(b => (b.disabled = false));
    if (err.status === 401) setTimeout(lock, 1500);
  }
}

// PIN form: preventDefault stops the page reload, then unlock.
q("login").addEventListener("submit", e => { e.preventDefault(); unlock(q("pin").value.trim()); });
q("lock").addEventListener("click", lock);
// Warn before leaving the page with unsaved changes.
window.addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });

// If Anthony already unlocked in this tab, I skip the PIN screen.
if (savedPin()) unlock(savedPin());
