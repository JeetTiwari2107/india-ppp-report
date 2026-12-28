const axisNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 12 });
const svgNumber = (value) => value.toFixed(2);

function plotAxes(values, nonnegative = false) {
  const min = Math.min(...values), max = Math.max(...values);
  const pad = min === max ? Math.max(Math.abs(max) * 0.08, 0.01) : (max - min) * 0.12;
  const lower = nonnegative ? Math.max(0, min - pad) : min - pad;
  const stepBase = (max + pad - lower) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(stepBase));
  const step = [1, 2, 2.5, 5, 10].find((multiple) => stepBase <= magnitude * multiple) * magnitude;
  const first = Math.floor(lower / step), last = Math.ceil((max + pad) / step);
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
  const labels = ticks.map((value) => axisNumber.format(value));
  const left = Math.max(48, 7 + Math.max(...labels.map((label) => label.length)) * 7);
  const right = 407, top = 12, bottom = 148;
  const y = (value) => bottom - (value - ticks[0]) / (ticks.at(-1) - ticks[0]) * (bottom - top);
  const guide = ticks.map((tick, index) =>
    '<line class="gridline" x1="' + left + '" x2="' + right + '" y1="' + svgNumber(y(tick)) +
    '" y2="' + svgNumber(y(tick)) + '"/><text x="' + (left - 6) + '" y="' + svgNumber(y(tick) + 4) +
    '" text-anchor="end">' + labels[index] + '</text>').join("");
  return { left, right, top, bottom, y, guide };
}

function coordinateLine(line, coordinate) {
  for (const attr of ["x1", "x2"]) line.setAttribute(attr, svgNumber(coordinate));
}

function valueGuide(line, left, x, y) {
  line.toggleAttribute("hidden", y == null);
  if (y == null) return;
  line.setAttribute("x1", svgNumber(left));
  line.setAttribute("x2", svgNumber(x));
  line.setAttribute("y1", svgNumber(y));
  line.setAttribute("y2", svgNumber(y));
}

function bindInspector(svg, { left, right, last, preview, pin, reset, key, popup }) {
  let drag = null, frame = 0, pending;
  function update(event, commit = false, reopen = false) {
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const x = Math.max(left, Math.min(right, p.x));
    const index = Math.round((x - left) / (right - left) * last);
    if (commit) pin(index, x);
    else preview(index, x);
    popup?.(event.pointerType === "touch" ? null : x < (left + right) / 2, reopen);
  }
  function clear() {
    cancelAnimationFrame(frame);
    frame = 0;
    pending = undefined;
  }
  svg.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    clear();
    drag = event.pointerId;
    svg.setPointerCapture(drag);
    update(event, false, true);
  });
  svg.addEventListener("pointermove", (event) => {
    if (!event.isPrimary || (event.pointerType === "touch" && drag !== event.pointerId)) return;
    pending = event;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      update(pending);
    });
  });
  svg.addEventListener("pointerup", (event) => {
    if (drag !== event.pointerId) return;
    clear();
    drag = null;
    update(event, true);
    const bounds = svg.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) {
      popup?.(null);
    }
  });
  function restore() {
    clear();
    popup?.(null);
    reset();
  }
  svg.addEventListener("pointerleave", () => { if (drag === null) restore(); });
  svg.addEventListener("pointercancel", (event) => { if (drag === event.pointerId) { drag = null; restore(); } });
  svg.addEventListener("lostpointercapture", (event) => { if (drag === event.pointerId) { drag = null; restore(); } });
  svg.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    clear();
    popup?.(null);
    if (event.key === "Escape") svg.parentElement.querySelector(".chart-popup").dataset.dismissed = "";
    key(event.key);
  });
}

function positionPopup(popup, oppositeRight, reopen) {
  if (reopen) delete popup.dataset.dismissed;
  popup.hidden = oppositeRight == null || "dismissed" in popup.dataset;
  if (oppositeRight != null) popup.classList.toggle("popup-right", oppositeRight);
}



export function render(context) {
  const { $, state, getSpec, timePeriods, observation, selectedYear, formattedPeriod, escapeHtml,
    format, number, exactNumber, placeName, options, availablePeriods } = context;
  function chartReadout(period, announce = false) {
    const seriesKeys = [[state.geo, false], ...(state.peer ? [[state.peer, true]] : [])];
    $("chart-period").textContent = "Chart date · " + formattedPeriod(period);
    $("legend").innerHTML = seriesKeys.map(([geo, other]) => {
      const value = observation(geo, period)?.value;
      return '<div><span><svg class="' + (other ? "peer-key" : "") +
        '" aria-hidden="true"><path d="M0 4h16"/></svg>' + escapeHtml(placeName(geo)) + '</span><strong>' +
        escapeHtml(value == null ? "No data" : format(value, state.metric, exactNumber)) + '</strong></div>';
    }).join("");
    const baseValue = observation(state.geo, period)?.value, peerValue = observation(state.peer, period)?.value;
    const difference = baseValue - peerValue;
    const differenceUnit = ["real", "labour", "employment", "unemployment"].includes(state.metric)
      ? " percentage points" : state.cadence === "monthly" ? " index points" : "";
    $("chart-difference").textContent = baseValue != null && peerValue != null
      ? "Difference (first minus second): " + (difference > 0 ? "+" : "") +
        (differenceUnit ? number.format(difference) + differenceUnit : format(difference, state.metric))
      : "";
    $("chart-difference").hidden = !$("chart-difference").textContent;
    if (announce) {
      $("chart-announcement").textContent = [formattedPeriod(period), ...seriesKeys.map(([geo]) => {
        const value = observation(geo, period)?.value;
        return placeName(geo) + " " + (value == null ? "No data" : format(value, state.metric, exactNumber));
      })].join(". ");
    }
  }

  function draw() {
    const { periods: allPeriods, label, unit } = getSpec();
    const monthly = state.cadence === "monthly";
    const periods = monthly && !state.allYears ? timePeriods() : allPeriods;
    const current = periods.map((p) => observation(state.geo, p)?.value);
    const peer = state.peer ? periods.map((p) => observation(state.peer, p)?.value) : [];
    const values = [...current, ...peer].filter((v) => v != null);
    const apply = $("apply-chart-period");
    apply.hidden = !values.length;
    apply.setAttribute("aria-disabled", "true");
    apply.textContent = "Use chart date";
    const available = availablePeriods();
    const years = new Set(available.map((period) => period.slice(0, 4)));
    chartReadout(state.period);
    $("chart-window").hidden = !monthly || allPeriods.length === timePeriods().length;
    $("chart-window").setAttribute("aria-pressed", String(state.allYears));
    $("chart-window").textContent = state.allYears ? "Show selected year" : "Show all years";
    $("chart-title").textContent = label;
    const missing = current.filter((value) => value == null).length;
    const first = current.findIndex((value) => value != null);
    let last = current.length - 1;
    while (last >= 0 && current[last] == null) last--;
    const windowLabel = monthly && !state.allYears ? " in " + selectedYear() : "";
    if (first < 0) {
      $("chart-note").textContent = "No recorded values for " + placeName(state.geo) + windowLabel + ".";
    } else if (first === last) {
      $("chart-note").textContent = "One recorded value" + windowLabel + " (" + formattedPeriod(periods[first]) + ").";
    } else {
      const start = current[first], end = current[last];
      $("chart-note").textContent = "From " + format(start, state.metric) + " in " + formattedPeriod(periods[first]) +
        " to " + format(end, state.metric) + " in " + formattedPeriod(periods[last]) + "." +
        (missing ? " " + missing + (monthly ? " months" : " periods") + " without data." : "");
    }
    if (!values.length) {
      $("chart").innerHTML = "<p>No observations to plot for this selection.</p>";
      $("chart-help").hidden = true;
      $("chart-navigator").hidden = true;
      return;
    }
    $("chart-help").hidden = false;
    $("chart-navigator").hidden = false;
    const { left, right, top, bottom, y, guide } = plotAxes(values, values.every((value) => value >= 0));
    const x = (index) => periods.length === 1 ? (left + right) / 2 :
      left + (right - left) * index / (periods.length - 1);
    const n = svgNumber;
    function plot(series, other) {
      let path = "", previous = false;
      const circles = [];
      series.forEach((value, index) => {
        if (value == null) { previous = false; return; }
        path += (previous ? "L" : "M") + n(x(index)) + " " + n(y(value)) + " ";
        previous = true;
        if (series.length <= 18 || state.period === periods[index] ||
            (series[index - 1] == null && series[index + 1] == null)) {
          circles.push('<circle class="point' + (other ? ' peer-point' : '') + '" cx="' + n(x(index)) +
            '" cy="' + n(y(value)) + '" r="' + (state.period === periods[index] ? 5 : 3.5) +
            '"><title>' + escapeHtml(formattedPeriod(periods[index]) + ": " + format(value, state.metric)) + '</title></circle>');
        }
      });
      return path ? '<path class="series' + (other ? ' peer-line' : '') + '" d="' + path + '"/>' + circles.join("") : "";
    }
    const at = Math.max(0, periods.indexOf(state.period)), marker = n(x(at));
    const middle = Math.floor((periods.length - 1) / 2);
    const ticksX = periods.length === 1 ? [0] :
      periods.length > 5 ? [0, middle, periods.length - 1] : [0, periods.length - 1];
    $("chart").innerHTML = '<svg class="inspectable-chart" role="img" tabindex="0" viewBox="0 0 423 176" aria-describedby="chart-help" aria-label="' +
      escapeHtml(label + " over time in " + unit + " for " + placeName(state.geo) +
        (state.peer ? " and " + placeName(state.peer) : "")) + '">' +
      guide + '<line class="active-line" x1="' + marker + '" x2="' + marker + '" y1="' + top + '" y2="' + bottom + '"/>' +
      '<line class="value-guide" hidden/>' + plot(current, false) + plot(peer, true) +
      '<circle class="inspection point" r="6" hidden/><circle class="inspection point peer-point" r="6" hidden/>' +
      ticksX.map((index) =>
        '<text x="' + n(x(index)) + '" y="166" class="' + (periods[index] === state.period ? "selected-tick" : "") +
        '" text-anchor="' + (periods.length === 1 ? "middle" : index === 0 ? "start" : index === periods.length - 1 ? "end" : "middle") +
        '">' + escapeHtml(formattedPeriod(periods[index])) + '</text>').join("") + '</svg><div class="chart-popup" aria-hidden="true" hidden></div>';
    const svg = $("chart").firstElementChild;
    const cursor = svg.querySelector(".active-line");
    const points = svg.querySelectorAll(".inspection");
    const horizontal = svg.querySelector(".value-guide");
    const popup = $("chart").querySelector(".chart-popup");
    function refreshPopup() {
      const period = periods[focused];
      const names = [state.geo, ...(state.peer ? [state.peer] : [])];
      popup.textContent = formattedPeriod(period) + " · " + names.map((geo) => {
        const value = observation(geo, period)?.value;
        return placeName(geo) + " " + (value == null ? "No data" : format(value, state.metric, exactNumber));
      }).join(" · ") + " · " + unit;
    }
    let focused = at;
    let pinned = at;
    const picker = $("chart-inspect");
    const previous = $("chart-prev"), next = $("chart-next");
    options(picker, periods.map((period, i) => [String(i), formattedPeriod(period)]), String(at));
    function syncNavigator() {
      picker.value = String(focused);
      previous.setAttribute("aria-disabled", String(focused === 0));
      next.setAttribute("aria-disabled", String(focused === periods.length - 1));
    }
    syncNavigator();
    function inspect(index, coordinate = x(index), announce = false) {
      coordinateLine(cursor, coordinate);
      if (index === focused && !announce) return;
      focused = index;
      const reading = current[index] ?? peer[index];
      valueGuide(horizontal, left, x(index), reading == null ? null : y(reading));
      for (const [i, value] of [current[index], peer[index]].entries()) {
        points[i].toggleAttribute("hidden", value == null || index === at);
        if (value != null) {
          points[i].setAttribute("cx", n(x(index)));
          points[i].setAttribute("cy", n(y(value)));
        }
      }
      chartReadout(periods[index], announce);
      refreshPopup();
      syncNavigator();
    }
    function pin(index, coordinate) {
      if (index < 0 || index >= periods.length) return;
      pinned = index;
      inspect(index, coordinate, true);
      const period = periods[index];
      const selectable = monthly ? years.has(period.slice(0, 4)) : available.includes(period);
      apply.dataset.period = period;
      apply.setAttribute("aria-disabled", String(period === state.period || !selectable));
      apply.textContent = "Use " + formattedPeriod(period);
    }
    refreshPopup();
    const reading = current[at] ?? peer[at];
    valueGuide(horizontal, left, x(at), reading == null ? null : y(reading));
    picker.onchange = () => pin(Number(picker.value));
    previous.onclick = () => pin(focused - 1);
    next.onclick = () => pin(focused + 1);
    bindInspector(svg, {
      left, right, last: periods.length - 1, preview: inspect, pin, reset: () => inspect(pinned),
      popup: (side, reopen) => positionPopup(popup, side, reopen),
      key: (key) => pin({ ArrowLeft: Math.max(0, focused - 1), ArrowRight: Math.min(periods.length - 1, focused + 1),
        Home: 0, End: periods.length - 1, Escape: at }[key]),
    });
  }

  draw();
}

export function outlookMarkup(row, name, escapeHtml) {
  const observations = [{ period: row.last, value: row.observed, low: row.observed, high: row.observed }, ...row.points];
  const { left, right, top, bottom, y, guide } = plotAxes(observations.flatMap(({ low, high }) => [low, high]), true);
  const x = (i) => left + i * (right - left) / (observations.length - 1);
  const pairs = (key) => observations.map((point, i) => svgNumber(x(i)) + "," + svgNumber(y(point[key])));
  return '<div class="outlook-plot"><svg class="outlook-chart inspectable-chart" role="img" tabindex="0" ' +
    'viewBox="0 0 423 176" aria-describedby="outlook-chart-help" aria-label="' +
    escapeHtml("Five-year economic output outlook for " + name + ", in crore rupees at 2011–12 prices") + '">' +
    '<polygon points="' + [...pairs("high"), ...pairs("low").reverse()].join(" ") + '"/>' + guide +
    '<polyline points="' + pairs("value").join(" ") + '"/>' +
    '<circle cx="' + left + '" cy="' + svgNumber(y(row.observed)) + '" r="3"/>' +
    '<line class="active-line" x1="' + left + '" x2="' + left + '" y1="' + top + '" y2="' + bottom + '"/>' +
    '<line class="value-guide"/><circle class="inspection-point" r="5"/>' +
    [0, Math.floor(observations.length / 2), observations.length - 1].map((i) =>
      '<text x="' + svgNumber(x(i)) + '" y="166" text-anchor="' +
      (i === 0 ? "start" : i === observations.length - 1 ? "end" : "middle") + '">' +
      escapeHtml(observations[i].period.replace("-", "–")) + '</text>').join("") +
    '</svg><span class="plot-unit">₹ crore at 2011–12 prices</span>' +
    '<div class="chart-popup" aria-hidden="true" hidden></div></div>' +
    '<p class="outlook-readout" aria-live="off"></p><span class="sr outlook-announcement" role="status"></span>' +
    '<p id="outlook-chart-help" class="chart-hint">Hover or drag to inspect. Use the arrow keys, Home or End when focused.</p>';
}

export function bindOutlook(container, row, exactNumber) {
  const svg = container.querySelector(".outlook-chart");
  const popup = container.querySelector(".chart-popup");
  const value = container.querySelector(".outlook-readout");
  const announcement = container.querySelector(".outlook-announcement");
  const cursor = svg.querySelector(".active-line");
  const horizontal = svg.querySelector(".value-guide");
  const point = svg.querySelector(".inspection-point");
  const tableRows = [...container.querySelectorAll("tbody tr")];
  const rows = [{ period: row.last, value: row.observed, low: row.observed, high: row.observed }, ...row.points];
  const { left, right, y } = plotAxes(rows.flatMap(({ low, high }) => [low, high]), true);
  const last = rows.length - 1;
  const x = (i) => left + i * (right - left) / last;
  let focused = -1, pinned = 0;
  function inspect(index, coordinate = x(index), announce = false) {
    coordinateLine(cursor, coordinate);
    if (index !== focused) {
      const r = rows[index];
      const period = r.period.replace("-", "–");
      const formatted = exactNumber.format(r.value);
      const interval = index ? " · Interval " + exactNumber.format(r.low) + " to " + exactNumber.format(r.high) : "";
      const text = period + " · " + (index ? "Modelled" : "Official") + " · ₹" + formatted + " crore" + interval;
      popup.textContent = value.textContent = text;
      tableRows[focused]?.classList.remove("outlook-inspected");
      tableRows[index]?.classList.add("outlook-inspected");
      focused = index;
      point.setAttribute("cx", svgNumber(x(index)));
      point.setAttribute("cy", svgNumber(y(r.value)));
      valueGuide(horizontal, left, x(index), y(r.value));
    }
    if (announce) announcement.textContent = value.textContent;
  }
  function pin(index, coordinate) {
    pinned = index;
    inspect(index, coordinate, true);
  }
  inspect(0);
  bindInspector(svg, {
    left, right, last, preview: inspect, pin, reset: () => inspect(pinned),
    popup: (side, reopen) => positionPopup(popup, side, reopen),
    key: (key) => pin({ ArrowLeft: Math.max(0, focused - 1), ArrowRight: Math.min(last, focused + 1),
      Home: 0, End: last, Escape: 0 }[key]),
  });
}
