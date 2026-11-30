/* app.js — I load this on every page. I register the service worker so pages
   and styles open fast and still work offline, and I fill in the home page
   hours from Anthony's schedule. */

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* not served by my server.js: I skip it */ });
  });
}

/* Home page hours: I replace the hours written in index.html with the ones
   Anthony saved on admin.html, so the two never disagree. */
const hoursList = document.getElementById("hours-list");
if (hoursList && location.protocol !== "file:") {
  fetch("/api/schedule", { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null))
    .then(s => {
      if (!s || !s.weeklyHours) return;
      const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      const fmt = t => { let [h, m] = t.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${ap}`; };
      hoursList.innerHTML = days.map((d, i) => {
        const h = s.weeklyHours[i];
        return `<li><span>${d}</span>${h ? `<span>${fmt(h.open)} – ${fmt(h.close)}</span>` : '<span class="closed">Closed</span>'}</li>`;
      }).join("");
    })
    .catch(() => { /* no server (Live Server): I keep the hours written in the page */ });
}
