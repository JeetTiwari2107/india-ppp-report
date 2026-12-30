const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const exactNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 20 });
const months = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", timeZone: "UTC" });
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (x) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[x]);
const area = { rural: "Rural", urban: "Urban", combined: "Combined", "n/a": "All areas" };
let catalogue;
let dataset;
let cityData;
let outlookData;
let renderedOutlook;
const unionTerritories = new Set([
  "andaman_n_islands", "chandigarh", "dadra_nagar_haveli_and_daman_diu", "delhi", "jammu_kashmir",
  "ladakh", "lakshadweep", "puducherry", "dadra_nagar_haveli_pre_merger", "daman_diu_pre_merger",
]);
let requestVersion = 0;
let drawFrame = 0;
const state = {
  cadence: "annual", metric: "mpce", sector: "urban", imputation: "without",
  period: "", geo: "andhra_pradesh", peer: "", city: 0, search: "", showAll: false, ascending: false,
  allYears: false, stateType: "", citySearch: "", cityType: "",
  cityPeerGeo: "", cityPeerRank: "",
  currentGeo: "andhra_pradesh",
};

function formattedPeriod(period) {
  if (!period) return "—";
  if (state.cadence === "monthly") {
    const [year, month] = period.split("-").map(Number);
    return months.format(new Date(Date.UTC(year, month - 1, 1)));
  }
  return period.replace("-", "–");
}

function format(value, metric, formatter = number) {
  if (value == null) return "—";
  const string = formatter.format(value);
  if (["real","labour","employment","unemployment"].includes(metric)) return string + "%";
  if (["mpce","nss","income","output","earnings"].includes(metric)) return "₹" + string;
  if (metric === "ppp") return "Int$ " + string;
  return string;
}

function options(element, entries, selected) {
  element.replaceChildren(...entries.map(([value, label]) => new Option(label, value)));
  if (entries.some(([value]) => value === selected)) element.value = selected;
  return element.value;
}

function sourceLabel(link) {
  const { hostname: host, pathname } = new URL(link);
  if (host.endsWith("mospi.gov.in")) {
    if (/getCPIData/i.test(pathname)) return "MoSPI price data";
    if (/factsheet/i.test(pathname)) {
      const round = pathname.match(/202[23]-2[34]/)?.[0];
      if (round) return "MoSPI HCES " + round.replace("-", "–");
    }
    return "MoSPI";
  }
  if (host.endsWith("worldbank.org")) return "World Bank";
  if (host.endsWith("censusindia.gov.in")) return "Census source";
  if (host.endsWith("sansad.in")) return "Parliamentary annex";
  if (host.endsWith("pib.gov.in")) return "PIB release";
  return "Source";
}

function sourceLinks(links) {
  const unique = [...new Set(links)].filter((link) => {
    try {
      const url = new URL(link);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch { return false; }
  });
  return unique.map((link) => '<a href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">' +
    escapeHtml(sourceLabel(link)) + ' ↗</a>').join(" ");
}

function getSpec() { return catalogue.metrics.find((metric) => metric.id === state.metric); }

function metricGeographies(spec = getSpec()) { return spec.geographies || catalogue.geographies; }

function placeName(geo, spec) { return metricGeographies(spec)[geo] || catalogue.geographies[geo]; }

function key(geo, period) { return [geo, period, state.sector, getSpec().imputation ? state.imputation : ""].join("|"); }

function observation(geo, period = state.period) {
  return dataset?.index.get(key(geo, period));
}

function selectedYear() { return state.period.slice(0, 4); }

function timePeriods() {
  const { periods } = getSpec();
  return state.cadence === "monthly" ? periods.filter((period) => period.startsWith(selectedYear())) : periods;
}

function availablePeriods() {
  return getSpec().periods.filter((period) => observation(state.geo, period));
}

function showError(message) {
  $("error").textContent = message;
  $("load-error").hidden = !message;
}

function resolveSelection() {
  const query = new URLSearchParams(location.search);
  const defaults = catalogue.default_selection;
  const metric = catalogue.metrics.find(({ id }) => id === query.get("metric")) || getSpec();
  state.metric = metric.id;
  state.cadence = metric.cadence;
  const geo = query.get("state") || defaults.geo;
  if (Object.hasOwn(metricGeographies(metric), geo)) state.geo = geo;
  if (Object.hasOwn(catalogue.geographies, state.geo)) state.currentGeo = state.geo;
  const peer = query.get("peer");
  if (peer && peer !== state.geo && Object.hasOwn(metricGeographies(metric), peer)) state.peer = peer;
  const period = query.get("period");
  if (metric.periods.includes(period)) state.period = period;
  const sector = query.get("sector") || defaults.sector;
  if (metric.sectors.includes(sector)) state.sector = sector;
  else if (metric.cadence === "monthly") state.sector = "combined";
  if (query.get("imputation") === "with") state.imputation = "with";
}

function syncChooser() {
  const metrics = catalogue.metrics.filter((metric) => metric.cadence === state.cadence);
  if (!metrics.some((metric) => metric.id === state.metric)) state.metric = metrics[0].id;
  const groups = [...new Set(metrics.map((metric) => metric.group))];
  $("metric").replaceChildren(...groups.map((group) => {
    const section = document.createElement("optgroup");
    section.label = group;
    section.append(...metrics.filter((m) => m.group === group).map((m) => new Option(m.label, m.id)));
    return section;
  }));
  $("metric").value = state.metric;
  $("monthly").setAttribute("aria-pressed", String(state.cadence === "monthly"));
  $("annual").setAttribute("aria-pressed", String(state.cadence === "annual"));
}

function syncSurveySwitcher() {
  const historic = catalogue.metrics.find((metric) => metric.id === "nss");
  const recent = catalogue.metrics.find((metric) => metric.id === "mpce");
  $("survey-series").hidden = !historic || !recent || !["mpce", "nss"].includes(state.metric);
  if ($("survey-series").hidden) return;
  for (const [id, spec, label] of [["recent-survey", recent, "Recent HCES"], ["historical-survey", historic, "Historical NSS"]]) {
    $(id).textContent = label + " · " + spec.periods.map(formattedPeriod).join(", ");
    $(id).setAttribute("aria-pressed", String(state.metric === spec.id));
  }
}

function syncGeographies() {
  const modern = catalogue.geographies;
  const current = Object.entries(modern);
  const historical = Object.entries(metricGeographies()).filter(([geo]) => !Object.hasOwn(modern, geo));
  if (!Object.hasOwn(modern, state.geo) && !Object.hasOwn(metricGeographies(), state.geo)) {
    state.geo = state.currentGeo;
    state.city = 0;
  }
  if (!Object.hasOwn(metricGeographies(), state.peer)) state.peer = "";
  options($("state"), [...current, ...historical], state.geo);
}

function syncMetric(keepPeriod) {
  const spec = getSpec();
  const wantedSector = spec.sectors.includes(state.sector) ? state.sector :
    (spec.sectors.includes("combined") && state.cadence === "monthly" ? "combined" : spec.sectors[0]);
  state.sector = options($("sector"), spec.sectors.map((sector) => [sector, area[sector]]), wantedSector);
  $("sector-group").hidden = spec.sectors.length === 1 && spec.sectors[0] === "n/a";
  $("imputation-group").hidden = !spec.imputation;
  document.querySelector(".settings-fields").hidden = spec.sectors.length < 2 && !spec.imputation;
  $("imputation").value = state.imputation;
  const lastPeriod = spec.periods.at(-1);
  if (!keepPeriod || !spec.periods.includes(state.period)) state.period = lastPeriod;
  const monthly = state.cadence === "monthly";
  $("year-group").hidden = !monthly;
  $("period-label").textContent = catalogue.scope === "synthetic-demo" ? "Period" : monthly ? "Month" : /^\d{4}$/.test(lastPeriod) ? "Calendar year" :
    ["income", "output", "highways"].includes(state.metric) ? "Fiscal year" : "Survey round";
  $("metric-note").textContent = spec.note;
  syncGeographies();
  syncSurveySwitcher();
  syncTime();
}

function syncTime() {
  const available = availablePeriods();
  const monthly = state.cadence === "monthly";
  const years = [...new Set(available.map((period) => period.slice(0, 4)))];
  if (available.length && (monthly ? !years.includes(selectedYear()) : !available.includes(state.period))) {
    state.period = available.at(-1);
  }
  if (monthly) {
    options($("year"), years.length ? years.map((year) => [year, year]) : [["", "No published years"]], selectedYear());
    $("year").disabled = years.length < 2;
  }
  const periods = monthly ? (years.length ? timePeriods() : []) : available;
  const entries = periods.map((period) => {
    if (!monthly) return [period, formattedPeriod(period)];
    const month = Number(period.slice(5));
    const label = monthName.format(new Date(Date.UTC(2000, month - 1, 1)));
    return [period, label + (observation(state.geo, period) ? "" : " · no data")];
  });
  options($("period"), periods.length ? entries : [["", "No published observations"]], state.period);
  $("period").disabled = periods.length < 2;
  $("time").max = String(Math.max(0, periods.length - 1));
  $("time").disabled = periods.length < 2;
  $("time").value = String(Math.max(0, periods.indexOf(state.period)));
  $("time").setAttribute("aria-valuetext", periods.length ? formattedPeriod(state.period) : "No published observations");
  $("first-period").textContent = periods.length ? formattedPeriod(periods[0]) : "";
  $("last-period").textContent = periods.length > 1 ? formattedPeriod(periods.at(-1)) : "";
  $("period-stat").textContent = available.length ? formattedPeriod(state.period) : "No observations";
  const coverage = $("availability");
  const omitted = getSpec().periods.length - available.length;
  coverage.textContent = !available.length
    ? "No published observations for " + placeName(state.geo) + " with these filters. " +
      (getSpec().geographies ? "The location list includes undivided and pre-merger areas as published." :
        "The comparison table shows other places for " + formattedPeriod(state.period) + ".")
    : omitted > 0 ? "Showing " + (monthly ? "years" : "periods") + " with observations for " + placeName(state.geo) + "." : "";
  coverage.hidden = !coverage.textContent;
}

const loadMetric = (id) => AtlasData.load(id);

async function chooseMetric(keepPeriod = true) {
  const version = ++requestVersion;
  const id = state.metric;
  dataset = undefined;
  ++chartDraw;
  $("comparison").setAttribute("aria-busy", "true");
  $("state-subtitle").textContent = "Loading observations…";
  $("period-stat").textContent = "—";
  $("state-value").textContent = "—";
  $("chart-title").textContent = getSpec().label;
  $("metric-note").textContent = getSpec().note;
  $("coverage").textContent = "—";
  $("evidence").textContent = "—";
  $("ranking-subtitle").textContent = "Loading observations…";
  $("apply-chart-period").hidden = true;
  $("table-unit").textContent = getSpec().unit;
  for (const id of ["state-unit", "details", "chart-period", "legend", "chart-announcement", "chart-note", "row-summary"]) {
    $(id).textContent = "";
  }
  for (const id of ["state-rank", "state-status", "observation-date", "chart-difference", "chart-help",
    "chart-window", "swap-states", "historical-change", "survey-latest", "availability"]) {
    $(id).hidden = true;
  }
  for (const id of ["period", "year"]) $(id).replaceChildren();
  for (const id of ["period", "year", "time", "all-states"]) $(id).disabled = true;
  document.querySelector("#city-content .city-context")?.setAttribute("hidden", "");
  $("ranking").innerHTML = '<tr><td colspan="3" class="placeholder">Loading observations…</td></tr>';
  $("chart").innerHTML = "<p>Loading observations…</p>";
  $("chart-navigator").hidden = true;
  $("export").disabled = true;
  $("export-state").disabled = true;
  $("export-evidence").disabled = true;
  $("export-city").disabled = true;
  $("state-evidence").replaceChildren();
  $("coverage-periods").replaceChildren();
  showError("");
  try {
    const loaded = await loadMetric(id);
    if (version !== requestVersion) return;
    dataset = {
      index: new Map(loaded.points.map(([geo, period, sector, imputation, value, meta]) =>
        [[geo, period, sector, imputation].join("|"), { value, meta: loaded.metadata[meta] }])),
    };
    syncMetric(keepPeriod);
    render();
  } catch {
    if (version === requestVersion) {
      $("ranking").innerHTML = '<tr><td colspan="3" class="placeholder">No dataset loaded.</td></tr>';
      $("chart").innerHTML = '<p>History is unavailable.</p>';
      $("state-subtitle").textContent = "Observations unavailable";
      $("ranking-subtitle").textContent = "Observations unavailable";
      $("retry-data").onclick = () => {
        $("metric").focus();
        chooseMetric(keepPeriod);
      };
      showError("The selected indicator could not be loaded. Try again.");
    }
  } finally {
    if (version === requestVersion) $("comparison").setAttribute("aria-busy", "false");
  }
}

function getRankings() {
  const entries = Object.entries(metricGeographies()).map(([geo, label]) =>
    ({ geo, label, value: observation(geo)?.value }));
  const descending = entries.filter((entry) => entry.value != null)
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "en-IN"));
  const ranked = new Map();
  for (const [index, item] of descending.entries()) {
    const rank = index > 0 && descending[index - 1].value === item.value ?
      ranked.get(descending[index - 1].geo) : index + 1;
    ranked.set(item.geo, rank);
  }
  const missing = entries.filter((entry) => entry.value == null);
  const order = state.ascending ? [...descending].reverse() : descending;
  const search = state.search.toLowerCase();
  return { descending, ranked, visible: [...order, ...missing].filter((entry) =>
    entry.label.toLowerCase().includes(search) &&
    (!state.stateType || state.stateType === (unionTerritories.has(entry.geo) ? "ut" : "state"))) };
}

function visibleRankingRows(rankings) {
  return state.showAll || state.search ? rankings.visible : rankings.visible.slice(0, 8);
}

function renderRankings(rankings) {
  const spec = getSpec();
  const showing = visibleRankingRows(rankings);
  const max = Math.max(1, ...rankings.descending.map((entry) => Math.abs(entry.value)));
  $("coverage").textContent = rankings.descending.length + " of " + Object.keys(metricGeographies()).length;
  const evidence = new Set(rankings.descending.map((entry) => observation(entry.geo).meta.data_type));
  $("evidence").textContent = [...evidence].join(" / ") || "No observations";
  const period = formattedPeriod(state.period) + " · " + (area[state.sector] || state.sector);
  $("ranking-subtitle").textContent = state.cadence === "monthly" ? period + " · Index values" : period;
  $("table-unit").textContent = spec.unit;
  $("sort").textContent = state.ascending ? "Lowest first ↑" : "Highest first ↓";
  $("all-states").disabled = Boolean(state.search) || rankings.visible.length <= 8;
  $("all-states").textContent = state.showAll ? "Show top results" : "Show all results";
  $("export").disabled = !showing.length;
  $("export-state").disabled = false;
  $("row-summary").textContent = showing.length + " of " + rankings.visible.length + " shown";
  $("ranking").innerHTML = showing.length ? showing.map(({ geo, label, value }) => {
    const selected = geo === state.geo;
    const percent = value == null ? 0 : Math.min(100, Math.abs(value) / max * 100);
    return '<tr class="state-row' + (selected ? ' selected' : '') + '"><td class="rank-num">' +
      (rankings.ranked.get(geo) ?? "—") + '</td><td><div class="rank-track"><button type="button" data-geo="' + escapeHtml(geo) +
      '" aria-pressed="' + selected + '">' + escapeHtml(label) + '</button>' +
      (value == null || state.metric === "real" ? "" : '<svg class="mini-bar" aria-hidden="true"><rect class="track" width="100%" height="4" rx="2"/><rect class="fill" width="' +
      percent.toFixed(1) + '%" height="4" rx="2"/></svg>') + '</div></td><td class="cell-amount">' +
      escapeHtml(format(value, state.metric)) + "</td></tr>";
  }).join("") : '<tr><td colspan="3" class="placeholder">No matching states or territories.</td></tr>';
}

let chartModule;
let chartDraw = 0;

function renderChart() {
  const version = ++chartDraw;
  chartModule ||= import("./chart.js");
  chartModule.then(({ render: draw }) => {
    if (version !== chartDraw || !dataset) return;
    draw({ $, state, getSpec, timePeriods, observation, selectedYear, formattedPeriod,
      escapeHtml, format, number, exactNumber, placeName, options, availablePeriods });
    if ($("chart").querySelector("svg") && !performance.getEntriesByName("atlas-chart").length) {
      performance.mark("atlas-chart");
    }
  }).catch(() => {
    if (version !== chartDraw) return;
    $("chart").textContent = "Chart unavailable. The comparison table and CSV are ready.";
    $("chart-help").hidden = true;
    $("chart-navigator").hidden = true;
    $("apply-chart-period").hidden = true;
  });
}

// Use the full ranking before table filters, including its original tie ranks.
function renderNearby(ranks) {
  const ids = [...ranks.keys()];
  const index = ids.indexOf(state.geo);
  $("nearby").hidden = index < 0 || ids.length < 2;
  const list = $("nearby-list");
  list.replaceChildren();
  if ($("nearby").hidden) return;
  const range = $("rank-range").querySelector('[aria-pressed="true"]').dataset.range;
  const last = Math.max(0, ids.length - 5);
  const start = range === "high" ? 0 : range === "low" ? last : Math.max(0, Math.min(index - 2, last));
  const peak = observation(ids[0]).value;
  for (const id of ids.slice(start, start + 5)) {
    const row = document.createElement("button");
    row.type = "button";
    row.dataset.compare = id;
    row.disabled = id === state.geo;
    const label = placeName(id);
    const value = format(observation(id).value, state.metric);
    row.setAttribute("aria-label", (row.disabled ? "Selected " : "Compare with ") + label +
      ", rank " + ranks.get(id) + ", " + value + " " + getSpec().unit);
    if (!row.disabled) row.setAttribute("aria-pressed", String(state.peer === id));
    for (const part of [String(ranks.get(id)), label, value]) {
      const cell = document.createElement("span");
      cell.textContent = part;
      row.append(cell);
    }
    if (peak > 0 && observation(id).value >= 0) {
      const bar = document.createElement("progress");
      bar.setAttribute("aria-hidden", "true");
      bar.max = peak;
      bar.value = observation(id).value;
      row.append(bar);
    }
    list.append(row);
  }
}

function renderState(ranks) {
  renderNearby(ranks);
  const name = placeName(state.geo);
  const record = observation(state.geo);
  const peer = observation(state.peer);
  const snapshot = $("snapshot-date");
  snapshot.hidden = !/^\d{4}-\d{2}-\d{2}$/.test(catalogue.as_of);
  snapshot.textContent = snapshot.hidden ? "" : "Data snapshot · " + catalogue.as_of;
  const date = $("observation-date");
  date.hidden = !record?.meta.retrieved_on;
  date.textContent = date.hidden ? "" : (state.metric === "real" ? "Calculated " : "Source retrieved ") + record.meta.retrieved_on;
  const treatment = getSpec().imputation
    ? " · " + (state.imputation === "with" ? "Includes imputed value" : "Excludes imputed value")
    : "";
  $("state-title").textContent = name;
  $("state").value = state.geo;
  $("state-subtitle").textContent = (record ? formattedPeriod(state.period) :
    "No observation for " + formattedPeriod(state.period)) + " · " + (area[state.sector] || "All areas") + treatment;
  $("state-value").textContent = format(record?.value, state.metric);
  $("state-unit").textContent = getSpec().unit;
  const rank = ranks.get(state.geo);
  $("state-rank").hidden = !rank;
  $("state-rank").textContent = rank ? "Rank " + rank + " of " + ranks.size : "";
  const release = record?.meta.canonical_status;
  $("state-status").hidden = !record;
  const advance = /advance estimate/i.test(record?.meta.caveat || "");
  $("state-status").classList.toggle("pending", advance || release === "provisional_or_unverified");
  $("state-status").textContent = advance ? "Advance estimate" : release === "provisional_or_unverified"
    ? "Final status unconfirmed" : release === "final" ? "Official · final" : (record?.meta.data_type || "");
  const previousPeriod = getSpec().periods[getSpec().periods.indexOf(state.period) - 1];
  const previous = previousPeriod ? observation(state.geo, previousPeriod) : undefined;
  const reference = peer || previous;
  const insight = $("insight");
  insight.textContent = "";
  if (record && reference) {
    const difference = record.value - reference.value;
    const comparison = peer ? placeName(state.peer) : formattedPeriod(previousPeriod);
    insight.textContent = difference === 0 ? "Same as " + comparison :
      format(Math.abs(difference), state.metric) + (difference > 0 ? " above " : " below ") + comparison;
  }
  const historicalChange = $("historical-change");
  historicalChange.hidden = !["startups", "highways", "output"].includes(state.metric) || !record || !previous;
  if (!historicalChange.hidden) {
    const change = previous.value ? (record.value / previous.value - 1) * 100 : null;
    const delta = record.value - previous.value;
    historicalChange.textContent = "Change from " + formattedPeriod(previousPeriod) + ": " + (delta > 0 ? "+" : "") +
      number.format(delta) + " " + getSpec().unit + (change == null ? " · Prior count was zero" :
        " (" + (change > 0 ? "+" : "") + number.format(change) + "%)");
  }
  options($("peer"), [["", "Compare with…"], ...Object.entries(metricGeographies())
    .filter(([id]) => id !== state.geo)], state.peer);
  $("swap-states").hidden = $("swap-states").disabled = !state.peer;
  $("details").innerHTML = record
    ? '<p><strong>' + escapeHtml(record.meta.source_name) + '</strong><br>' + escapeHtml(record.meta.vintage) +
      '</p><p>' + sourceLinks(record.meta.links) +
      (record.meta.retrieved_on ? (state.metric === "real" ? " Calculated " : " Retrieved ") +
        escapeHtml(record.meta.retrieved_on) : "") + '</p>'
    : '<p>No observation for this state, area and period.</p>';
  if (record?.meta.caveat && record.meta.caveat !== getSpec().note) {
    $("details").insertAdjacentHTML("beforeend", "<p>" + escapeHtml(record.meta.caveat) + "</p>");
  }
  if (record?.meta.ppp_factor) {
    $("details").insertAdjacentHTML("beforeend", "<p>" + escapeHtml(
      record.meta.ppp_factor_year + " factor: " + record.meta.ppp_factor + " INR per international dollar" +
      (record.meta.factor_retrieved_on ? " · World Bank data retrieved " + record.meta.factor_retrieved_on : "")
    ) + "</p>");
  }
  if (peer) {
    $("details").insertAdjacentHTML("beforeend", "<p><strong>" + escapeHtml(placeName(state.peer)) +
      "</strong><br>" + escapeHtml(peer.meta.vintage) + "<br>" + sourceLinks(peer.meta.links) + "</p>");
  }
  $("city-link").hidden = !catalogue.localCities || !Object.hasOwn(catalogue.geographies, state.geo);
  $("city-link").textContent = "See " + name + " cities ↘";
  renderEvidence();
  renderChart();
}

function renderEvidence() {
  const spec = getSpec();
  const geos = state.peer ? [state.geo, state.peer] : [state.geo];
  const rows = geos.map((geo) => {
    const record = observation(geo);
    return "<tr><th scope=\"row\">" + escapeHtml(placeName(geo)) + "</th><td>" +
      escapeHtml(record ? format(record.value, state.metric, exactNumber) : "No observation") +
      "</td><td>" + (record ? escapeHtml(record.meta.data_type) + " " + sourceLinks(record.meta.links) :
        "No published value for this selection") + "</td></tr>";
  });
  $("state-evidence").innerHTML = '<table class="evidence-table"><caption>' + escapeHtml(
    formattedPeriod(state.period) + " · " + spec.unit
  ) + '</caption><thead><tr><th scope="col">State or UT</th><th scope="col">Value</th><th scope="col">Evidence</th>' +
    '</tr></thead><tbody>' + rows.join("") + '</tbody></table>';
  const periods = spec.cadence === "monthly" ? timePeriods() : spec.periods;
  $("coverage-periods").innerHTML = '<table class="evidence-table"><caption>Coverage for the selected area and treatment</caption>' +
    '<thead><tr><th scope="col">Period</th>' + geos.map((geo) => '<th scope="col">' +
      escapeHtml(placeName(geo)) + '</th>').join("") + '</tr></thead><tbody>' + periods.map((period) =>
      '<tr><th scope="row">' + escapeHtml(formattedPeriod(period)) + '</th>' + geos.map((geo) => {
        const row = observation(geo, period);
        return '<td>' + (row ? escapeHtml(row.meta.canonical_status === "provisional_or_unverified" ?
          "Final status unconfirmed" : row.meta.data_type) : "No published value") + '</td>';
      }).join("") + '</tr>').join("") + '</tbody></table>';
  $("export-evidence").disabled = false;
  if (!performance.getEntriesByName("atlas-table").length) performance.mark("atlas-table");
}

function renderCities() {
  if (catalogue.localCities && !cityData) return;
  const transportExpanded = $("city-content").querySelector(".city-transport")?.open;
  const name = catalogue.geographies[state.geo];
  $("city-title").textContent = name ? "City profiles in " + name : "City profiles";
  $("city-state").value = name ? state.geo : "";
  const cities = cityData?.[state.geo] || [];
  const visible = cities.map((entry, index) => ({ entry, index })).filter(({ entry }) =>
    entry.name.toLowerCase().includes(state.citySearch.toLowerCase()) &&
    (!state.cityType || entry.definition === state.cityType));
  $("export-city").disabled = !visible.length;
  $("city-period").hidden = !cities.length;
  $("city-subtitle").textContent = cities.length
    ? cities.length + (cities.length === 1 ? " place" : " places") + " ranked by Census 2011 population. The current list prioritises urban agglomerations where available."
    : "Ranked by Census 2011 population.";
  if (!cities.length) {
    renderCityPair();
    const note = !name ? "Choose a current state or union territory to see city profiles." : catalogue.localCities
      ? "No verified city ranking is available for this geography."
      : "Census city rankings are available in the full research preview.";
    $("city-content").innerHTML = '<p class="city-empty">' + escapeHtml(note) + '</p>';
    return;
  }
  if (!visible.length) {
    renderCityPair();
    $("city-content").innerHTML = '<p class="city-empty">No ranked places match these filters.</p>';
    return;
  }
  if (!visible.some(({ index }) => index === state.city)) state.city = visible[0].index;
  const city = cities[state.city];
  renderCityPair(city);
  const demographics = city.demographics;
  const demographicDetails = demographics ? '<dl class="city-demographics"><div><dt>Children aged 0–6</dt><dd>' +
    number.format(demographics.children) + '</dd></div><div><dt>Literacy, age 7+</dt><dd>' +
    number.format(100 * demographics.literate / (city.population - demographics.children)) + '%</dd></div></dl>' : "";
  const max = Math.max(...cities.map((entry) => entry.population));
  const record = observation(state.geo);
  $("city-content").innerHTML = '<div class="city-body"><div class="city-list" aria-label="Census city rankings">' +
    visible.map(({ entry, index }) => '<button type="button" data-city="' + index + '" aria-pressed="' + (entry === city) +
      '"><span class="rank-num">' + escapeHtml(entry.rank) + '</span><span><strong>' + escapeHtml(entry.name) + '</strong><small>' +
      (entry.definition === "UA" ? "Urban agglomeration" : "Census town or city") +
      '</small></span><span class="city-population">' + escapeHtml(number.format(entry.population)) + '</span>' +
      '<svg class="city-bar" aria-hidden="true"><rect class="track" width="100%" height="5" rx="2"/>' +
      '<rect class="fill" width="' + (100 * entry.population / max).toFixed(2) + '%" height="5" rx="2"/></svg>' +
      '</button>').join("") +
    '</div><div class="city-spotlight"><h3>' + escapeHtml(city.name) + '</h3><p class="city-total">' +
    escapeHtml(number.format(city.population)) + '</p><p>Residents · Census 2011 · ' + escapeHtml(city.data_type) +
    '</p>' + demographicDetails + '<p class="city-source">' + escapeHtml(city.vintage) + '<br>' + sourceLinks(city.links) +
    (demographics?.vintage ? '<br>' + escapeHtml(demographics.vintage) + '<br>' +
      sourceLinks(demographics.links) : '') +
    '</p><div class="city-context"' + (dataset ? "" : " hidden") + '><h3>' + escapeHtml(name) + ' state context</h3><p>' +
    escapeHtml(getSpec().label + " · " + formattedPeriod(state.period) + " · " + (area[state.sector] || state.sector)) +
    '</p><p>' + (record ? '<strong>' + escapeHtml(format(record.value, state.metric)) +
      '</strong> <span>' + escapeHtml(getSpec().unit) + '</span><br>' + sourceLinks(record.meta.links) :
      'No state observation for this selection.') + '</p><p>City-level values for this indicator are unavailable.</p></div></div></div>' +
    cityTransport(city);
  if (transportExpanded && city.transport?.length) $("city-content").querySelector(".city-transport").open = true;
}

function cityTransport(first, second) {
  const key = (row) => row.metric + "|" + row.period;
  const left = new Map((first.transport || []).map((row) => [key(row), row]));
  const right = new Map((second?.transport || []).map((row) => [key(row), row]));
  const keys = [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => {
    const [metricA, periodA] = a.split("|");
    const [metricB, periodB] = b.split("|");
    return metricA.localeCompare(metricB) || periodB.localeCompare(periodA);
  });
  if (!keys.length) return "";
  const cell = (row) => row ? '<td>' + number.format(row.value) +
    '<small>' + escapeHtml(row.airport) + '<br>' +
    (row.data_type === "Derived" ? "Rounded source · Derived<br>" : "") + sourceLinks([row.source_url]) + '</small></td>' :
    '<td>Unavailable</td>';
  const rows = keys.map((k) => {
    const row = left.get(k) || right.get(k);
    const calendar = row.period.includes("-") ? "FY " : "Calendar ";
    return '<tr><th scope="row">' + escapeHtml(row.metric) + '<small>' + calendar +
      escapeHtml(row.period.replace("-", "–")) + ' · ' + escapeHtml(row.unit) + '</small></th>' +
      cell(left.get(k)) + (second ? cell(right.get(k)) : '') + '</tr>';
  }).join("");
  return '<details class="city-transport"><summary>Airport traffic and revenue</summary>' +
    '<p class="city-compare-note">The figures are for airports serving these areas. Fiscal and calendar years stay separate. ' +
    'Revenue is for the airport operator. City-wide figures and five-year city projections are unavailable.</p>' +
    '<table class="city-compare-table"><thead><tr><th scope="col">Airport indicator</th><th scope="col">' +
    escapeHtml(first.name) + '</th>' + (second ? '<th scope="col">' + escapeHtml(second.name) + '</th>' : '') +
    '</tr></thead><tbody>' + rows + '</tbody></table></details>';
}

function comparisonCity() {
  return cityData?.[state.cityPeerGeo]?.find((city) =>
    String(city.rank) === state.cityPeerRank &&
    (state.cityPeerGeo !== state.geo || city !== cityData[state.geo][state.city]));
}

function renderCityPair(primary) {
  $("city-compare").hidden = !primary;
  if (!primary) return;
  $("city-compare-primary").textContent = "First city: " + primary.name + " · " + catalogue.geographies[state.geo];
  const peerCities = (cityData[state.cityPeerGeo] || []).filter((city) =>
    state.cityPeerGeo !== state.geo || city !== primary);
  state.cityPeerRank = options($("city-peer"), [["", "Choose a second city"],
    ...peerCities.map((city) => [String(city.rank), city.name])], state.cityPeerRank);
  $("city-peer").disabled = !peerCities.length;
  const peer = comparisonCity();
  $("export-city-pair").disabled = !peer;
  const panel = $("city-compare-data");
  const transportExpanded = panel.querySelector(".city-transport")?.open;
  if (!peer) {
    panel.innerHTML = '<p class="city-empty">Choose another ranked city to compare Census figures and any verified local indicators.</p>';
    return;
  }
  const literacy = (city) => city.demographics
    ? number.format(100 * city.demographics.literate / (city.population - city.demographics.children)) + "%" : "Unavailable";
  const definition = (city) => city.definition === "UA" ? "Urban agglomeration" : "Census town or city";
  const title = (city, geo) => escapeHtml(city.name) + '<small>' + escapeHtml(catalogue.geographies[geo]) + '</small>';
  const evidence = (city) => sourceLinks([...city.links, ...(city.demographics?.links || [])]);
  const cells = (label, read) => '<tr><th scope="row">' + label + '</th><td>' + read(primary) + '</td><td>' + read(peer) + '</td></tr>';
  panel.innerHTML = '<div class="city-compare-body"><table class="city-compare-table"><caption class="sr">City comparison</caption>' +
    '<thead><tr><th scope="col">Metric</th><th scope="col">' + title(primary, state.geo) +
    '</th><th scope="col">' + title(peer, state.cityPeerGeo) + '</th></tr></thead><tbody>' +
    cells("Census area", definition) + cells("Population · 2011", (city) => number.format(city.population)) +
    cells("Children aged 0–6 · 2011", (city) => city.demographics ? number.format(city.demographics.children) : "Unavailable") +
    cells("Literacy age 7+ · 2011", literacy) + cells("Census sources", evidence) +
    '</tbody></table><p class="city-compare-note">Check the area definition when comparing a city with an urban agglomeration.</p>' +
    cityTransport(primary, peer) + '</div>';
  if (transportExpanded && (primary.transport?.length || peer.transport?.length)) {
    panel.querySelector(".city-transport").open = true;
  }
}

function renderOutlook() {
  if (!outlookData || renderedOutlook === state.geo) return;
  renderedOutlook = state.geo;
  const geo = state.geo;
  const current = Object.hasOwn(catalogue.geographies, geo);
  $("outlook-state").value = current ? geo : "";
  const result = outlookData.states[geo];
  const context = outlookData.projects?.[geo];
  $("project-context").hidden = !context;
  if (context) {
    $("project-context").innerHTML = '<h3>Official project update</h3><p><strong>' + escapeHtml(context.title) +
      '</strong> · ' + escapeHtml(context.date) + '</p><p>' + escapeHtml(context.summary) + ' ' +
      sourceLinks([context.url]) + '</p><p>Project announcements are tracked separately from model inputs.</p>';
  }
  if (!result) {
    $("outlook-content").innerHTML = '<p class="outlook-note">' + escapeHtml(!current
      ? "Choose a current state or union territory."
      : outlookData.reason || "This area lacks the recent, comparable annual history required for the model.") +
      " A comparable annual city series is also unavailable.</p>";
    return;
  }
  const percent = (value) => number.format(value) + "%";
  const v = outlookData.validation;
  const name = catalogue.geographies[geo];
  const observed = escapeHtml(result.last.replace("-", "–"));
  const nominal = percent(outlookData.target_coverage * 100);
  const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
  $("outlook-content").innerHTML = '<div class="outlook-grid"><div class="outlook-summary"><h3>' +
    escapeHtml(name) + '</h3><strong>' + percent(result.annual_rate) + '</strong><p>Modelled average annual growth over five years</p>' +
    '<div class="outlook-interactive" aria-busy="true"><p class="chart-hint">Loading the outlook chart…</p></div>' + '<p>Dot · ' + observed + ' observation<br>Dashed line · model path<br>Shading · ' +
    nominal + ' target prediction interval</p></div><div class="outlook-values"><table><caption class="sr">' +
    escapeHtml(name) + ' economic output in ₹ crore at 2011–12 prices</caption>' +
    '<thead><tr><th scope="col">Fiscal year</th><th scope="col">Output</th><th scope="col">Model interval</th></tr></thead><tbody>' +
    '<tr><th scope="row">' + observed + '<small>Official</small></th><td>' + rupees.format(result.observed) + '</td><td>—</td></tr>' +
    result.points.map(({ period, value, low, high }) => '<tr><th scope="row">' +
      escapeHtml(period.replace("-", "–")) + '<small>Modelled</small></th><td>' + rupees.format(value) +
      '</td><td>' + rupees.format(low) + '–' + rupees.format(high) + '</td></tr>').join("") +
    '</tbody></table></div></div><p class="outlook-note">The year-five backtest across ' + v[5].n +
    ' areas had ' + percent(v[5].error) + ' average error, versus ' + percent(v[5].baseline) +
    ' for flat output. The model’s year-one error was ' + percent(v[1].error) + ' versus ' +
    percent(v[1].baseline) + ' for flat output. Year-five intervals covered ' + percent(v[5].coverage * 100) +
    ' of held-out observations. For this area, the year-five backtest error was ' + percent(result.five_year_error) +
    '. Comparable annual city data are unavailable.</p><p class="outlook-note">' + escapeHtml(result.vintage) + ' · ' +
    sourceLinks([result.source]) + '</p>';
  const host = $("outlook-content");
  const chart = host.querySelector(".outlook-interactive");
  chartModule ||= import("./chart.js");
  chartModule.then(({ outlookMarkup, bindOutlook }) => {
    if (!chart.isConnected) return;
    chart.innerHTML = outlookMarkup(result, name, escapeHtml);
    bindOutlook(host, result, exactNumber);
  }).catch(() => {
    if (chart.isConnected) chart.textContent = "The chart is unavailable. Use the outlook table below.";
  }).finally(() => chart.removeAttribute("aria-busy"));
}

function renderReleases(report) {
  const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
  $("release-watch").hidden = false;
  $("release-watch").innerHTML = '<h3>Official release check</h3><p>Checked ' +
    escapeHtml(date.format(new Date(report.checked_on))) + ' IST. A new release needs review before it changes the data.</p>' +
    '<ul>' + report.sources.map((row) => '<li>' + escapeHtml(row.name) + ' · ' + escapeHtml(row.status) +
      (row.latest_reference_month ? ' · Latest reference month ' + escapeHtml(row.latest_reference_month) : '') +
      (row.latest_release ? ' · Latest publication ' + escapeHtml(row.latest_release) : '') +
      ' ' + sourceLinks([row.url]) + '</li>').join("") + '</ul>' +
    (report.items.length ? '<details><summary>Relevant releases found</summary><ul>' +
      report.items.map((row) => '<li>' + escapeHtml(row.title) + (row.released_on ? ' · ' + escapeHtml(row.released_on) : '') +
        ' ' + sourceLinks([row.url]) + '</li>').join("") +
      '</ul></details>' : '');
}

function render(focusTarget = "") {
  if (!dataset) return;
  const ranks = getRankings();
  renderRankings(ranks);
  renderState(ranks.ranked);
  renderCities();
  renderOutlook();
  $("survey-latest").hidden = catalogue.scope === "synthetic-demo" || !["mpce", "ppp"].includes(state.metric);
  if (focusTarget) document.querySelector(focusTarget)?.focus();
}

function changePeriod(period) {
  if (!getSpec().periods.includes(period)) return;
  state.period = period;
  syncTime();
  cancelAnimationFrame(drawFrame);
  drawFrame = requestAnimationFrame(() => render());
}

function chooseState(geo, refocus = false) {
  if (!Object.hasOwn(catalogue.geographies, geo) && !Object.hasOwn(metricGeographies(), geo)) return;
  if (geo === state.peer) state.peer = "";
  state.geo = geo;
  if (Object.hasOwn(catalogue.geographies, geo)) state.currentGeo = geo;
  state.city = 0;
  state.citySearch = $("city-search").value = "";
  state.cityType = $("city-type").value = "";
  if (dataset) syncTime();
  render(refocus ? '[data-geo="' + CSS.escape(geo) + '"]' : "");
}

function csvCell(value) {
  const safe = typeof value === "string" && /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : String(value ?? "");
  return '"' + safe.replaceAll('"', '""') + '"';
}

const csvHeader = ["State or UT", "City or urban area", "Geography type", "Indicator", "Period", "Area",
  "HCES imputation", "Value", "Unit", "Rank before display filters", "Data availability", "Evidence type", "Source",
  "Source URL", "Additional source URLs", "Release or source row", "Retrieved on", "Calculated on",
  "Release status", "PPP factor", "PPP factor year", "PPP factor retrieved on", "Notes"];

function stateCsvRow(spec, geo, period, sector, imputation, record, rank = "") {
  const meta = record?.meta || {};
  const [link = "", ...links] = meta.links || [];
  return [placeName(geo, spec), "", Object.hasOwn(catalogue.geographies, geo) ? "State or UT" : "Historical state or UT",
    spec.label, period, area[sector] || sector,
    spec.imputation ? imputation : "", record?.value, spec.unit, rank, record ? "Available" : "No observation",
    meta.data_type, meta.source_name, link, links.join(" | "), meta.vintage,
    spec.id === "real" ? "" : meta.retrieved_on, spec.id === "real" ? meta.retrieved_on : "",
    meta.canonical_status, meta.ppp_factor, meta.ppp_factor_year, meta.factor_retrieved_on,
    [...new Set([record ? "" : "No source observation for this selection.", spec.note, meta.caveat].filter(Boolean))].join(" ")];
}

function cityCsvRows(geo, city) {
  const prefix = [catalogue.geographies[geo], city.name, city.definition === "UA" ? "Urban agglomeration" : "Census town or city"];
  const row = (indicator, value, unit, type, retrieved, notes, rank = "", source = city) => {
    const [link = "", ...links] = source.links || city.links;
    return [...prefix, indicator, "2011", "", "", value, unit, rank, "Available", type,
      city.source_name, link, links.join(" | "), source.vintage || city.vintage, retrieved, "", "", "", "", "", notes];
  };
  const rows = [row("Census population", city.population, "Residents", city.data_type, city.retrieved_on,
    "Ranked by Census 2011 population within the state or UT.", city.rank)];
  if (city.demographics) {
    const { children, literate, retrieved_on } = city.demographics;
    rows.push(row("Children aged 0–6", children, "Residents", "Official", retrieved_on, "Census PCA P_06.", "", city.demographics));
    rows.push(row("Literacy age 7+", 100 * literate / (city.population - children), "Percent", "Derived",
      retrieved_on, "100 × P_LIT / (TOT_P − P_06).", "", city.demographics));
  }
  for (const item of city.transport || []) {
    rows.push([prefix[0], city.name, "Airport serving city", item.metric, item.period, "", "", item.value, item.unit,
      "", "Available", item.data_type, item.source_name, item.source_url, "", item.vintage, item.retrieved_on,
      "", "", "", "", "", item.airport + ". " + item.notes]);
  }
  return rows;
}

function downloadCsv(rows, name) {
  const payload = [csvHeader, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob(["\ufeff", payload], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "india-ppp-report-" + name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  const exports = $("exports");
  const focusWasInside = exports.contains(document.activeElement);
  exports.open = false;
  if (focusWasInside) exports.querySelector("summary").focus();
  $("export-status").textContent = "CSV ready. " + rows.length + " rows.";
}

function exportView(singleState) {
  const rankings = getRankings();
  const geos = singleState ? [state.geo] : visibleRankingRows(rankings).map(({ geo }) => geo);
  const rows = geos.map((geo) => stateCsvRow(getSpec(), geo, state.period, state.sector, state.imputation,
    observation(geo), rankings.ranked.get(geo)));
  downloadCsv(rows, [singleState ? state.geo : "comparison", state.metric, state.period].join("-"));
}

async function exportFull() {
  $("export-full").disabled = true;
  $("export-status").textContent = "Preparing the full dataset.";
  try {
    const [tables, cities] = await Promise.all([
      Promise.all(catalogue.metrics.map((spec) => loadMetric(spec.id))),
      catalogue.localCities ? loadMetric("local-cities") : {},
    ]);
    const rows = catalogue.metrics.flatMap((spec, i) => {
      const { points, metadata } = tables[i];
      const ordered = [...points].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) ||
        a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]));
      return ordered.map(([geo, period, sector, imputation, value, meta]) =>
        stateCsvRow(spec, geo, period, sector, imputation, { value, meta: metadata[meta] }));
    });
    for (const [geo, entries] of Object.entries(cities)) {
      rows.push(...entries.flatMap((city) => cityCsvRows(geo, city)));
    }
    downloadCsv(rows, "full");
  } catch {
    showError("The full CSV could not be created because a data file failed to load. Refresh and try again.");
    $("export-status").textContent = "Full CSV unavailable.";
  } finally {
    $("export-full").disabled = false;
  }
}

function bind() {
  const railToggle = $("rail-toggle");
  const rail = $("rail-nav");
  function setRail(expanded) {
    rail.hidden = !expanded;
    document.body.classList.toggle("rail-collapsed", !expanded);
    railToggle.setAttribute("aria-expanded", String(expanded));
    railToggle.setAttribute("aria-label", expanded ? "Collapse navigation" : "Expand navigation");
  }
  railToggle.hidden = false;
  railToggle.addEventListener("click", () => setRail(rail.hidden));
  rail.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      railToggle.focus();
      setRail(false);
    }
  });

  const exports = $("exports");
  const exportSummary = exports.querySelector("summary");
  exports.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && exports.open) {
      exports.open = false;
      exportSummary.focus();
      event.preventDefault();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    for (const popup of document.querySelectorAll(".chart-popup:not([hidden])")) {
      popup.dataset.dismissed = "";
      popup.hidden = true;
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (exports.open && !exports.contains(event.target)) exports.open = false;
  });
  for (const cadence of ["annual", "monthly"]) {
    $(cadence).addEventListener("click", () => {
      if (state.cadence === cadence) return;
      state.cadence = cadence;
      state.allYears = false;
      state.metric = cadence === "monthly" ? "cpi12" : "mpce";
      if (cadence === "monthly") state.sector = "combined";
      else state.sector = "urban";
      syncChooser();
      chooseMetric(false);
    });
  }
  $("metric").addEventListener("change", (event) => {
    state.metric = event.target.value;
    chooseMetric();
  });
  for (const [id, metric] of [["recent-survey", "mpce"], ["historical-survey", "nss"]]) {
    $(id).addEventListener("click", () => {
      if (state.metric === metric) return;
      state.metric = metric;
      if (metric === "nss") {
        const historical = state.geo + "_undivided";
        if (Object.hasOwn(metricGeographies(), historical)) {
          state.geo = historical;
          state.city = 0;
        }
      }
      syncChooser();
      chooseMetric(false);
    });
  }
  $("sector").addEventListener("change", (event) => { state.sector = event.target.value; syncTime(); render(); });
  $("imputation").addEventListener("change", (event) => { state.imputation = event.target.value; syncTime(); render(); });
  $("time").addEventListener("input", () =>
    changePeriod((state.cadence === "monthly" ? timePeriods() : availablePeriods())[Number($("time").value)]));
  $("period").addEventListener("change", (event) => changePeriod(event.target.value));
  $("apply-chart-period").addEventListener("click", (event) => {
    const button = event.currentTarget;
    if (!dataset || button.getAttribute("aria-disabled") === "true") return;
    changePeriod(button.dataset.period);
    $("chart-announcement").textContent = "Table and CSV period: " + formattedPeriod(state.period);
  });
  $("year").addEventListener("change", (event) => {
    const periods = getSpec().periods.filter((period) => period.startsWith(event.target.value));
    const sameMonth = event.target.value + state.period.slice(4);
    const available = periods.filter((period) => observation(state.geo, period));
    changePeriod(available.includes(sameMonth) ? sameMonth : available.at(-1) ??
      (periods.includes(sameMonth) ? sameMonth : periods.at(-1)));
  });
  $("search").addEventListener("input", (event) => {
    state.search = event.target.value.trim();
    if (dataset) renderRankings(getRankings());
  });
  $("state-type").addEventListener("change", (event) => {
    state.stateType = event.target.value;
    if (dataset) renderRankings(getRankings());
  });
  $("sort").addEventListener("click", () => { state.ascending = !state.ascending; if (dataset) renderRankings(getRankings()); });
  $("all-states").addEventListener("click", () => { state.showAll = !state.showAll; if (dataset) renderRankings(getRankings()); });
  $("state").addEventListener("change", (event) => chooseState(event.target.value));
  $("city-state").addEventListener("change", (event) => chooseState(event.target.value, false));
  $("city-search").addEventListener("input", (event) => { state.citySearch = event.target.value.trim(); renderCities(); });
  $("city-type").addEventListener("change", (event) => { state.cityType = event.target.value; renderCities(); });
  $("city-peer-state").addEventListener("change", (event) => {
    state.cityPeerGeo = event.target.value;
    state.cityPeerRank = "";
    renderCities();
  });
  $("city-peer").addEventListener("change", (event) => { state.cityPeerRank = event.target.value; renderCities(); });
  $("outlook-state").addEventListener("change", (event) => chooseState(event.target.value));
  $("rank-range").addEventListener("click", (event) => {
    const option = event.target.closest("button[data-range]");
    if (!option || !dataset) return;
    for (const button of $("rank-range").children) {
      button.setAttribute("aria-pressed", String(button === option));
    }
    renderNearby(getRankings().ranked);
  });
  $("nearby-list").addEventListener("click", (event) => {
    const row = event.target.closest("button[data-compare]");
    if (!row || row.disabled || !dataset || $("comparison").getAttribute("aria-busy") === "true") return;
    const id = row.dataset.compare;
    $("peer").value = state.peer === id ? "" : id;
    $("peer").dispatchEvent(new Event("change"));
    const next = [...$("nearby-list").children].find(button => button.dataset.compare === id);
    next?.focus({preventScroll:true});
  });
  $("peer").addEventListener("change", (event) => { state.peer = event.target.value; if (dataset) renderState(getRankings().ranked); });
  $("swap-states").addEventListener("click", () => {
    if (!dataset || !state.peer) return;
    const peer = state.peer;
    state.peer = state.geo;
    chooseState(peer);
  });
  $("chart-window").addEventListener("click", () => { state.allYears = !state.allYears; renderChart(); });
  $("ranking").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-geo]");
    if (button) chooseState(button.dataset.geo, event.detail === 0);
  });
  $("city-content").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-city]");
    if (button) {
      state.city = Number(button.dataset.city);
      render(event.detail === 0 ? '[data-city="' + state.city + '"]' : "");
    }
  });
  $("export").addEventListener("click", () => exportView(false));
  $("export-state").addEventListener("click", () => exportView(true));
  $("export-evidence").addEventListener("click", () => {
    const geos = state.peer ? [state.geo, state.peer] : [state.geo];
    downloadCsv(geos.map((geo) => stateCsvRow(getSpec(), geo, state.period, state.sector, state.imputation,
      observation(geo))), "displayed-state-values");
  });
  $("export-full").addEventListener("click", exportFull);
  $("export-city").addEventListener("click", () => {
    const city = cityData?.[state.geo]?.[state.city];
    if (city) downloadCsv(cityCsvRows(state.geo, city), state.geo + "-city-" + city.rank + "-2011");
  });
  $("export-city-pair").addEventListener("click", () => {
    const primary = cityData?.[state.geo]?.[state.city];
    const peer = comparisonCity();
    if (primary && peer) {
      downloadCsv([...cityCsvRows(state.geo, primary), ...cityCsvRows(state.cityPeerGeo, peer)], "city-comparison");
    }
  });
  function syncNavigation() {
    const hash = location.hash;
    const section = hash === "#comparison" ? "#overview" :
      hash === "#main" || !hash ? "#overview" : hash;
    for (const item of document.querySelectorAll(".rail nav a")) {
      const active = item.getAttribute("href") === section;
      item.classList.toggle("active", active);
      if (active) item.setAttribute("aria-current", "location");
      else item.removeAttribute("aria-current");
    }
  }
  syncNavigation();
  window.addEventListener("hashchange", syncNavigation);
}

function loadOnView(id, file, onData, onError) {
  const section = $(id);
  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    loadMetric(file).then(onData).catch(onError);
  }, { rootMargin: "100px" });
  observer.observe(section);
}

async function start() {
  $("retry-data").onclick = () => location.reload();
  if (location.protocol === "file:") {
    $("scope-tag").textContent = "Local server required";
    $("retry-data").hidden = true;
    $("local-server-link").hidden = false;
    showError("This file needs the project’s local preview server. Start the server and open the preview link.");
    return;
  }
  try {
    catalogue = await AtlasData.open();
    resolveSelection();
    $("scope-tag").innerHTML = "<span></span>" + (catalogue.scope === "synthetic-demo" ? "Synthetic demo" :
      catalogue.localCities ? "Local research preview" : "State research view");
    options($("state"), Object.entries(catalogue.geographies), state.geo);
    options($("city-state"), [["", "Choose a current state or UT"], ...Object.entries(catalogue.geographies)], state.geo);
    bind();
    syncChooser();
    await chooseMetric(true);
    for (const id of ["annual", "monthly", "metric", "sector", "imputation", "search", "sort", "state", "state-type", "peer"]) {
      $(id).disabled = false;
    }
    for (const cadence of ["annual", "monthly"]) {
      $(cadence).disabled = !catalogue.metrics.some((metric) => metric.cadence === cadence);
    }
    performance.mark("atlas-state-controls");
    $("cities-nav").hidden = $("cities").hidden = !catalogue.localCities;
    $("metric").parentElement.hidden = catalogue.metrics.length < 2;
    document.querySelector(".selector-head").hidden = $("monthly").disabled;
    if (catalogue.localCities) {
      loadOnView("cities", "local-cities", (cities) => {
        cityData = cities;
        options($("city-peer-state"), [["", "Choose a state or UT"],
          ...Object.entries(catalogue.geographies).filter(([geo]) => cityData[geo]?.length)], "");
        $("city-filters").hidden = false;
        for (const id of ["city-state", "city-search", "city-type"]) $(id).disabled = false;
        renderCities();
      }, () => { $("city-content").textContent = "City profiles could not be loaded. Refresh to try again."; });
      if (catalogue.stateOutlook) {
        $("outlook-nav").hidden = $("outlook").hidden = false;
        loadOnView("outlook", "state-outlook", (outlook) => {
          outlookData = outlook;
          options($("outlook-state"), [["", "Choose a current state or UT"], ...Object.entries(catalogue.geographies)], state.geo);
          $("outlook-state").disabled = false;
          renderOutlook();
        }, () => { $("outlook-content").textContent = "The state outlook could not be loaded. Refresh to try again."; });
      }
      if (catalogue.releaseWatch) {
        $("release-watch").hidden = false;
        $("release-watch").textContent = "Loading the official release check…";
        loadOnView("release-watch", "release-watch", renderReleases, () => {
          $("release-watch").textContent = "The latest release report could not be loaded. Refresh to try again.";
        });
      }
    } else {
      $("export-city").hidden = true;
    }
    $("export-full").disabled = false;
  } catch {
    $("comparison").setAttribute("aria-busy", "false");
    $("scope-tag").textContent = "Data unavailable";
    showError("The dashboard could not load its catalogue. Start it with the repository’s preview command.");
  }
}

start();

