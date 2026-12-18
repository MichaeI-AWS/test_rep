/* Ebola dashboard — reads window.EBOLA (written by export_for_web.py). */
(function () {
  "use strict";

  const D = window.EBOLA;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const MAIN = D.mainCountries;
  const COLOR = { Guinea: "var(--s1)", Liberia: "var(--s2)", "Sierra Leone": "var(--s3)" };

  const state = { metric: "cases", mode: "raw" };

  // ---------- Formatting ----------
  const fmtInt = new Intl.NumberFormat("en-US");
  const fmtDateLong = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  const fmtMonth = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
  const toDate = (s) => new Date(s + "T00:00:00Z");
  const compact = (n) => (n >= 1000 ? (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace(/\.0$/, "") + "K" : String(n));

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) node.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(node);
    return node;
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  // ---------- Data access ----------
  const field = () => (state.mode === "raw" ? state.metric : state.metric + "Max");
  function isFlagged(p) {
    return (state.metric === "cases" ? p.casesFlag : p.deathsFlag) || p.deathsExceed;
  }
  function flagReason(p) {
    const parts = [];
    if (state.metric === "cases" && p.casesFlag) parts.push("cumulative cases fell from the previous report");
    if (state.metric === "deaths" && p.deathsFlag) parts.push("cumulative deaths fell from the previous report");
    if (p.deathsExceed) parts.push(`more deaths (${fmtInt.format(p.deaths)}) than cases (${fmtInt.format(p.cases)})`);
    return parts.join("; ");
  }

  // Every report date across the three main countries, for the crosshair.
  const allDates = Array.from(
    new Set(MAIN.flatMap((c) => D.series[c].map((p) => p.date)))
  ).sort();
  const byDate = {};
  MAIN.forEach((c) => {
    byDate[c] = {};
    D.series[c].forEach((p) => (byDate[c][p.date] = p));
  });

  // ---------- Summary tiles ----------
  function renderTiles() {
    const cases = D.latest.reduce((a, r) => a + (r.cases || 0), 0);
    const deaths = D.latest.reduce((a, r) => a + (r.deaths || 0), 0);
    const P = D.pipeline;
    document.getElementById("t-cases").textContent = fmtInt.format(cases);
    document.getElementById("t-cases-note").textContent = `Across ${P.countries} countries, to ${fmtDateLong.format(toDate(P.dateMax))}`;
    document.getElementById("t-deaths").textContent = fmtInt.format(deaths);
    document.getElementById("t-deaths-note").textContent = `${Math.round((deaths / cases) * 100)}% of reported cases`;
    document.getElementById("t-flags").textContent = fmtInt.format(D.issues.length);
    document.getElementById("t-checks").innerHTML = P.validationPassed
      ? `<span class="ok">${P.checksPassed} / ${P.checksTotal}</span>`
      : `${P.checksPassed} / ${P.checksTotal}`;
    document.getElementById("t-checks-note").textContent = P.validationPassed
      ? "Passed before this page was built"
      : "Some checks failed — see the report";
  }

  // ---------- Chart ----------
  const svg = document.getElementById("chart");
  const wrap = document.getElementById("chart-wrap");
  const tip = document.getElementById("tooltip");
  let geom = null; // shared with the hover layer
  let activeIndex = null;

  function niceStep(raw) {
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / pow;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
  }

  function renderChart() {
    const W = wrap.clientWidth;
    const narrow = W < 560;
    const H = narrow ? 280 : 360;
    const m = { top: 14, right: narrow ? 14 : 112, bottom: 30, left: 44 };
    const iw = W - m.left - m.right;
    const ih = H - m.top - m.bottom;
    const f = field();

    const pts = {};
    let yMaxRaw = 0;
    MAIN.forEach((c) => {
      pts[c] = D.series[c].filter((p) => p[f] != null);
      pts[c].forEach((p) => (yMaxRaw = Math.max(yMaxRaw, p[f])));
    });
    const step = niceStep(yMaxRaw / 5);
    const yMax = Math.ceil(yMaxRaw / step) * step;

    const t0 = toDate(D.pipeline.dateMin).getTime();
    const t1 = toDate(D.pipeline.dateMax).getTime();
    const x = (d) => m.left + ((toDate(d).getTime() - t0) / (t1 - t0)) * iw;
    const y = (v) => m.top + ih - (v / yMax) * ih;

    svg.innerHTML = "";
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("height", H);

    // Grid + y ticks
    const gGrid = el("g", {}, svg);
    for (let v = 0; v <= yMax + 1e-9; v += step) {
      el("line", {
        x1: m.left, x2: m.left + iw, y1: y(v), y2: y(v),
        stroke: v === 0 ? "var(--axis)" : "var(--grid)", "stroke-width": 1, "shape-rendering": "crispEdges",
      }, gGrid);
      const t = el("text", { x: m.left - 8, y: y(v) + 4, "text-anchor": "end", class: "tick" }, gGrid);
      t.textContent = compact(v);
    }

    // X ticks: first of each month
    const start = toDate(D.pipeline.dateMin);
    let cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
    let i = 0;
    while (cur.getTime() <= t1) {
      if (!narrow || i % 2 === 0) {
        const iso = cur.toISOString().slice(0, 10);
        const label = cur.getUTCMonth() === 0 ? `Jan ’${String(cur.getUTCFullYear()).slice(2)}` : fmtMonth.format(cur);
        const t = el("text", { x: x(iso), y: H - 8, "text-anchor": "middle", class: "tick" }, gGrid);
        t.textContent = label;
      }
      cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1));
      i++;
    }

    // Lines
    const gLines = el("g", { fill: "none", "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    MAIN.forEach((c) => {
      const d = pts[c].map((p, k) => `${k ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[f]).toFixed(1)}`).join("");
      el("path", { d, stroke: COLOR[c] }, gLines);
    });

    // Flag markers (only meaningful on the as-reported values)
    const gFlags = el("g", {}, svg);
    if (state.mode === "raw") {
      MAIN.forEach((c) => {
        pts[c].filter(isFlagged).forEach((p) => {
          el("circle", { cx: x(p.date), cy: y(p[f]), r: 5, fill: "var(--surface)", stroke: "var(--critical)", "stroke-width": 2 }, gFlags);
        });
      });
    }

    // End dots + direct labels
    const gEnds = el("g", {}, svg);
    const ends = MAIN.map((c) => {
      const p = pts[c][pts[c].length - 1];
      return { c, p, cx: x(p.date), cy: y(p[f]) };
    });
    ends.forEach((e) => {
      el("circle", { cx: e.cx, cy: e.cy, r: 4, fill: COLOR[e.c], stroke: "var(--surface)", "stroke-width": 2 }, gEnds);
    });
    if (!narrow) {
      // Keep labels from colliding: enforce a minimum vertical gap, top-down.
      const placed = ends.slice().sort((a, b) => a.cy - b.cy);
      const gap = 30;
      placed.forEach((e, k) => {
        e.ly = k === 0 ? e.cy : Math.max(e.cy, placed[k - 1].ly + gap);
      });
      placed.forEach((e) => {
        const lx = m.left + iw + 10;
        if (Math.abs(e.ly - e.cy) > 1) {
          el("line", { x1: e.cx + 5, y1: e.cy, x2: lx - 3, y2: e.ly - 4, stroke: "var(--axis)", "stroke-width": 1 }, gEnds);
        }
        const name = el("text", { x: lx, y: e.ly - 2, class: "end-label" }, gEnds);
        name.textContent = e.c;
        const val = el("text", { x: lx, y: e.ly + 13, class: "end-value" }, gEnds);
        val.textContent = fmtInt.format(e.p[f]);
      });
    }

    // Hover layer
    const gHover = el("g", { "pointer-events": "none" }, svg);
    const cross = el("line", { y1: m.top, y2: m.top + ih, stroke: "var(--axis)", "stroke-width": 1, visibility: "hidden" }, gHover);
    const hoverDots = {};
    MAIN.forEach((c) => {
      hoverDots[c] = el("circle", { r: 5, fill: COLOR[c], stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" }, gHover);
    });
    const hit = el("rect", { x: m.left, y: 0, width: iw, height: H, fill: "transparent" }, svg);

    geom = { x, y, f, m, iw, ih, W, cross, hoverDots, hit };

    hit.addEventListener("pointermove", onPointer);
    hit.addEventListener("pointerdown", onPointer);
    hit.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse") hideHover(); });

    if (activeIndex != null) showHover(activeIndex);
  }

  function nearestIndex(px) {
    let best = 0, bestD = Infinity;
    allDates.forEach((d, k) => {
      const dist = Math.abs(geom.x(d) - px);
      if (dist < bestD) { bestD = dist; best = k; }
    });
    return best;
  }

  function onPointer(ev) {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * geom.W;
    showHover(nearestIndex(px));
  }

  function showHover(k) {
    activeIndex = k;
    const date = allDates[k];
    const cx = geom.x(date);
    geom.cross.setAttribute("x1", cx);
    geom.cross.setAttribute("x2", cx);
    geom.cross.setAttribute("visibility", "visible");

    let rows = "";
    const flags = [];
    MAIN.forEach((c) => {
      const p = byDate[c][date];
      const v = p ? p[geom.f] : null;
      const dot = geom.hoverDots[c];
      if (v != null) {
        dot.setAttribute("cx", cx);
        dot.setAttribute("cy", geom.y(v));
        dot.setAttribute("visibility", "visible");
      } else {
        dot.setAttribute("visibility", "hidden");
      }
      rows += `<div class="tt-row"><span class="key-line" style="background:${COLOR[c]}"></span><span>${esc(c)}</span>` +
        (v != null ? `<span class="v">${fmtInt.format(v)}</span>` : `<span class="v na">no report</span>`) + `</div>`;
      if (p && state.mode === "raw" && isFlagged(p)) flags.push(`<strong>${esc(c)}:</strong> ${esc(flagReason(p))}`);
    });
    tip.innerHTML = `<div class="tt-date">${fmtDateLong.format(toDate(date))}</div>${rows}` +
      (flags.length ? `<div class="tt-flag">Flagged — ${flags.join("<br>")}</div>` : "");
    tip.hidden = false;

    // Position: beside the crosshair, flipped near the right edge.
    const scale = svg.getBoundingClientRect().width / geom.W;
    const left = cx * scale;
    const tw = tip.offsetWidth;
    const room = wrap.clientWidth;
    // Sit on whichever side of the crosshair has more room, so the
    // highlighted points are never hidden under the tooltip.
    let tx = left > room / 2 ? left - tw - 12 : left + 12;
    tip.style.left = Math.max(0, Math.min(tx, room - tw)) + "px";
    tip.style.top = "6px";
  }

  function hideHover() {
    activeIndex = null;
    tip.hidden = true;
    if (!geom) return;
    geom.cross.setAttribute("visibility", "hidden");
    MAIN.forEach((c) => geom.hoverDots[c].setAttribute("visibility", "hidden"));
  }

  svg.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      const k = activeIndex == null ? allDates.length - 1 : activeIndex + (ev.key === "ArrowRight" ? 1 : -1);
      showHover(Math.max(0, Math.min(allDates.length - 1, k)));
    } else if (ev.key === "Escape") {
      hideHover();
    }
  });
  svg.addEventListener("blur", hideHover);
  document.addEventListener("pointerdown", (ev) => {
    if (!wrap.contains(ev.target)) hideHover();
  });

  // ---------- Chart text, legend, table ----------
  function renderChartText() {
    const metricWord = state.metric === "cases" ? "cases" : "deaths";
    document.getElementById("chart-title").textContent =
      `Cumulative ${metricWord} in the three most affected countries`;
    document.getElementById("chart-sub").textContent = state.mode === "raw"
      ? "Exactly as WHO reported them. Ringed points are records the cleaning flagged."
      : "Running maximum: each point is the highest total reported so far, so the line can't go backwards.";

    const flaggedCount = MAIN.reduce((a, c) => a + D.series[c].filter(isFlagged).length, 0);
    document.getElementById("chart-note").textContent = state.mode === "raw"
      ? `${flaggedCount} flagged ${metricWord} records in these three countries. Hover or tap the chart to see why each one was flagged.`
      : "Use this view for trends. Switch to “As reported” to see the original values, including the ones that went down.";

    let legend = MAIN.map((c) => `<span><i class="key-line" style="background:${COLOR[c]}"></i>${esc(c)}</span>`).join("");
    if (state.mode === "raw") legend += `<span><i class="key-ring"></i>Flagged by cleaning</span>`;
    document.getElementById("legend").innerHTML = legend;

    const f = field();
    let html = `<thead><tr><th>Report date</th>${MAIN.map((c) => `<th class="num">${esc(c)}</th>`).join("")}</tr></thead><tbody>`;
    allDates.forEach((d) => {
      html += `<tr><td>${fmtDateLong.format(toDate(d))}</td>`;
      MAIN.forEach((c) => {
        const p = byDate[c][d];
        const v = p ? p[f] : null;
        const mark = p && state.mode === "raw" && isFlagged(p) ? " ⚑" : "";
        html += v == null ? `<td class="num na">–</td>` : `<td class="num">${fmtInt.format(v)}${mark}</td>`;
      });
      html += `</tr>`;
    });
    document.getElementById("chart-table").innerHTML = html + "</tbody>";
  }

  // ---------- Static sections ----------
  function renderFixes() {
    const P = D.pipeline;
    const items = [
      ["Wrong shape", "fixed",
        `${P.wideColumns} columns like “Cases_Guinea” packed two facts into each header. Reshaped to one row per date and country (${fmtInt.format(P.tidyRows)} rows).`],
      ["Dates stored as text, newest first", "fixed",
        "Parsed with an explicit format, so a malformed date errors out instead of being silently misread, then sorted oldest to newest."],
      ["Day counter wrong on " + P.dayIndexWrong + " rows", "fixed",
        "“Days since the first report” is derived from the date, so it was recalculated from the date rather than trusted."],
      [P.decreases + " cumulative counts went down", "flagged",
        "Running totals can't fall. Raw values were kept and a running-maximum column added beside them."],
      [P.deathsExceed + " record with more deaths than cases", "flagged",
        "Liberia, June 10, 2014: 24 deaths against 13 cases. Kept and flagged rather than guessed at."],
      [`${P.missingMin}–${P.missingMax}% of each column missing`, "kept as gaps",
        "WHO didn't report every country every day. Gaps stay empty: filling them with averages would invent outbreak history."],
    ];
    document.getElementById("fixes").innerHTML = items.map(([what, status, how]) => {
      const cls = status === "fixed" ? "fixed" : status === "flagged" ? "flagged" : "";
      return `<li><div><div class="what">${esc(what)}<span class="badge ${cls}">${esc(status)}</span></div><div class="how">${esc(how)}</div></div></li>`;
    }).join("");
  }

  function renderOther() {
    const rows = D.latest.filter((r) => !MAIN.includes(r.country));
    let html = `<thead><tr><th>Country</th><th class="num">Cases</th><th class="num">Deaths</th><th>First reported</th></tr></thead><tbody>`;
    rows.forEach((r) => {
      html += `<tr><td>${esc(r.country)}</td><td class="num">${fmtInt.format(r.cases)}</td><td class="num">${fmtInt.format(r.deaths)}</td><td>${fmtDateLong.format(toDate(r.firstReport))}</td></tr>`;
    });
    document.getElementById("other-table").innerHTML = html + "</tbody>";
  }

  function renderFlags() {
    document.getElementById("flags-summary").textContent = `Show all ${D.issues.length} flagged records`;
    const label = (s) => s.replace("cumulative ", "").replace(" from previous report", "");
    let html = `<thead><tr><th>Report date</th><th>Country</th><th>Problem</th><th class="num">Value</th></tr></thead><tbody>`;
    D.issues.forEach((r) => {
      const v = r.issue.includes("cases decreased") ? r.cases
        : r.issue.includes("deaths decreased") ? r.deaths
        : `${r.deaths} vs ${r.cases}`;
      html += `<tr><td>${fmtDateLong.format(toDate(r.date))}</td><td>${esc(r.country)}</td><td>${esc(label(r.issue))}</td><td class="num">${typeof v === "number" ? fmtInt.format(v) : esc(v)}</td></tr>`;
    });
    document.getElementById("flags-table").innerHTML = html + "</tbody>";
  }

  // ---------- Controls ----------
  document.querySelectorAll(".seg button").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.metric ? "metric" : "mode";
      state[key] = btn.dataset[key];
      btn.parentElement.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderChartText();
      renderChart();
    });
  });

  let resizeTimer;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderChart, 60);
  }).observe(wrap);

  renderTiles();
  renderFixes();
  renderOther();
  renderFlags();
  renderChartText();
  renderChart();
})();
