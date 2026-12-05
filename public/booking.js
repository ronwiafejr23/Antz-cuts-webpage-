/* ==========================================================================
   booking.js — Antz Cuts booking page
   Powers book.html: pick a service -> pick a day -> pick a time -> details.

   I save bookings in this browser's localStorage (prototype only), so
   Anthony can't see them from his own phone. That's why I gave the
   confirmation screen a "Send to Anthony" button that opens a pre-filled email.

   Step 5 holds the spot with a card on file through Square ($0 charged),
   and Anthony only charges a small fee if the customer no-shows.
   ========================================================================== */

/* ---------- SETTINGS (I edit these when Anthony's hours or prices change) ---------- */

// Where the "Send to Anthony" email goes.
const BARBER_EMAIL = "antscutz@gmail.com";
const SLOT_MINUTES = 30;
const DAYS_AHEAD = 60;            // how far ahead people can book

// Weekly hours. 0 = Sunday ... 6 = Saturday. null = closed.
// These are only the fallback now: Anthony sets the real hours on admin.html,
// and loadSchedule() swaps them in from the server when the page opens.
let WEEKLY_HOURS = {
  0: { open: "08:30", close: "21:30" },
  1: { open: "08:35", close: "21:30" },
  2: { open: "16:35", close: "21:30" },
  3: { open: "14:35", close: "17:00" },
  4: { open: "16:35", close: "21:30" },
  5: { open: "14:35", close: "17:00" },
  6: null,
};

// Anthony's menu. The service buttons on book.html are built from this list,
// so adding a service here adds a button.
const SERVICES = [
  { id: "first",   name: "First Haircut (new clients)", price: "$5",     minutes: 30 },
  { id: "adult",   name: "Adult Haircut (12+)",         price: "$20",    minutes: 30 },
  { id: "kids",    name: "Kids Haircut (11 & under)",   price: "$15",    minutes: 25 },
  { id: "shave",   name: "Shave",                       price: "$10",    minutes: 20 },
  { id: "beard",   name: "Beard",                       price: "$5",     minutes: 5  },
  { id: "beardmu", name: "Beard & Mustache",            price: "$5",     minutes: 10 },
  { id: "mus",     name: "Mustache",                    price: "$5",     minutes: 5  },
  { id: "brows",   name: "Eyebrows",                    price: "$5",     minutes: 5  },
  { id: "house",   name: "House Call",                  price: "$45",    minutes: 60 },
];

// Names I save data under in the browser's localStorage.
const KEYS = {
  daysOff: "antz_days_off",
  blockedSlots: "antz_blocked",
  bookings: "antz_bookings",
};

// Days off and blocked times Anthony saved on admin.html (filled by loadSchedule).
let SERVER_DAYS_OFF = [];
let SERVER_BLOCKED = [];

// I get Anthony's schedule from server.js. If the server isn't running
// (Live Server), I keep the fallback hours above so the page still works.
async function loadSchedule() {
  try {
    const r = await fetch("/api/schedule", { cache: "no-store" });
    if (!r.ok) return false;
    const s = await r.json();
    if (s && s.weeklyHours) WEEKLY_HOURS = s.weeklyHours;
    SERVER_DAYS_OFF = Array.isArray(s.daysOff) ? s.daysOff : [];
    SERVER_BLOCKED = Array.isArray(s.blocked) ? s.blocked : [];
    return true;
  } catch { return false; }
}

/* ---------- STORAGE ---------- */

// Read a saved list from localStorage (empty list if nothing is saved yet).
function load(key) {
  try { return JSON.parse(localStorage.getItem(key)) || []; }
  catch { return []; }
}
// Save a list to localStorage as text (JSON).
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { }
}

/* ---------- DATE / TIME HELPERS ---------- */

// Date -> "2026-12-01". I use this text as the key for a day everywhere.
function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
// "2026-12-01" -> a Date object (the reverse of dateKey).
function parseKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
// "14:30" -> 870 minutes after midnight, so times are easy to compare and add.
function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
// 870 -> "14:30" (the reverse of toMinutes).
function toHHMM(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}
// "14:30" -> "2:30 PM" for display.
function prettyTime(hhmm) {
  let [h, m] = hhmm.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${ampm}`;
}
// "2026-12-01" -> "Tuesday, December 1" for display.
function prettyDate(key) {
  return parseKey(key).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}
function getService(id) { return SERVICES.find(s => s.id === id); }
function todayKey() { return dateKey(new Date()); }

/* ---------- AVAILABILITY ---------- */

// Every 30-minute start time between opening and closing on that day (none if closed).
function allSlots(key) {
  const hours = WEEKLY_HOURS[parseKey(key).getDay()];
  if (!hours) return [];
  const slots = [];
  for (let t = toMinutes(hours.open); t + SLOT_MINUTES <= toMinutes(hours.close); t += SLOT_MINUTES) {
    slots.push(toHHMM(t));
  }
  return slots;
}

// How many 30-minute slots a service takes. A 60-minute House Call needs 2.
function slotsNeeded(serviceId) {
  const svc = getService(serviceId);
  return Math.max(1, Math.ceil((svc ? svc.minutes : SLOT_MINUTES) / SLOT_MINUTES));
}

// The slots already taken by saved bookings on that day.
function bookedSlots(key) {
  const taken = new Set();
  for (const b of load(KEYS.bookings)) {
    if (b.date !== key) continue;
    const start = toMinutes(b.time);
    for (let i = 0; i < slotsNeeded(b.serviceId); i++) taken.add(toHHMM(start + i * SLOT_MINUTES));
  }
  return taken;
}

// True if Anthony marked the whole day off.
function isDayOff(key) { return SERVER_DAYS_OFF.includes(key) || load(KEYS.daysOff).includes(key); }
// True if Anthony blocked this exact time.
function isBlocked(key, time) {
  const slot = `${key} ${time}`;
  return SERVER_BLOCKED.includes(slot) || load(KEYS.blockedSlots).includes(slot);
}

// True if this time has already passed, so nobody books in the past.
function isPast(key, time) {
  const [h, m] = time.split(":").map(Number);
  const d = parseKey(key);
  d.setHours(h, m, 0, 0);
  return d <= new Date();
}

// The times I actually show: not past, not booked, not blocked,
// and with enough free slots in a row for the whole service.
function availableTimes(key, serviceId) {
  if (isDayOff(key)) return [];
  const slots = allSlots(key);
  const taken = bookedSlots(key);
  const need = slotsNeeded(serviceId);
  return slots.filter((time, i) => {
    if (isPast(key, time)) return false;
    for (let j = 0; j < need; j++) {
      const s = slots[i + j];
      if (!s || taken.has(s) || isBlocked(key, s)) return false;
    }
    return true;
  });
}

// Saves a booking only if its time is still open. Returns false if someone just took it.
function addBooking(booking) {
  if (!availableTimes(booking.date, booking.serviceId).includes(booking.time)) return false;
  const all = load(KEYS.bookings);
  all.push({ id: Date.now().toString(36), ...booking });
  save(KEYS.bookings, all);
  return true;
}

// Removes a booking by its id.
function cancelBooking(id) {
  save(KEYS.bookings, load(KEYS.bookings).filter(b => b.id !== id));
}

/* ==========================================================================
   BOOKING PAGE UI
   Only runs on a page that has #service-picker (book.html).
   ========================================================================== */

// Sets up everything on book.html. Runs once, after the schedule has loaded.
function initBookingPage() {
  // DOM selection: I send every lookup on this page through querySelector.
  // $("name") is my shorthand for document.querySelector("#name").
  const $ = id => document.querySelector("#" + id);
  const picker = $("service-picker");
  if (!picker) return;

  const today = new Date();
  const lastDay = new Date(today.getFullYear(), today.getMonth(), today.getDate() + DAYS_AHEAD);

  // state = what the customer has picked so far. Every click updates it, then I redraw the page.
  const state = {
    serviceId: null,
    date: null,
    time: null,
    month: new Date(today.getFullYear(), today.getMonth(), 1),
  };

  /* Step 1: services */
  function renderServices() {
    picker.innerHTML = "";
    for (const svc of SERVICES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "svc" + (state.serviceId === svc.id ? " selected" : "");
      btn.setAttribute("aria-pressed", state.serviceId === svc.id);
      btn.innerHTML = `
        <span class="svc-name">${svc.name}</span>
        <span class="svc-meta"><b class="price">${svc.price}</b> · ${svc.minutes} min</span>`;
      btn.addEventListener("click", () => {
        state.serviceId = svc.id;
        state.time = null;
        // If the chosen day no longer fits this service, I clear it.
        if (state.date && availableTimes(state.date, svc.id).length === 0) state.date = null;
        renderAll();
        $("step-date").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      picker.appendChild(btn);
    }
  }

  /* Step 2: calendar */
  function dayIsBookable(key) {
    const d = parseKey(key);
    if (d < parseKey(todayKey()) || d > lastDay) return false;
    if (state.serviceId) return availableTimes(key, state.serviceId).length > 0;
    return allSlots(key).some(t => !isPast(key, t)) && !isDayOff(key);
  }

  // Draws the month: day-of-week letters, blank spaces before the 1st,
  // then one button per day (disabled if it can't be booked).
  function renderCalendar() {
    const cal = $("calendar");
    const y = state.month.getFullYear();
    const m = state.month.getMonth();

    $("month-label").textContent = state.month.toLocaleDateString("en-US", { month: "long", year: "numeric" });
    $("prev").disabled = y === today.getFullYear() && m === today.getMonth();
    $("next").disabled = new Date(y, m + 1, 1) > lastDay;

    cal.innerHTML = "";
    for (const d of ["S", "M", "T", "W", "T", "F", "S"]) {
      const h = document.createElement("span");
      h.className = "cal-dow";
      h.textContent = d;
      cal.appendChild(h);
    }

    const firstWeekday = new Date(y, m, 1).getDay();
    for (let i = 0; i < firstWeekday; i++) cal.appendChild(document.createElement("span"));

    const daysInMonth = new Date(y, m + 1, 0).getDate();
    for (let day = 1; day <= daysInMonth; day++) {
      const key = dateKey(new Date(y, m, day));
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cal-day";
      btn.textContent = day;
      if (key === todayKey()) btn.classList.add("today");
      if (key === state.date) btn.classList.add("selected");
      btn.disabled = !dayIsBookable(key);
      btn.setAttribute("aria-label", prettyDate(key));
      btn.addEventListener("click", () => {
        state.date = key;
        state.time = null;
        renderAll();
        $("step-time").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      cal.appendChild(btn);
    }
  }

  /* Step 3: times */
  function renderTimes() {
    const box = $("times");
    const label = $("time-label");
    box.innerHTML = "";

    if (!state.serviceId) { label.textContent = "Choose a service first."; return; }
    if (!state.date) { label.textContent = "Choose a day first."; return; }

    const times = availableTimes(state.date, state.serviceId);
    label.textContent = times.length
      ? `Open times on ${prettyDate(state.date)}:`
      : "No open times left that day. Try another day.";

    for (const t of times) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "time" + (state.time === t ? " selected" : "");
      btn.textContent = prettyTime(t);
      btn.addEventListener("click", () => {
        state.time = t;
        renderTimes();
        updateSummary();
        $("step-details").scrollIntoView({ behavior: "smooth", block: "start" });
        $("name").focus({ preventScroll: true });
      });
      box.appendChild(btn);
    }
  }

  /* Step 4: summary + confirm button */
  function phoneOk() {
    return $("phone").value.replace(/\D/g, "").length >= 10;
  }

  // Shows what they picked and only enables Continue once everything is filled in.
  function updateSummary() {
    const svc = getService(state.serviceId);
    $("summary").innerHTML = svc && state.date && state.time
      ? `<b>${svc.name}</b> (${svc.price}) on <b>${prettyDate(state.date)}</b> at <b>${prettyTime(state.time)}</b>`
      : "Choose a service, day and time.";

    $("confirm").disabled = !(svc && state.date && state.time && $("name").value.trim() && phoneOk());
  }

  // Redraws steps 1-4 from state.
  function renderAll() {
    renderServices();
    renderCalendar();
    renderTimes();
    updateSummary();
  }

  /* Month buttons */
  $("prev").addEventListener("click", () => {
    state.month = new Date(state.month.getFullYear(), state.month.getMonth() - 1, 1);
    renderCalendar();
  });
  $("next").addEventListener("click", () => {
    state.month = new Date(state.month.getFullYear(), state.month.getMonth() + 1, 1);
    renderCalendar();
  });

  // Re-check the form on every keystroke in Name and Phone.
  $("name").addEventListener("input", updateSummary);
  $("phone").addEventListener("input", () => {
    checkPhone();
    updateSummary();
  });

  /* Decision based on user input: is the phone number usable?
     I read what the user typed (.value), decide with if / else if / else,
     and show visible feedback under the form (.textContent). */
  function checkPhone() {
    const msg = $("phone-msg");
    const typed = $("phone").value.trim();
    const digits = typed.replace(/\D/g, "").length;

    if (typed === "") {
      msg.textContent = "";
      msg.className = "hint";
    } else if (digits < 10) {
      msg.textContent = `Phone number needs 10 digits (you have ${digits}).`;
      msg.className = "hint error";
    } else {
      msg.textContent = "Phone number looks good.";
      msg.className = "hint ok";
    }
  }

  /* Submit: details -> card-hold step */
  function currentBooking() {
    return {
      serviceId: state.serviceId,
      date: state.date,
      time: state.time,
      name: $("name").value.trim(),
      phone: $("phone").value.trim(),
      created: new Date().toISOString(),
    };
  }

  // I show only the card-hold step, or only steps 1-4.
  function showSteps(showPay) {
    document.querySelectorAll(".step").forEach(el => {
      el.hidden = showPay ? el.id !== "step-pay" : el.id === "step-pay";
    });
  }

  $("book-form").addEventListener("submit", e => {
    e.preventDefault();
    const booking = currentBooking();
    if (!availableTimes(booking.date, booking.serviceId).includes(booking.time)) {
      alert("Sorry, that time was just taken. Please pick another.");
      state.time = null;
      renderAll();
      return;
    }
    const svc = getService(booking.serviceId);
    $("pay-summary").innerHTML =
      `<b>${svc.name}</b> on <b>${prettyDate(booking.date)}</b> at <b>${prettyTime(booking.time)}</b>`;

    showSteps(true);
    $("step-pay").scrollIntoView({ behavior: "smooth", block: "start" });
    startHold(booking);
  });

  $("pay-back").addEventListener("click", () => {
    showSteps(false);
    $("step-details").scrollIntoView({ behavior: "smooth", block: "start" });
  });

  // The line on the confirmation that says how the spot is held.
  function receiptLine(receipt) {
    if (!receipt) return "No card on file (online booking was offline).";
    return `Spot held with ${receipt.brand || "card"} ending ${receipt.last4} · $0 charged · $${receipt.fee} only if you no-show`;
  }

  /* Confirmation: runs after the card is saved */
  function finishBooking(booking, receipt) {
    const saved = { ...booking, hold: receipt || null };
    if (!addBooking(saved)) {
      $("pay-msg").textContent = receipt
        ? "That time was taken while you saved your card. You weren't charged; contact Anthony and he'll fix your time."
        : "Sorry, that time was just taken. Please pick another.";
      $("pay-msg").className = "hint error";
      return;
    }
    const svc = getService(booking.serviceId);
    document.querySelectorAll(".step").forEach(el => (el.hidden = true));
    const confirmBox = $("confirmation");
    confirmBox.hidden = false;
    $("confirm-text").textContent =
      `${booking.name}, you're set for ${svc.name} on ${prettyDate(booking.date)} at ${prettyTime(booking.time)}.`;
    $("confirm-receipt").textContent = receiptLine(receipt);

    // I pre-fill an email so Anthony actually gets the booking
    const subject = `Booking: ${svc.name} – ${prettyDate(booking.date)} ${prettyTime(booking.time)}`;
    const body =
      `Name: ${booking.name}\nPhone: ${booking.phone}\nService: ${svc.name} (${svc.price})\n` +
      `Date: ${prettyDate(booking.date)}\nTime: ${prettyTime(booking.time)}\n` +
      (receipt ? `Card on file: ${receipt.brand || "card"} ending ${receipt.last4} ($0 charged, no-show hold ${receipt.holdId})`
               : "Card on file: none");
    const mail = document.createElement("a");
    mail.className = "btn btn-primary";
    mail.href = `mailto:${BARBER_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    mail.textContent = "Send to Anthony";
    confirmBox.insertBefore(mail, confirmBox.querySelector(".btn-ghost"));

    confirmBox.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /* Square (sandbox)
     The browser only gets the public Application ID and Location ID. Square's
     card field runs in Square's own iframe, so card numbers never touch my
     code; I just get a one-time token and send it to server.js, which holds
     my secret access token and sets the $0 hold. */
  let squareReady = null;    // promise: I load config + Square's Web Payments SDK once
  let activeBooking = null;  // the booking the card hold is for
  let holdCard = null;       // Square card field for step 5

  // Loads Square's card form once: get my public IDs from the server, then load Square's script.
  function loadSquare() {
    if (squareReady) return squareReady;
    squareReady = fetch("/api/config")
      .then(r => { if (!r.ok) throw new Error("no server"); return r.json(); })
      .then(cfg => {
        if (!cfg.squareAppId || !cfg.squareLocationId) throw new Error("no keys");
        $("noshow-amt").textContent = `$${cfg.noShowFee}`;
        return new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = cfg.squareEnv === "production"
            ? "https://web.squarecdn.com/v1/square.js"
            : "https://sandbox.web.squarecdn.com/v1/square.js";
          s.onload = () => {
            try { resolve(window.Square.payments(cfg.squareAppId, cfg.squareLocationId)); }
            catch { reject(new Error("sdk")); }
          };
          s.onerror = () => reject(new Error("sdk"));
          document.head.appendChild(s);
        });
      });
    squareReady.catch(() => { squareReady = null; });  // so I can retry later
    return squareReady;
  }

  // Turns a setup problem into a message that says how to fix it.
  function squareErrorText(err, what) {
    return err.message === "no keys" ? "Square isn't set up yet. Add SQUARE_ACCESS_TOKEN to .env and restart the server." :
           err.message === "sdk"     ? "Square's card form didn't load. Check SQUARE_APPLICATION_ID in .env and your internet, then refresh." :
           `Online ${what} need the site's server. Run "npm start" and open http://localhost:3000/book.html.`;
  }

  // My helper for sending JSON to server.js. Throws if the server answers with an error.
  async function postJson(url, data) {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const json = await r.json();
    if (!r.ok) throw new Error(json.error || "Request failed");
    return json;
  }

  // Only the booking details the server needs.
  function bookingForServer(b) {
    const svc = getService(b.serviceId);
    return { service: svc.name, date: b.date, time: b.time, name: b.name, phone: b.phone };
  }

  // Square turns the card into a one-time token. Errors here are typos in the card field.
  async function tokenize(card) {
    const result = await card.tokenize();
    if (result.status === "OK") return result.token;
    const detail = result.errors?.[0]?.message;
    throw new Error(detail ? `Check your card: ${detail}` : "Check your card details and try again.");
  }

  // Step 5: show Square's card field. If the server or keys are missing,
  // I add a "Book without a card" button so the customer isn't stuck.
  function startHold(booking) {
    activeBooking = booking;
    const msg = $("pay-msg");
    msg.textContent = "";
    msg.className = "hint";
    loadSquare()
      .then(async payments => {
        if (!holdCard) {
          holdCard = await payments.card();
          await holdCard.attach("#card-container");
        }
        $("hold-btn").hidden = false;
      })
      .catch(err => {
        // I land here when the page is on Live Server (server.js not running) or keys are missing.
        msg.className = "hint error";
        msg.textContent = squareErrorText(err, "bookings");
        if (!$("skip-hold")) {
          const skip = document.createElement("button");
          skip.type = "button";
          skip.id = "skip-hold";
          skip.className = "btn btn-ghost";
          skip.textContent = "Book without a card";
          skip.addEventListener("click", () => finishBooking(activeBooking, null));
          $("pay-back").before(skip);
        }
      });
  }

  // Hold my spot: card -> token -> my server -> Square saves the card ($0) -> confirmation.
  $("hold-btn").addEventListener("click", async () => {
    const btn = $("hold-btn"), msg = $("pay-msg");
    btn.disabled = true;
    msg.textContent = "Saving your card securely…";
    msg.className = "hint";
    try {
      const token = await tokenize(holdCard);
      const r = await postJson("/api/hold", { token, booking: bookingForServer(activeBooking) });
      finishBooking(activeBooking, { hold: true, holdId: r.holdId, brand: r.brand, last4: r.last4, fee: r.fee });
    } catch (err) {
      console.error(err);
      msg.textContent = err.message || "Square had a problem. Please try again.";
      msg.className = "hint error";
    } finally {
      btn.disabled = false;
    }
  });

  // I let links from other pages pre-pick a service: book.html?service=adult
  const fromLink = new URLSearchParams(location.search).get("service");
  if (getService(fromLink)) state.serviceId = fromLink;

  renderAll();
}

// I wait for Anthony's schedule before drawing the calendar.
document.addEventListener("DOMContentLoaded", () => {
  if (document.querySelector("#service-picker")) loadSchedule().then(initBookingPage);
});