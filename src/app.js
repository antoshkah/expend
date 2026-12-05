// expend: the app. a month starts on payday (when you add a salary) and runs until the next salary. two pages:
//   1. the month: one big number (spent so far; tap it to add a spending) and, a third of its size, what's left to
//      spend. tap the month (12/26) for the days.
//   2. swipe across: spent by category (a pie; tap a category for its spendings), spendings (= to spend) and
//      savings. salaries are added from the menu.
// "to spend" and savings are numbers you can change whenever (see "the two balances" below). all data lives in the
// cloud (cloud.js)

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ── dates: always "YYYY-MM-DD" strings in local time, so time zones never shift a day ──
const pad = (n) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const toUTC = (s) => {
  const [y, m, d] = s.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUTC = (t) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
const addDays = (s, n) => fromUTC(toUTC(s) + n * 864e5);
const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
const weekday = (s) => (new Date(toUTC(s)).getUTCDay() + 6) % 7; // 0 = monday
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const dayNum = (s) => Number(s.slice(8, 10));
// "14 nov", with the year when it isn't this year
const fmtDay = (s) => `${dayNum(s)} ${MONTHS[Number(s.slice(5, 7)) - 1]}${s.slice(0, 4) !== today().slice(0, 4) ? ` ${s.slice(0, 4)}` : ""}`;
// "11/27": month/day
const md = (s) => `${s.slice(5, 7)}/${s.slice(8, 10)}`;
// a month's name, "12/26": the calendar month most of it falls in (paid on 28 nov → it's december's money)
const monthLabel = (p) => {
  const m = p.month || addDays(p.start_date, 14);
  return `${m.slice(5, 7)}/${m.slice(2, 4)}`;
};

// ── money ──
const CURRENCIES = ["EUR", "USD", "GBP", "BRL", "CHF", "JPY"];
let moneyFmt = null;
function money(v) {
  if (!moneyFmt) {
    try {
      moneyFmt = new Intl.NumberFormat(undefined, { style: "currency", currency: settings.currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    } catch {
      moneyFmt = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
  }
  return moneyFmt.format(v);
}
// "12,50", "12.5", "1.234,56", "1,234.56" → a number with 2 decimals (NaN if it isn't one)
function parseAmount(str) {
  let s = String(str).replace(/\s/g, "").replace(/[^\d.,-]/g, "");
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) s = lc > ld ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (lc > -1) s = s.replace(/,/g, ".");
  if (!s || (s.match(/\./g) || []).length > 1) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}
const r2 = (n) => Math.round(n * 100) / 100;
const fixed2 = (n) => r2(n).toFixed(2);
const sum = (list) => r2(list.reduce((t, e) => t + e.amount, 0));

// ── state ──
const DEFAULT_SETTINGS = { theme: "dark", currency: "EUR" }; // + savePct: the default % of a salary put aside
let settings = { ...DEFAULT_SETTINGS };
let data = null; // { categories, periods (sorted by start), expenses (newest first) }: null until it's down
let loadError = "";
let busy = false;
let page = 0; // 0 = the month, 1 = categories
let picked = null; // the pie slice tapped (a category id, "" = other), null = none
let dayView = null; // the month shown on the days page

function normalize(d) {
  return {
    categories: d.categories.map((c) => ({ id: c.id, name: c.name, created_at: c.created_at })),
    periods: d.periods.map(normPeriod).sort((a, b) => (a.start_date < b.start_date ? -1 : 1)),
    expenses: d.expenses.map(normExpense),
  };
}
const normPeriod = (p) => ({ id: p.id, start_date: p.start_date, month: p.month || null, income: Number(p.income) || 0, saved: Number(p.saved) || 0 });
const normExpense = (e) => ({
  id: e.id,
  name: e.name || "",
  amount: Number(e.amount),
  date: e.date,
  end_date: e.end_date || null, // a spending over several days: the last of them
  category_id: e.category_id || null,
  location: e.location || "",
  created_at: e.created_at || "",
});
const sortPeriods = () => data.periods.sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
const sortExpenses = () => data.expenses.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));
const catById = (id) => data.categories.find((c) => c.id === id);
const latest = () => data.periods[data.periods.length - 1];
const periodFor = (date) => {
  let found = null;
  for (const p of data.periods) if (p.start_date <= date) found = p;
  return found;
};
// what a spending is called in lists: its category, where, or its old name
// what a spending is called in lists: its name (or, for old ones without, its category or where), then the rest
const exLabel = (e) => {
  const cat = e.category_id && catById(e.category_id);
  const main = e.name || (cat ? cat.name : "") || e.location || "spending";
  const extra = [cat && cat.name !== main ? cat.name : "", e.location && e.location !== main ? e.location : ""].filter(Boolean).join(" · ");
  return { main, extra };
};

// a spending over several days counts as an even share on each of them (a €300 weekend: €150 a day). shares are
// what the days, the month's total and the pie add up; the balances take the whole amount once
const spanDays = (e) => daysBetween(e.date, e.end_date || e.date) + 1;
function sharesIn(from, to) {
  const out = [];
  for (const e of data.expenses) {
    const lastDay = e.end_date || e.date;
    if (lastDay < from || (to && e.date > to)) continue;
    const n = spanDays(e);
    let k = 0;
    for (let d = e.date; d <= lastDay; d = addDays(d, 1)) {
      k++;
      if (d < from || (to && d > to)) continue;
      out.push({ e, date: d, amount: e.amount / n, category_id: e.category_id, k, n });
    }
  }
  return out;
}

// everything about one month: where it ends, its spendings (as shares per day), its days, totals
function periodInfo(p) {
  const i = data.periods.indexOf(p);
  const next = data.periods[i + 1];
  const end = next ? addDays(next.start_date, -1) : null; // null = still running
  const exps = sharesIn(p.start_date, end);
  // the last day shown: the month's end, or (still running) today, or later if something's dated ahead
  let last = end;
  if (!last) {
    last = today();
    for (const s of exps) if (s.date > last) last = s.date;
    if (last < p.start_date) last = p.start_date;
  }
  const days = daysBetween(p.start_date, last) + 1;
  const total = sum(exps);
  const budget = r2(p.income - p.saved); // what there is to spend
  return { p, i, end, last, exps, days, total, avg: total / days, budget, left: r2(budget - total) };
}

// ── the two balances: "to spend" and savings. plain numbers in their own table: change either whenever you like.
// things you do nudge them, and nothing recomputes them:
//   a spending takes from "to spend" (once that's at zero, from savings); changing or deleting one gives back / takes
//   the difference. a salary adds to both: the part put aside to savings, the rest to "to spend".
// every change is sent as "add this" and worked out on the server, so another device (or an old tab) holding an
// older copy can't put the numbers back. the screen updates straight away, then takes the server's answer ──
let balances = { toSpend: 0, savings: 0 };
const bal = () => ({ ...balances });
function adopt(row) {
  if (row) balances = { toSpend: r2(Number(row.to_spend) || 0), savings: r2(Number(row.savings) || 0) };
  render();
}
async function balanceCall(call) {
  render();
  try {
    adopt(await call());
  } catch (err) {
    toast(`not saved: ${errText(err)}. pull down or reopen to reload.`, true);
    load(true);
  }
}
// a spending (or, below 0, money back)
function spend(amount) {
  let { toSpend, savings } = balances;
  if (amount >= 0) {
    const fromSpend = Math.min(amount, Math.max(0, toSpend));
    toSpend -= fromSpend;
    savings -= amount - fromSpend;
  } else toSpend -= amount;
  balances = { toSpend: r2(toSpend), savings: r2(savings) };
  balanceCall(() => db.nudge(0, 0, amount));
}
// add to either
function nudge(dSpend, dSavings) {
  balances = { toSpend: r2(balances.toSpend + dSpend), savings: r2(balances.savings + dSavings) };
  balanceCall(() => db.nudge(dSpend, dSavings, 0));
}
// set them outright
function setBalances(toSpend, savings) {
  balances = { toSpend: r2(toSpend), savings: r2(savings) };
  balanceCall(() => db.setBalances(balances.toSpend, balances.savings));
}
// accounts from before the balances were stored: start them from what the old rules worked out
function legacyBalances() {
  let s = Number(settings.savingsStart) || 0;
  const n = data.periods.length;
  let left = 0;
  data.periods.forEach((p, k) => {
    left = periodInfo(p).left;
    s += p.saved + (k < n - 1 ? left : Math.min(0, left));
  });
  return { toSpend: Math.max(0, left), savings: r2(s) };
}

// ── toasts ──
let toastTimer = null;
function toast(text, bad = false) {
  const t = $("toast");
  t.textContent = text;
  t.classList.toggle("bad", bad);
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), bad ? 4000 : 2200);
}
const errText = (e) => (e instanceof TypeError ? "no connection." : e.code === "23505" ? "that already exists." : e.message);

// ── screens ──
function render() {
  const logged = !!session;
  const ready = logged && !!data;
  const hasMonths = ready && data.periods.length > 0;
  $("loginScreen").hidden = logged;
  $("loadMsg").hidden = !logged || ready;
  $("loadMsg").textContent = loadError || "loading…";
  $("firstScreen").hidden = !ready || hasMonths;
  $("home").hidden = !hasMonths;
  $("dots").hidden = !hasMonths;
  $("menuBtn").hidden = !ready;
  document.body.classList.toggle("app", hasMonths);
  if (hasMonths) {
    renderMain();
    renderSide();
  }
  if ($("daysDialog").open) renderDays();
}

// page 1: spent (big), to spend (a third of it)
function renderMain() {
  const info = periodInfo(latest());
  $("monthBtn").textContent = monthLabel(info.p);
  const spent = money(info.total);
  $("spentBtn").textContent = spent;
  const { toSpend } = bal();
  if (!editingInline("left")) $("left").textContent = money(toSpend);
  $("left").parentElement.classList.toggle("zero", toSpend <= 0);
  fitBig(spent.length);
}

// ── tap a number to change it, right where it is (enter or tapping away saves, esc puts it back) ──
const editingInline = (id) => !!$(id).querySelector("input");
function inlineEdit(el, value, onSave) {
  if (el.querySelector("input")) return;
  const input = document.createElement("input");
  input.className = "inline";
  input.inputMode = "decimal";
  input.enterKeyHint = "done";
  input.autocomplete = "off";
  input.value = fixed2(value);
  input.style.width = `${Math.max(el.offsetWidth, 140)}px`;
  el.textContent = "";
  el.appendChild(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = parseAmount(input.value);
    el.textContent = ""; // render() writes the number back
    if (save && Number.isFinite(v) && v !== r2(value)) onSave(v);
    else render();
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}
function editable(id, get, onSave) {
  const el = $(id);
  el.addEventListener("click", () => inlineEdit(el, get(), onSave));
  el.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target === el) {
      e.preventDefault();
      inlineEdit(el, get(), onSave);
    }
  });
}
// "to spend" can be changed on either page (page 2 calls it spendings)
const setToSpend = (v) => {
  setBalances(v, bal().savings);
  toast("spendings changed.");
};
editable("left", () => bal().toSpend, setToSpend);
editable("spendings", () => bal().toSpend, setToSpend);
editable("savings", () => bal().savings, (v) => {
  setBalances(bal().toSpend, v);
  toast("savings changed.");
});
// the big number as big as fits: measured at 100px, then scaled to the room there is. (if it can't be measured yet,
// guess each character at ~0.62 of the font size)
function fitBig(chars) {
  const hero = document.querySelector(".hero");
  const w = Math.min(window.innerWidth - 32, 420);
  hero.style.setProperty("--big", "100px");
  const at100 = $("spentBtn").getBoundingClientRect().width;
  const size = Math.max(40, Math.min(112, at100 ? (w * 100) / at100 : w / (Math.max(chars, 4) * 0.62)));
  hero.style.setProperty("--big", `${Math.floor(size)}px`);
}
window.addEventListener("resize", () => data && data.periods.length && renderMain());
// Inter swaps in once it has loaded, and its widths differ from the fallback's: fit again then
document.fonts?.ready.then(() => data && data.periods.length && renderMain());

// ── page 2: the pie ──
// categorical hues in a fixed order, one per category (by when it was made), so a category keeps its colour from
// month to month. light and dark steps of the same eight hues; past eight, categories fold into "other"
const PIE_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const PIE_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
const catColour = (id) => {
  const k = data.categories.findIndex((c) => c.id === id);
  const pal = (THEMES[settings.theme] || THEMES.dark).scheme === "dark" ? PIE_DARK : PIE_LIGHT;
  return k > -1 && k < pal.length ? pal[k] : "var(--muted)";
};
// which slice a spending falls in: its category, or "" = other (uncategorized, or past eight)
const sliceKey = (cid) => {
  const k = cid ? data.categories.findIndex((c) => c.id === cid) : -1;
  return k > -1 && k < PIE_DARK.length ? cid : "";
};
function pieSlices(exps) {
  const by = new Map();
  for (const e of exps) {
    const key = sliceKey(e.category_id);
    by.set(key, r2((by.get(key) || 0) + e.amount));
  }
  return [...by.entries()]
    .map(([key, v]) => ({ key, v, name: key ? catById(key).name : "other", colour: key ? catColour(key) : "var(--muted)" }))
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : b.v - a.v)); // biggest first, other last
}

function renderSide() {
  const info = periodInfo(latest());
  $("month2").textContent = monthLabel(info.p);
  const slices = pieSlices(info.exps);
  if (picked !== null && !slices.some((s) => s.key === picked)) picked = null;

  // the ring: one stroke per category, a 2px gap between them
  const R = 70, C = 2 * Math.PI * R, GAP = slices.length > 1 ? 2 : 0;
  let at = 0, rings = `<circle class="track" cx="100" cy="100" r="${R}" />`;
  for (const s of slices) {
    const len = (s.v / info.total) * C;
    rings += `<circle class="${s.key === picked ? "on" : ""}" data-key="${esc(s.key)}" cx="100" cy="100" r="${R}" stroke="${s.colour}" stroke-dasharray="${Math.max(0, len - GAP)} ${C}" stroke-dashoffset="${-at}"><title>${esc(s.name)}: ${esc(money(s.v))}</title></circle>`;
    at += len;
  }
  $("pie").innerHTML = info.total ? rings : `<circle class="track" cx="100" cy="100" r="${R}" />`;
  $("pie").parentElement.classList.toggle("picked", picked !== null);

  // the middle: the month's total, or the tapped slice
  const sel = slices.find((s) => s.key === picked);
  $("pieMid").innerHTML = sel
    ? `<span class="label">${esc(sel.name)}</span><span>${esc(money(sel.v))}</span><span class="label">${Math.round((sel.v / info.total) * 100)}%</span>`
    : `<span class="label">spent</span><span>${esc(money(info.total))}</span>`;

  $("legend").innerHTML = slices.length
    ? slices
        .map(
          (s) => `<button class="lg-row${s.key === picked ? " on" : ""}${s.key ? "" : " other"}" data-key="${esc(s.key)}">
            <i style="background:${s.colour}"></i><span class="nm">${esc(s.name)}</span>
            <span class="pct">${Math.round((s.v / info.total) * 100)}%</span><span>${esc(money(s.v))}</span></button>${s.key === picked ? catDrop(info.exps, s.key) : ""}`
        )
        .join("")
    : `<div class="none muted">nothing spent yet this month.</div>`;

  const { toSpend, savings } = bal();
  if (!editingInline("spendings")) $("spendings").textContent = money(toSpend);
  $("spendings").classList.toggle("danger", toSpend < 0);
  if (!editingInline("savings")) $("savings").textContent = money(savings);
  $("savings").classList.toggle("danger", savings < 0);
}
// under a tapped category: its spendings this month, newest first. one over several days shows once, with the part
// of it that falls in this month
function catDrop(exps, key) {
  const by = new Map();
  for (const s of exps) if (sliceKey(s.category_id) === key) by.set(s.e, (by.get(s.e) || 0) + s.amount);
  const rows = [...by.entries()]
    .sort((a, b) => (a[0].date !== b[0].date ? (a[0].date < b[0].date ? 1 : -1) : a[0].created_at < b[0].created_at ? 1 : -1))
    .map(([e, v]) => {
      const when = e.end_date ? `${md(e.date)} → ${md(e.end_date)}` : md(e.date);
      const meta = [e.location, r2(v) !== e.amount ? `of ${money(e.amount)}` : ""].filter(Boolean).join(" · ");
      return `<button class="ex" data-id="${esc(e.id)}"><span class="ex-name"><span class="ex-d">${esc(when)}</span>${esc(exLabel(e).main)}</span><span class="ex-val">${esc(money(v))}</span>${meta ? `<span class="ex-meta">${esc(meta)}</span>` : ""}</button>`;
    })
    .join("");
  return `<div class="lg-drop">${rows}</div>`;
}
const pickSlice = (key) => {
  picked = picked === key ? null : key;
  renderSide();
};
$("pie").onclick = (e) => {
  const c = e.target.closest("circle[data-key]");
  if (c) pickSlice(c.dataset.key);
};
$("legend").onclick = (e) => {
  const x = e.target.closest(".ex");
  if (x) return openExpense(data.expenses.find((y) => y.id === x.dataset.id));
  const b = e.target.closest(".lg-row");
  if (b) pickSlice(b.dataset.key);
};
$("pieMid").onclick = () => {
  picked = null;
  renderSide();
};

// ── the two pages: swipe, dots, arrow keys ──
function goPage(n, smooth = true) {
  const box = $("home");
  box.scrollTo({ left: n * box.clientWidth, behavior: smooth ? "smooth" : "auto" });
  page = n;
  markDots();
}
function markDots() {
  [...$("dots").children].forEach((b, k) => b.classList.toggle("on", k === page));
}
$("home").addEventListener("scroll", () => {
  const box = $("home");
  const n = Math.round(box.scrollLeft / Math.max(1, box.clientWidth));
  if (n !== page) {
    page = n;
    markDots();
  }
});
$("dots").onclick = (e) => {
  const k = [...$("dots").children].indexOf(e.target.closest("button"));
  if (k > -1) goPage(k);
};
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || $("home").hidden || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  if (e.key === "ArrowLeft") goPage(0);
  if (e.key === "ArrowRight") goPage(1);
});
markDots();

// ── dialogs ──
function openDlg(d) {
  if (!d.open) d.showModal();
}
// yes / no
let askYes = null;
function ask(html, onYes) {
  $("askText").innerHTML = html;
  askYes = onYes;
  openDlg($("askDialog"));
}
$("askYes").onclick = () => {
  $("askDialog").close();
  const f = askYes;
  askYes = null;
  if (f) f();
};
$("askNo").onclick = () => $("askDialog").close();

// ── the days of a month: what went out each day, and what on ──
function openDays(p) {
  dayView = p;
  renderDays();
  openDlg($("daysDialog"));
  $("dyList").scrollTop = 0;
}
function renderDays() {
  if (!data.periods.includes(dayView)) dayView = latest();
  if (!dayView) return $("daysDialog").close();
  const { p, i, last, exps, total, avg } = periodInfo(dayView);
  $("dyMonth").textContent = monthLabel(p);
  $("dyPrev").disabled = i === 0;
  $("dyNext").disabled = i === data.periods.length - 1;
  $("dyTotal").textContent = `${fmtDay(p.start_date)} → ${last === today() ? "today" : fmtDay(last)} · ${money(total)} · ${money(avg)} a day`;
  const perDay = {};
  for (const s of exps) (perDay[s.date] = perDay[s.date] || []).push(s);
  const now = today();
  let html = "";
  // newest day first
  for (let d = last; d >= p.start_date; d = addDays(d, -1)) {
    const list = perDay[d] || [];
    const v = sum(list);
    const rows = list
      .map((s) => {
        const l = exLabel(s.e);
        // details: category · where · (over several days) which day of them, and the whole amount
        const meta = [l.extra, s.n > 1 ? `${s.k}/${s.n} of ${money(s.e.amount)}` : ""].filter(Boolean).join(" · ");
        return `<button class="ex" data-id="${esc(s.e.id)}"><span class="ex-name">${esc(l.main)}</span><span class="ex-val">${esc(money(s.amount))}</span>${meta ? `<span class="ex-meta">${esc(meta)}</span>` : ""}</button>`;
      })
      .join("");
    html += `<div class="day${v ? "" : " zero"}${d === now ? " today" : ""}">
      <div class="day-head"><span class="dn">${md(d)}</span><span class="lead"></span><span class="dv">${v ? esc(money(v)) : "–"}</span></div>
      ${rows ? `<div class="day-list">${rows}</div>` : ""}
    </div>`;
  }
  $("dyList").innerHTML = html || `<div class="none muted">no days yet.</div>`;
}
$("dyList").onclick = (e) => {
  const b = e.target.closest(".ex");
  if (b) openExpense(data.expenses.find((x) => x.id === b.dataset.id));
};
$("dyPrev").onclick = () => {
  dayView = data.periods[data.periods.indexOf(dayView) - 1] || dayView;
  renderDays();
};
$("dyNext").onclick = () => {
  dayView = data.periods[data.periods.indexOf(dayView) + 1] || dayView;
  renderDays();
};
$("dyClose").onclick = () => $("daysDialog").close();
$("monthBtn").onclick = () => openDays(latest());

// ── a spending ──
// adding one: five steps, one at a time (like a salary): A: its name → calendar: the day, or the first and last of
// several (tap one day, then another) → €: the value → label: the category → pin: where (optional).
// changing one: the same five in one column, each changed in place. the day(s) and the category show what they are;
// tap them for the calendar / the categories
let editing = null; // the spending being changed (null = a new one)
let pickedCat = null;
const ex = { step: 0, month: "", from: null, to: null };
const EX_LAST = 4;
const exSteps = () => [...document.querySelectorAll("#expenseDialog .step")];

function openExpense(e) {
  editing = e || null;
  $("expenseForm").classList.toggle("edit", !!e);
  $("exName").value = e ? e.name : "";
  $("exValue").value = e ? fixed2(e.amount) : "";
  $("exLoc").value = e ? e.location : "";
  $("exCur").textContent = curSymbol();
  ex.from = e ? e.date : today();
  ex.to = e && e.end_date ? e.end_date : null;
  ex.month = ex.from.slice(0, 7);
  pickedCat = e ? e.category_id : null;
  $("exDelete").hidden = !e;
  $("exNewCat").hidden = true;
  renderExCal();
  renderExCats();
  if (e) {
    $("exMsg").textContent = "";
    for (const s of exSteps()) {
      s.hidden = false;
      s.classList.remove("open", "out");
    }
    $("exBackIc").setAttribute("href", "#i-exit");
    $("exNextIc").setAttribute("href", "#i-check");
    $("exNext").setAttribute("aria-label", "Save");
  } else exStep(0, false);
  openDlg($("expenseDialog"));
  if (!e) $("exName").focus();
}

// adding: one step at a time, fading from one to the next
let exTimer = null;
function exStep(n, fade = true) {
  ex.step = n;
  $("exMsg").textContent = "";
  $("exBackIc").setAttribute("href", n === 0 ? "#i-exit" : "#i-left");
  $("exNextIc").setAttribute("href", n === EX_LAST ? "#i-check" : "#i-arrow");
  $("exNext").setAttribute("aria-label", n === EX_LAST ? "Save" : "Next");
  const steps = exSteps();
  const show = () => {
    for (const s of steps) {
      s.hidden = Number(s.dataset.step) !== n;
      s.classList.remove("out");
    }
    const focus = { 0: "exName", 2: "exValue", 4: "exLoc" }[n];
    if (focus) $(focus).focus();
  };
  clearTimeout(exTimer);
  const current = steps.find((s) => !s.hidden);
  if (!fade || !current || !FADE) return show();
  current.classList.add("out");
  exTimer = setTimeout(show, FADE);
}

// changing: tap the day(s) or the category to open (or close) its picker
$("exDateShow").onclick = () => $("exDateShow").closest(".step").classList.toggle("open");
$("exCatShow").onclick = () => $("exCatShow").closest(".step").classList.toggle("open");

// the calendar: a whole month, monday first. tap a day: that day. tap a later one: from the first to it. tap again:
// start over from that day
function renderExCal() {
  const ym = ex.month;
  $("exMonth").textContent = `${ym.slice(5, 7)}/${ym.slice(2, 4)}`;
  $("exWk").innerHTML = WEEKDAYS.map((w) => `<span>${w[0]}</span>`).join("");
  const f = firstOf(ym);
  const lastOfMonth = addDays(firstOf(addMonths(ym, 1)), -1);
  const a = addDays(f, -weekday(f));
  const b = addDays(lastOfMonth, 6 - weekday(lastOfMonth));
  const first = data.periods.length ? data.periods[0].start_date : "";
  const now = today();
  const to = ex.to || ex.from;
  let html = "";
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const cls = [
      (d === ex.from || d === ex.to) && "on",
      ex.to && d > ex.from && d < ex.to && "in",
      d === now && "today",
      d.slice(0, 7) !== ym && "before",
    ].filter(Boolean).join(" ");
    html += `<button type="button" class="${cls}" data-day="${d}" ${d < first ? "disabled" : ""} aria-label="${esc(fmtDay(d))}"><span class="dn">${dayNum(d)}</span></button>`;
  }
  $("exCal").innerHTML = html;
  const n = ex.from ? daysBetween(ex.from, to) + 1 : 0;
  $("exDateHint").textContent = !ex.from ? "tap a day, or two for several." : n > 1 ? `${fmtDay(ex.from)} → ${fmtDay(to)} · ${n} days` : `${fmtDay(ex.from)} · tap another day for several`;
  $("exDateShow").textContent = !ex.from ? "–" : n > 1 ? `${md(ex.from)} → ${md(to)}` : md(ex.from);
}
$("exCal").onclick = (e) => {
  const b = e.target.closest("button[data-day]");
  if (!b || b.disabled) return;
  const d = b.dataset.day;
  if (!ex.from || ex.to || d < ex.from) {
    ex.from = d;
    ex.to = null;
  } else if (d > ex.from) ex.to = d;
  $("exMsg").textContent = "";
  renderExCal();
};
$("exPrevM").onclick = () => {
  ex.month = addMonths(ex.month, -1);
  renderExCal();
};
$("exNextM").onclick = () => {
  ex.month = addMonths(ex.month, 1);
  renderExCal();
};

// the categories, and + for a new one
function renderExCats() {
  $("exCats").innerHTML =
    data.categories.map((c) => `<button type="button" class="chip${c.id === pickedCat ? " on" : ""}" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join("") +
    `<button type="button" class="chip add" data-new="1" aria-label="New category"><svg class="ic"><use href="#i-plus" /></svg></button>`;
  const c = pickedCat && catById(pickedCat);
  $("exCatShow").textContent = c ? c.name : "–";
}
$("exCats").onclick = (e) => {
  const b = e.target.closest(".chip");
  if (!b) return;
  if (b.dataset.new) {
    $("exNewCat").hidden = false;
    $("exNewCatName").value = "";
    $("exNewCatName").focus();
    return;
  }
  pickedCat = b.dataset.id;
  $("exMsg").textContent = "";
  renderExCats();
};
async function addCategory(name) {
  name = name.trim().replace(/\s+/g, " ");
  if (!name) return null;
  const same = data.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (same) return same;
  const row = await db.insert("categories", { name });
  data.categories.push(row);
  return row;
}
async function newCatFromExpense() {
  try {
    const c = await addCategory($("exNewCatName").value);
    if (!c) return;
    pickedCat = c.id;
    $("exNewCat").hidden = true;
    renderExCats();
  } catch (e) {
    $("exMsg").textContent = errText(e);
  }
}
$("exNewCatOk").onclick = newCatFromExpense;
$("exNewCatName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    newCatFromExpense();
  }
});

// what's wrong with a step ("" = nothing)
const clean = (s) => s.trim().replace(/\s+/g, " ");
function checkStep(k) {
  if (k === 0 && !clean($("exName").value)) return "give it a name.";
  if (k === 1) {
    if (!ex.from) return "tap the day.";
    if (!periodFor(ex.from)) return `that's before your first salary (${fmtDay(data.periods[0].start_date)}).`;
    if (ex.to && daysBetween(ex.from, ex.to) > 92) return "three months at most.";
  }
  if (k === 2 && !(parseAmount($("exValue").value) > 0)) return "the value should be a number above 0.";
  if (k === 3 && !(pickedCat && catById(pickedCat))) return "pick a category.";
  return "";
}

$("expenseForm").onsubmit = async (ev) => {
  ev.preventDefault();
  if (busy) return;
  const msg = (t) => ($("exMsg").textContent = t);
  // adding: on to the next step
  if (!editing && ex.step < EX_LAST) {
    const bad = checkStep(ex.step);
    return bad ? msg(bad) : exStep(ex.step + 1);
  }
  for (let k = 0; k <= EX_LAST; k++) {
    const bad = checkStep(k);
    if (bad) return msg(bad);
  }
  const amount = parseAmount($("exValue").value);
  const row = {
    name: clean($("exName").value),
    amount,
    date: ex.from,
    end_date: ex.to && ex.to !== ex.from ? ex.to : null,
    category_id: pickedCat,
    location: clean($("exLoc").value) || null,
  };
  busy = true;
  msg("saving…");
  try {
    const before = editing ? editing.amount : 0;
    if (editing) Object.assign(editing, normExpense(await db.update("expenses", editing.id, row)));
    else data.expenses.push(normExpense(await db.insert("expenses", row)));
    sortExpenses();
    if (amount !== before) spend(r2(amount - before));
    $("expenseDialog").close();
    toast(editing ? "saved." : `${money(amount)} spent.`);
    render();
  } catch (e) {
    msg(/end_date/.test(e.message) ? "run the latest supabase/schema.sql first." : errText(e));
  } finally {
    busy = false;
  }
};
$("exBack").onclick = () => (editing || ex.step === 0 ? $("expenseDialog").close() : exStep(ex.step - 1));
$("exDelete").onclick = () => {
  const e = editing;
  ask(`delete <b>${esc(exLabel(e).main)}</b> (${esc(money(e.amount))})?`, async () => {
    try {
      await db.remove("expenses", e.id);
      data.expenses = data.expenses.filter((x) => x !== e);
      $("expenseDialog").close();
      spend(-e.amount);
      toast(`deleted. ${money(e.amount)} back to spend.`);
    } catch (err) {
      $("exMsg").textContent = errText(err);
    }
  });
};
$("spentBtn").onclick = () => openExpense(null);

// ── a salary, in three steps, each just an icon: wallet: the salary → piggy bank: the % of it saved (starts from the
// default in settings) → calendar: which month it's for, and the day it came in, picked from the three weeks around
// the turn of the month (november's salary can come in at the end of october). adding one starts a new month ──
let editingMonth = null;
const mo = { step: 0, month: "", day: null };
const firstOf = (ym) => `${ym}-01`;
const addMonths = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}`;
};
// the days you can pick: the week the month starts in, and the week either side (monday to sunday, 21 days)
const dayRange = (ym) => {
  const f = firstOf(ym);
  const start = addDays(f, -weekday(f) - 7);
  return [start, addDays(start, 20)];
};
const savePct = () => Math.min(100, Math.max(0, Number(settings.savePct) || 0));
const monthOf = (p) => (p.month || addDays(p.start_date, 14)).slice(0, 7);


// a new salary (once in, a salary can only be looked at or deleted: see viewSalary)
function openMonth() {
  editingMonth = null;
  const ym = latest() ? addMonths(monthOf(latest()), 1) : addDays(today(), 14).slice(0, 7);
  mo.month = ym;
  const [a, b] = dayRange(ym);
  mo.day = today() >= a && today() <= b ? today() : null;
  $("moIncome").value = "";
  $("moPct").value = String(savePct());
  goStep(0, false);
  openDlg($("monthDialog"));
  $("moIncome").focus();
}

// one step at a time: the one showing fades out, the next fades in
let stepTimer = null;
const FADE = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 160;
function goStep(n, fade = true) {
  mo.step = n;
  $("moMsg").textContent = "";
  $("moBackIc").setAttribute("href", n === 0 ? "#i-exit" : "#i-left");
  $("moNextIc").setAttribute("href", n === 2 ? "#i-check" : "#i-arrow");
  $("moNext").setAttribute("aria-label", n === 2 ? "Save" : "Next");
  const steps = [...document.querySelectorAll("#monthDialog .step")];
  const show = () => {
    for (const s of steps) {
      s.hidden = Number(s.dataset.step) !== n;
      s.classList.remove("out");
    }
    if (n === 0) $("moIncome").focus();
    if (n === 1) {
      fitPct();
      showSplit();
      $("moPct").focus();
      $("moPct").select();
    }
    if (n === 2) renderMoCal();
  };
  clearTimeout(stepTimer);
  const current = steps.find((s) => !s.hidden);
  if (!fade || !current || !FADE) return show();
  current.classList.add("out");
  stepTimer = setTimeout(show, FADE);
}
const readPct = () => {
  const s = $("moPct").value.replace(",", ".").replace(/[^\d.]/g, "");
  return s === "" ? 0 : Number(s);
};
// the % box is as wide as its number (tabular figures: each digit one ch wide), so the number stays in the middle
const fitPct = () => ($("moPct").style.width = `${Math.max(1, ($("moPct").value || $("moPct").placeholder).length)}ch`);
// under the %: what it puts aside, and what's left to spend
function showSplit() {
  const income = parseAmount($("moIncome").value), pct = readPct();
  if (!(income > 0) || !(pct >= 0 && pct <= 100)) return ($("moSplit").innerHTML = "");
  const saved = r2((income * pct) / 100);
  $("moSplit").innerHTML = `<span><svg class="ic"><use href="#i-piggy" /></svg>${esc(money(saved))}</span><span><b class="cur">${esc(curSymbol())}</b>${esc(money(income - saved))}</span>`;
}
$("moPct").addEventListener("input", () => {
  fitPct();
  showSplit();
});

// step 3: ‹ 12/26 › and three weeks of days around the start of that month; tap the day it came in
function renderMoCal() {
  const ym = mo.month;
  $("moMonth").textContent = `${ym.slice(5, 7)}/${ym.slice(2, 4)}`;
  const [a, b] = dayRange(ym);
  if (mo.day && (mo.day < a || mo.day > b) && !(editingMonth && mo.day === editingMonth.start_date && monthOf(editingMonth) === ym)) mo.day = null;
  const now = today();
  let html = "";
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const first = dayNum(d) === 1;
    const taken = data.periods.some((x) => x.start_date === d && x !== editingMonth);
    const cls = [d === mo.day && "on", d === now && "today", d.slice(0, 7) !== ym && "before", first && "first"].filter(Boolean).join(" ");
    html += `<button type="button" class="${cls}" data-day="${d}" ${taken ? "disabled" : ""} aria-label="${esc(fmtDay(d))}"><span class="dn">${dayNum(d)}</span></button>`;
  }
  $("moCal").innerHTML = html;
}
$("moCal").onclick = (e) => {
  const b = e.target.closest("button[data-day]");
  if (!b || b.disabled) return;
  mo.day = b.dataset.day;
  renderMoCal();
};
$("moPrevM").onclick = () => {
  mo.month = addMonths(mo.month, -1);
  renderMoCal();
};
$("moNextM").onclick = () => {
  mo.month = addMonths(mo.month, 1);
  renderMoCal();
};

$("moBack").onclick = () => (mo.step === 0 ? $("monthDialog").close() : goStep(mo.step - 1));
$("monthForm").onsubmit = async (ev) => {
  ev.preventDefault();
  if (busy) return;
  const msg = (t) => ($("moMsg").textContent = t);
  const income = parseAmount($("moIncome").value);
  if (mo.step === 0) {
    if (!(income > 0)) return msg("how much was it?");
    return goStep(1);
  }
  const pct = readPct();
  if (mo.step === 1) {
    if (!(pct >= 0 && pct <= 100)) return msg("between 0 and 100%.");
    return goStep(2);
  }
  if (!mo.day) return msg("tap the day it came in.");
  if (data.periods.some((x) => x.start_date === mo.day && x !== editingMonth)) return msg("another salary came in that day.");
  const saved = r2((income * pct) / 100);
  busy = true;
  msg("saving…");
  try {
    const row = { start_date: mo.day, income, saved, month: firstOf(mo.month) };
    const old = editingMonth ? { spend: editingMonth.income - editingMonth.saved, saved: editingMonth.saved } : { spend: 0, saved: 0 };
    if (editingMonth) Object.assign(editingMonth, normPeriod(await db.update("periods", editingMonth.id, row)));
    else data.periods.push(normPeriod(await db.insert("periods", row)));
    sortPeriods();
    $("monthDialog").close();
    nudge(r2(income - saved - old.spend), r2(saved - old.saved));
    toast(`${mo.month.slice(5, 7)}/${mo.month.slice(2, 4)}: +${money(income - saved)} to spend, +${money(saved)} to savings.`);
    if ($("salariesDialog").open) renderSalaries();
  } catch (e) {
    msg(/month|saved/.test(e.message) && /column/.test(e.message) ? "run the latest supabase/schema.sql first (see README)." : errText(e));
  } finally {
    busy = false;
  }
};
$("firstStart").onclick = () => openMonth();

// ── all salaries (from the menu): newest first, each a date and a value. a salary can't be changed once it's in,
// only looked at (salary · put aside · to spend) and deleted ──
function renderSalaries() {
  $("salList").innerHTML = data.periods.length
    ? [...data.periods]
        .reverse()
        .map((p) => `<button class="sal-row" data-id="${esc(p.id)}"><span class="sal-d">${esc(fmtDay(p.start_date))}</span><span class="sal-v">${esc(money(p.income))}</span></button>`)
        .join("")
    : `<div class="none muted">no salaries yet.</div>`;
}
function openSalaries() {
  renderSalaries();
  openDlg($("salariesDialog"));
}
$("salList").onclick = (e) => {
  const b = e.target.closest(".sal-row");
  if (b) viewSalary(data.periods.find((p) => p.id === b.dataset.id));
};
$("salAdd").onclick = () => openMonth();
$("salClose").onclick = () => $("salariesDialog").close();

// the currency's own symbol (€ for euros), used as the icon for what's left to spend
function curSymbol() {
  try {
    const part = new Intl.NumberFormat(undefined, { style: "currency", currency: settings.currency }).formatToParts(0).find((x) => x.type === "currency");
    return part ? part.value : settings.currency;
  } catch {
    return settings.currency;
  }
}
let viewing = null;
function viewSalary(p) {
  viewing = p;
  $("svDate").textContent = fmtDay(p.start_date);
  $("svIncome").textContent = money(p.income);
  $("svSaved").textContent = money(p.saved);
  $("svSpend").textContent = money(p.income - p.saved);
  $("svCur").textContent = curSymbol();
  $("svMsg").textContent = "";
  openDlg($("salViewDialog"));
}
$("svClose").onclick = () => $("salViewDialog").close();
$("svDelete").onclick = () => {
  const p = viewing;
  const first = data.periods.indexOf(p) === 0;
  ask(
    `<span class="ask-head"><svg class="ic"><use href="#i-warn" /></svg><b>delete this salary?</b></span>its month goes with it. spendings and savings stay as they are (change them yourself if you need to). its spendings aren't deleted: ${
      first && data.periods.length > 1 ? "they'll sit before your first month (out of view) until you add an earlier one." : first ? "they stay, ready for when you add a salary again." : "they join the month before."
    }`,
    async () => {
      try {
        await db.remove("periods", p.id);
        data.periods = data.periods.filter((x) => x !== p);
        $("salViewDialog").close();
        render();
        toast("salary deleted.");
        if ($("salariesDialog").open) renderSalaries();
      } catch (e) {
        $("svMsg").textContent = errText(e);
      }
    }
  );
};

// ── categories ──
function renderCatList() {
  const counts = {};
  for (const e of data.expenses) if (e.category_id) counts[e.category_id] = (counts[e.category_id] || 0) + 1;
  $("catList").innerHTML = data.categories.length
    ? data.categories
        .map(
          (c) => `<div class="cat-line" data-id="${esc(c.id)}">
          <input value="${esc(c.name)}" maxlength="40" autocomplete="off" enterkeyhint="done" aria-label="Category name" />
          <span class="muted small" title="spendings">${counts[c.id] || 0}</span>
          <button class="danger" aria-label="Delete ${esc(c.name)}"><svg class="ic"><use href="#i-trash" /></svg></button>
        </div>`
        )
        .join("")
    : `<div class="none muted">no categories yet.</div>`;
}
function openCats() {
  $("catMsg").textContent = "";
  $("catAddName").value = "";
  renderCatList();
  openDlg($("catsDialog"));
}
// rename: when the name box is left (or enter)
$("catList").addEventListener("change", async (e) => {
  const input = e.target.closest("input");
  if (!input) return;
  const c = catById(input.closest(".cat-line").dataset.id);
  const name = input.value.trim().replace(/\s+/g, " ");
  if (!name || name === c.name) return (input.value = c.name);
  try {
    const saved = await db.update("categories", c.id, { name });
    c.name = saved.name;
    $("catMsg").textContent = "";
    toast("renamed.");
    render();
  } catch (err) {
    input.value = c.name;
    $("catMsg").textContent = err.code === "23505" ? "that category already exists." : errText(err);
  }
});
$("catList").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.tagName === "INPUT") e.target.blur();
});
$("catList").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const c = catById(b.closest(".cat-line").dataset.id);
  const n = data.expenses.filter((x) => x.category_id === c.id).length;
  ask(`delete <b>${esc(c.name)}</b>?${n ? ` its ${n} spending${n === 1 ? "" : "s"} stay, uncategorized.` : ""}`, async () => {
    try {
      await db.remove("categories", c.id);
      data.categories = data.categories.filter((x) => x !== c);
      for (const x of data.expenses) if (x.category_id === c.id) x.category_id = null;
      renderCatList();
      render();
      toast("category deleted.");
    } catch (err) {
      $("catMsg").textContent = errText(err);
    }
  });
});
$("catAddForm").onsubmit = async (e) => {
  e.preventDefault();
  const name = $("catAddName").value.trim();
  if (!name) return;
  if (data.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return ($("catMsg").textContent = "that category already exists.");
  try {
    await addCategory(name);
    $("catAddName").value = "";
    $("catMsg").textContent = "";
    renderCatList();
    render();
  } catch (err) {
    $("catMsg").textContent = errText(err);
  }
};
$("catsClose").onclick = () => $("catsDialog").close();

// ── menu ──
// opening: the screen fades back and the icons drop in one after another. closing plays it backwards
let menuTimer = null;
function openMenu() {
  const d = $("menuDialog");
  clearTimeout(menuTimer);
  d.classList.remove("closing");
  $("mSalaries").hidden = !data || !data.periods.length;
  $("mAccount").textContent = session ? session.user.email : "";
  document.body.classList.add("menu-open");
  openDlg(d);
}
function closeMenu(then) {
  const d = $("menuDialog");
  if (!d.open) return then && then();
  document.body.classList.remove("menu-open");
  d.classList.add("closing");
  clearTimeout(menuTimer);
  const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
  menuTimer = setTimeout(() => {
    d.close();
    d.classList.remove("closing");
    if (then) then();
  }, quick ? 0 : 230);
}
$("menuBtn").onclick = openMenu;
$("menuClose").onclick = () => closeMenu();
$("menuDialog").addEventListener("cancel", (e) => {
  e.preventDefault(); // esc: close with the animation
  closeMenu();
});
// tapping anywhere that isn't an icon closes it
$("menuDialog").addEventListener("click", (e) => {
  if (!e.target.closest("button")) closeMenu();
});
const fromMenu = (fn) => () => closeMenu(fn);
$("mSalaries").onclick = fromMenu(openSalaries);
$("mCats").onclick = fromMenu(openCats);
$("mSettings").onclick = fromMenu(openSettings);
$("mLogout").onclick = fromMenu(() =>
  ask("log out? your data stays in the cloud.", () => {
    cloudLogout();
    logOutLocal();
  })
);

// ── settings: colours and currency ──
function openSettings() {
  $("themeList").innerHTML = Object.keys(THEMES)
    .map((t) => `<button class="chip swatch${settings.theme === t ? " on" : ""}" data-theme="${t}"><i style="background:${THEMES[t].bg};border-color:${THEMES[t].fg}"></i>${t}</button>`)
    .join("");
  if (document.activeElement !== $("setPct")) $("setPct").value = savePct() || "";
  $("currencyList").innerHTML = CURRENCIES.map((c) => `<button class="chip${settings.currency === c ? " on" : ""}" data-cur="${c}">${c}</button>`).join("");
  openDlg($("settingsDialog"));
}
function saveSettings() {
  moneyFmt = null;
  applyTheme(settings.theme);
  render();
  db.saveSettings(settings).catch((e) => toast(`settings not saved: ${errText(e)}`, true));
}
$("themeList").onclick = (e) => {
  const b = e.target.closest("[data-theme]");
  if (!b) return;
  settings.theme = b.dataset.theme;
  saveSettings();
  openSettings();
};
$("currencyList").onclick = (e) => {
  const b = e.target.closest("[data-cur]");
  if (!b) return;
  settings.currency = b.dataset.cur;
  saveSettings();
  openSettings();
};
$("settingsClose").onclick = () => $("settingsDialog").close();
// the default part of a salary that goes to savings, in %
$("setPct").addEventListener("change", () => {
  const v = Math.round(Number($("setPct").value.replace(/[^\d.]/g, "")) || 0);
  settings.savePct = Math.min(100, Math.max(0, v));
  $("setPct").value = settings.savePct || "";
  saveSettings();
  toast(`${settings.savePct}% put aside by default.`);
});
$("setPct").addEventListener("keydown", (e) => e.key === "Enter" && $("setPct").blur());

// ── login ──
let registerMode = false;
const loginMsg = (text, bad = false) => {
  $("loginMsg").textContent = text;
  $("loginMsg").classList.toggle("bad", bad);
};
function setRegisterMode(on) {
  registerMode = on;
  $("loginRepeatField").hidden = !on;
  $("loginRepeat").value = "";
  $("loginPassword").setAttribute("autocomplete", on ? "new-password" : "current-password");
  $("loginGo").setAttribute("aria-label", on ? "Register" : "Log in");
  $("loginMode").textContent = on ? "have an account?" : "new?";
  loginMsg("");
}
$("loginMode").onclick = () => setRegisterMode(!registerMode);
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  if (!cloudConfigured()) return;
  const email = $("loginEmail").value.trim();
  const password = $("loginPassword").value;
  if (!email || !password) return loginMsg("email and password, please.", true);
  if (registerMode) {
    if (password.length < 6) return loginMsg("password: at least 6 characters.", true);
    if (password !== $("loginRepeat").value) return loginMsg("the two passwords don't match.", true);
    loginMsg("sending…");
    try {
      const r = await cloudRegister(email, password);
      setRegisterMode(false);
      $("loginPassword").value = "";
      if (r === "exists") return loginMsg("that email already has an account: log in.", true);
      if (r === "in") return load();
      loginMsg(`check ${email} for a link to confirm your account.`);
    } catch (err) {
      loginMsg(err instanceof TypeError ? "no connection." : err.message.toLowerCase(), true);
    }
    return;
  }
  loginMsg("logging in…");
  try {
    await cloudLogin(email, password);
    $("loginPassword").value = "";
    loginMsg("");
    load();
  } catch (err) {
    loginMsg(err instanceof TypeError ? "no connection." : /invalid/i.test(err.message) ? "wrong email or password." : err.message.toLowerCase(), true);
  }
};

function logOutLocal() {
  data = null;
  picked = null;
  settings = { ...DEFAULT_SETTINGS };
  balances = { toSpend: 0, savings: 0 };
  document.body.classList.remove("menu-open");
  moneyFmt = null;
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  render();
}
onSessionLost = () => {
  logOutLocal();
  loginMsg("you were logged out. log in again.", true);
};

// ── loading: everything comes down from the cloud ──
let loading = false;
async function load(quiet = false) {
  if (!session || loading) return;
  loading = true;
  if (!quiet) {
    loadError = "";
    render();
  }
  try {
    const d = await db.loadAll();
    if (!session) return;
    // something open (a form half filled): don't swap the data out from under it
    if (quiet && document.querySelector("dialog[open]")) return;
    data = normalize(d);
    settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
    if (!CURRENCIES.includes(settings.currency)) settings.currency = DEFAULT_SETTINGS.currency;
    moneyFmt = null;
    applyTheme(settings.theme);
    if (d.balances) adopt(d.balances);
    else {
      const start = settings.toSpend !== undefined && settings.savings !== undefined ? { toSpend: Number(settings.toSpend) || 0, savings: Number(settings.savings) || 0 } : legacyBalances();
      balances = { toSpend: r2(start.toSpend), savings: r2(start.savings) };
      db.setBalances(balances.toSpend, balances.savings).catch((err) => toast(`balances not saved: ${errText(err)}`, true));
    }
    if ("toSpend" in settings || "savings" in settings) {
      delete settings.toSpend;
      delete settings.savings;
      db.saveSettings(settings).catch(() => {});
    }
    loadError = "";
  } catch (e) {
    if (!data) loadError = e instanceof TypeError ? "no connection." : `couldn't load: ${e.message}`;
    else if (!quiet) toast(errText(e), true);
  } finally {
    loading = false;
    render();
  }
}
// coming back to the app (or the connection coming back): fetch the latest, in case another device changed things
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && session) load(!!data);
});
window.addEventListener("online", () => session && load(!!data));

// ── start ──
(function start() {
  if (!cloudConfigured()) {
    loginMsg("supabase isn't set up yet: fill in SB_URL and SB_KEY in src/cloud.js (see README).", true);
    $("loginGo").disabled = true;
    render();
    return;
  }
  const back = confirmReturn();
  if (back) loginMsg(back.text, back.bad);
  render();
  load();
})();
