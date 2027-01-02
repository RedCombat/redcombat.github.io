(() => {
  "use strict";

  const STATUS_STORAGE_KEY = "ghostjob_radar_status_v1";
  const SKILLS_STORAGE_KEY = "ghostjob_radar_skills_v1";

  const SKILL_ALIASES = {
    sklearn: "scikit-learn",
    "scikit learn": "scikit-learn",
    postgres: "postgresql",
    k8s: "kubernetes",
    genai: "llms",
    "gen ai": "llms",
    llm: "llms",
    powerbi: "power bi",
    pyspark: "spark",
    etl: "etl/elt",
    elt: "etl/elt",
    cicd: "ci/cd",
    "a/b": "a/b testing",
  };

  const PAGE_SIZE = 100;
  const RADIUS_STOPS = [10, 25, 50, 100, 250, 500, Infinity];
  const EARTH_RADIUS_MILES = 3958.8;

  const DEFAULT_TRACKS = [
    { id: "CS", label: "CS / SWE", short_label: "CS", color: "#f472b6", group: "engineering", group_label: "Software & Systems" },
    { id: "DA", label: "DA", short_label: "DA", color: "#38bdf8", group: "data", group_label: "Data & Analytics" },
    { id: "DE", label: "DE", short_label: "DE", color: "#34d399", group: "data", group_label: "Data & Analytics" },
    { id: "DS", label: "DS", short_label: "DS", color: "#a78bfa", group: "data", group_label: "Data & Analytics" },
    { id: "AE", label: "AE", short_label: "AE", color: "#fbbf24", group: "data", group_label: "Data & Analytics" },
  ];

  const EXP_BUCKET_FIRST_JOB = "First Job (0–1 yr)";
  const EXP_BUCKET_JUNIOR = "Junior (1–2 yr)";
  const EXP_BUCKET_MID = "Mid (3–4 yr)";
  const EXP_BUCKET_SENIOR = "Senior (5+ yr)";
  const EXP_BUCKET_UNSPECIFIED = "Unspecified";

  const INTERN_ELIG_REQUIRES_ENROLLMENT = "Requires Enrollment";
  const INTERN_ELIG_GRAD_ONLY = "Grad-Degree Only";
  const INTERN_ELIG_RECENT_GRAD_OK = "Recent Grad OK";
  const INTERN_ELIG_UNCLEAR = "Unclear (Check Posting)";

  const state = {
    data: null,
    citiesData: null,
    cityIndex: null,
    tracks: DEFAULT_TRACKS,
    trackMap: {},
    dataRoleIds: new Set(["DA", "DE", "DS", "AE"]),

    // Primary search controls
    search: "",
    whereMode: "ANYWHERE", // "ANYWHERE" | "REMOTE" | "RADIUS" | "HYBRID_ONSITE"
    radiusCityQuery: "San Antonio, TX",
    radiusCenter: null,    // { lat, lon, label } | null
    radiusIndex: 2,        // index into RADIUS_STOPS -> 50 mi default
    radiusIncludeRemote: false,
    role: "ALL",

    // Secondary filters (More Filters drawer + quick exp pill row)
    level: EXP_BUCKET_FIRST_JOB,
    minSalary: 0,
    includeUndisclosedSalary: true,
    statusFilter: "ACTIVE", // "ACTIVE" | "saved" | "applied" | "hidden" | "ALL"
    maxScore: 100,
    mySkillsRaw: "",
    mySkills: [],
    sortBy: "ghost_score",
    sortDir: "asc",
    drawerOpen: false,

    // Table & widget state
    visibleLimit: PAGE_SIZE,
    expandedUid: null,
    skillMetric: "count", // "count" | "pct"
    picksScope: "all",    // "all" | "data"
    picksAllowJunior: false,
    picksIncludeSenior: false,
    picksIncludeInterns: false,
    picksShowEnrollment: false,
    showGradDegreeRoles: false,
    statuses: {},         // canonicalKey -> "saved" | "applied" | "hidden"
  };

  const SENIOR_GUARD_RE = /\b(?:staff|principal|lead|director|senior|sr\.?|vp|head\s+of|manager)\b/i;
  const INTERN_PHD_RE = /\b(?:ph\.?d\.?|doctorate|intern(?:ship)?|co-?op|masters[\s-]only|m\.?s\.?[\s-]only)\b/i;
  const SALES_ENG_RE = /\b(?:sales|account)\s+engineer\b/i;

  const TIER_META = [
    { key: "Low", label: "Low (0–24)", color: "#22c55e" },
    { key: "Moderate", label: "Moderate", color: "#f59e0b" },
    { key: "Elevated", label: "Elevated", color: "#f97316" },
    { key: "High", label: "High (75+)", color: "#ef4444" },
  ];

  const el = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || "#38bdf8").replace("#", "");
    if (clean.length !== 6) return `rgba(56, 189, 248, ${alpha})`;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  // ---------- Offline City/State/ZIP Lookup + Haversine Distance ----------

  function normalizeGeoToken(str) {
    return String(str || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/^[ ,.-]+|[ ,.-]+$/g, "");
  }

  function buildCityIndex(raw) {
    const idx = {
      cities: [],
      byCityState: new Map(),
      byCityOnly: new Map(),
      byStateAbbr: new Map(),
      stateNameToAbbr: new Map(),
      aliases: new Map(),
      zipPrefixes: raw?.zip_prefixes || {},
    };

    const states = raw?.states || {};
    Object.entries(states).forEach(([abbr, info]) => {
      const ab = abbr.toUpperCase();
      const entry = { lat: Number(info.lat), lon: Number(info.lon), label: info.name };
      idx.byStateAbbr.set(ab, entry);
      idx.stateNameToAbbr.set(normalizeGeoToken(info.name), ab);
    });

    (raw?.cities || []).forEach((c) => {
      const st = String(c.state || "").toUpperCase();
      const label = `${c.name}, ${st}`;
      const entry = { lat: Number(c.lat), lon: Number(c.lon), label, name: c.name, state: st };
      idx.cities.push(entry);
      idx.byCityState.set(`${normalizeGeoToken(c.name)}|${st}`, entry);
      if (!idx.byCityOnly.has(normalizeGeoToken(c.name))) {
        idx.byCityOnly.set(normalizeGeoToken(c.name), entry);
      }
    });

    Object.entries(raw?.aliases || {}).forEach(([alias, target]) => {
      const hit = resolveGeoQuery(target, idx);
      if (hit) idx.aliases.set(normalizeGeoToken(alias), hit);
    });

    return idx;
  }

  function resolveStateAbbr(tok, idx) {
    const cleaned = normalizeGeoToken(tok).replaceAll(".", "");
    if (!cleaned) return null;
    const up = cleaned.toUpperCase();
    if (idx.byStateAbbr.has(up)) return up;
    if (idx.stateNameToAbbr.has(cleaned)) return idx.stateNameToAbbr.get(cleaned);
    if (cleaned === "dc") return "DC";
    return null;
  }

  function resolveGeoQuery(query, idx = state.cityIndex) {
    if (!idx) return null;
    const raw = String(query || "").trim();
    if (!raw) return null;

    if (/^\d{5}$/.test(raw)) {
      const pref = raw.slice(0, 3);
      const hit = idx.zipPrefixes[pref];
      if (hit) return { lat: Number(hit[0]), lon: Number(hit[1]), label: `${hit[2]} (${raw})` };
      return null;
    }

    const n = normalizeGeoToken(raw);
    if (idx.aliases.has(n)) return idx.aliases.get(n);

    const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const cTok = normalizeGeoToken(parts[0]);
      const st = resolveStateAbbr(parts[1], idx);
      if (st && idx.byCityState.has(`${cTok}|${st}`)) return idx.byCityState.get(`${cTok}|${st}`);
      if (idx.aliases.has(cTok)) return idx.aliases.get(cTok);
      if (st && idx.byStateAbbr.has(st)) return idx.byStateAbbr.get(st);
    }

    if (idx.byCityOnly.has(n)) return idx.byCityOnly.get(n);
    const st = resolveStateAbbr(n, idx);
    if (st && idx.byStateAbbr.has(st)) return idx.byStateAbbr.get(st);
    return null;
  }

  function suggestCities(query, limit = 8) {
    const idx = state.cityIndex;
    if (!idx) return [];
    const q = normalizeGeoToken(query);
    if (!q) {
      return [
        "San Antonio, TX",
        "Austin, TX",
        "Dallas, TX",
        "Houston, TX",
        "San Francisco, CA",
        "Seattle, WA",
        "New York, NY",
        "Boston, MA",
      ]
        .map((lbl) => resolveGeoQuery(lbl, idx))
        .filter(Boolean);
    }

    if (/^\d{3,5}$/.test(q)) {
      const pref = q.slice(0, 3);
      const hit = idx.zipPrefixes[pref];
      return hit ? [{ lat: Number(hit[0]), lon: Number(hit[1]), label: `${hit[2]}`, sub: `ZIP ${pref}xx` }] : [];
    }

    const starts = [];
    const contains = [];
    for (const c of idx.cities) {
      const low = c.label.toLowerCase();
      if (low.startsWith(q) || c.name.toLowerCase().startsWith(q)) {
        starts.push(c);
      } else if (low.includes(q)) {
        contains.push(c);
      }
      if (starts.length >= limit) break;
    }
    return [...starts, ...contains].slice(0, limit);
  }

  function haversineMiles(lat1, lon1, lat2, lon2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function jobDistanceMiles(job, center) {
    if (!center || center.lat == null || center.lon == null) return null;
    if (Array.isArray(job.geo_points) && job.geo_points.length > 0) {
      let minDist = Infinity;
      for (const pt of job.geo_points) {
        const d = haversineMiles(center.lat, center.lon, pt[0], pt[1]);
        if (d < minDist) minDist = d;
      }
      return Number.isFinite(minDist) ? minDist : null;
    }
    if (job.lat == null || job.lon == null) return null;
    return haversineMiles(center.lat, center.lon, Number(job.lat), Number(job.lon));
  }

  function currentRadiusMiles() {
    return RADIUS_STOPS[state.radiusIndex] ?? Infinity;
  }

  function formatRadiusLabel(miles) {
    return Number.isFinite(miles) ? `${miles} mi` : "Anywhere";
  }

  // ---------- Local Storage (Skills + Saved/Applied/Hidden) ----------

  function parseMySkills(raw) {
    const seen = new Set();
    const out = [];
    String(raw || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((tok) => {
        const lower = tok.toLowerCase();
        const canonical = SKILL_ALIASES[lower] || lower;
        if (!seen.has(canonical)) {
          seen.add(canonical);
          out.push(canonical);
        }
      });
    return out;
  }

  function loadMySkills() {
    try {
      const raw = localStorage.getItem(SKILLS_STORAGE_KEY) || "";
      state.mySkillsRaw = raw;
      state.mySkills = parseMySkills(raw);
    } catch {
      state.mySkillsRaw = "";
      state.mySkills = [];
    }
  }

  function saveMySkills(raw) {
    state.mySkillsRaw = raw;
    state.mySkills = parseMySkills(raw);
    try {
      localStorage.setItem(SKILLS_STORAGE_KEY, raw);
    } catch {
      // Ignore storage errors
    }
  }

  function computeSkillMatch(job) {
    const total = state.mySkills.length;
    if (!total) return { matched: 0, total: 0, ratio: 0 };
    const jobSet = new Set((job.skills || []).map((s) => String(s).toLowerCase()));
    let matched = 0;
    for (const sk of state.mySkills) {
      if (jobSet.has(sk)) matched++;
    }
    return { matched, total, ratio: matched / total };
  }

  function loadStatuses() {
    try {
      const raw = localStorage.getItem(STATUS_STORAGE_KEY);
      state.statuses = raw ? JSON.parse(raw) : {};
    } catch {
      state.statuses = {};
    }
  }

  function saveStatuses() {
    try {
      localStorage.setItem(STATUS_STORAGE_KEY, JSON.stringify(state.statuses));
    } catch {
      // Ignore storage quota/private-mode errors
    }
  }

  function jobStatusKey(job) {
    return job.url || job.job_uid;
  }

  function getJobStatus(job) {
    return state.statuses[jobStatusKey(job)] || "";
  }

  function setJobStatus(job, status) {
    const key = jobStatusKey(job);
    if (state.statuses[key] === status) {
      delete state.statuses[key];
    } else {
      state.statuses[key] = status;
    }
    saveStatuses();
  }

  // ---------- Formatters ----------

  function formatAge(days) {
    const d = Number(days) || 0;
    if (d >= 365) {
      const yrs = Math.floor(d / 365);
      return `<span class="age-zombie" title="Open for ${d.toLocaleString("en-US")} days">${yrs}y+ open</span>`;
    }
    return `${d}d`;
  }

  function formatAgePlain(days) {
    const d = Number(days) || 0;
    if (d >= 365) {
      const yrs = Math.floor(d / 365);
      return `${d.toLocaleString("en-US")}d (${yrs}y+ open)`;
    }
    return `${d}d`;
  }

  function formatMoney(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
    return "$" + Math.round(Number(val)).toLocaleString("en-US");
  }

  function formatSalaryRange(job) {
    const min = job.salary_min;
    const max = job.salary_max;
    if (min == null && max == null) return '<span class="dim">Not listed</span>';
    const fmt = (v) => {
      const n = Number(v);
      return job.salary_period === "hour"
        ? `$${Math.round(n)}/hr`
        : `$${Math.round(n / 1000)}k`;
    };
    if (min != null && max != null) return `${fmt(min)}–${fmt(max)}`;
    return fmt(min ?? max);
  }

  function median(nums) {
    if (!nums.length) return null;
    const sorted = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 !== 0
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  }

  function scoreColor(score) {
    if (score <= 24) return "#22c55e";
    if (score <= 49) return "#f59e0b";
    if (score <= 74) return "#f97316";
    return "#ef4444";
  }

  function formatShortDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  function getTrackBadge(roleId) {
    const t = state.trackMap[roleId] || { id: roleId, label: roleId, short_label: roleId, color: "#94a3b8" };
    const bg = hexToRgba(t.color, 0.14);
    const bd = hexToRgba(t.color, 0.38);
    return `<span class="badge-role" style="background:${bg};color:${escapeHtml(t.color)};border:1px solid ${bd};">${escapeHtml(t.short_label || t.id)}</span>`;
  }

  function workModeTag(job) {
    const wm = job.work_mode || (job.is_remote ? "Remote" : "On-site");
    if (wm === "Remote") return '<span class="tag-remote">Remote</span>';
    if (wm === "Hybrid") return '<span class="tag-hybrid">Hybrid</span>';
    return '<span class="tag-onsite">On-site</span>';
  }

  function distanceTag(distMiles) {
    if (distMiles === null || distMiles === undefined || !Number.isFinite(distMiles)) return "";
    const rounded = distMiles < 10 ? Math.round(distMiles) : Math.round(distMiles);
    return `<span class="tag-distance">${rounded === 0 ? "&lt;1 mi" : `${rounded.toLocaleString("en-US")} mi`}</span>`;
  }

  function jobExpBucket(job) {
    return job.exp_bucket || EXP_BUCKET_UNSPECIFIED;
  }

  function expBadgeText(job) {
    const eb = jobExpBucket(job);
    const minY = job.min_years_exp;
    if (eb === EXP_BUCKET_FIRST_JOB) return minY === 0 ? "0 yrs" : "0–1 yrs";
    if (eb === EXP_BUCKET_JUNIOR) return minY === 2 ? "2+ yrs" : "1–2 yrs";
    if (eb === EXP_BUCKET_MID) return minY != null && minY >= 3 ? `${minY}+ yrs` : "3–4 yrs";
    if (eb === EXP_BUCKET_SENIOR) return minY != null && minY >= 5 ? `${minY}+ yrs` : "5+ yrs";
    return "Exp not listed";
  }

  function levelTag(job) {
    if (typeof job === "string") {
      const cls = job === "Entry / New Grad" ? "tag-level tag-entry" : "tag-level";
      return `<span class="${cls}">${escapeHtml(job)}</span>`;
    }
    const eb = jobExpBucket(job);
    let cls = "tag-level tag-exp-unspec";
    if (eb === EXP_BUCKET_FIRST_JOB) cls = "tag-level tag-exp-first";
    else if (eb === EXP_BUCKET_JUNIOR) cls = "tag-level tag-exp-junior";
    else if (eb === EXP_BUCKET_MID) cls = "tag-level tag-exp-mid";
    else if (eb === EXP_BUCKET_SENIOR) cls = "tag-level tag-exp-senior";

    const badge = `<span class="${cls}" title="${escapeHtml(eb)}${job.min_years_exp != null ? ` (parsed min ${job.min_years_exp} yr)` : ""}${job.preferred_years_exp != null ? ` · pref ${job.preferred_years_exp}+ yr` : ""}${job.exp_reason ? ` — ${escapeHtml(job.exp_reason)}` : ""}">${escapeHtml(expBadgeText(job))}</span>`;
    const cohort = job.cohort_year
      ? ` <span class="tag-level tag-cohort" title="${escapeHtml(job.cohort_year)} new-grad cohort">${escapeHtml(job.cohort_year)} Grad</span>`
      : "";
    return badge + cohort + degreeLevelTag(job) + internshipEligibilityTag(job);
  }

  function isGradDegreeOnlyJob(job) {
    return Boolean(job.is_grad_degree_only || job.degree_level);
  }

  function degreeLevelTag(job) {
    if (isInternshipJob(job) || !isGradDegreeOnlyJob(job)) return "";
    const label = job.degree_level || "Grad-Degree Required";
    const reason = job.degree_reason || "";
    const titleAttr = reason ? ` title="${escapeHtml(reason)}"` : "";
    return ` <span class="tag-level tag-elig-bad"${titleAttr}>${escapeHtml(label)}</span>`;
  }

  function isInternshipJob(job) {
    return Boolean(
      job.is_internship ||
        job.internship_eligibility ||
        /\b(?:intern(?:ship)?|co-?op|apprentice(?:ship)?)\b/i.test(job.title || "")
    );
  }

  function internshipEligibilityTag(job) {
    if (!isInternshipJob(job)) return "";
    const elig = job.internship_eligibility || INTERN_ELIG_UNCLEAR;
    const reason = job.eligibility_reason || "";
    const titleAttr = reason ? ` title="${escapeHtml(reason)}"` : "";
    if (elig === INTERN_ELIG_RECENT_GRAD_OK) {
      return ` <span class="tag-level tag-elig-ok"${titleAttr}>Recent Grad OK</span>`;
    }
    if (elig === INTERN_ELIG_GRAD_ONLY) {
      return ` <span class="tag-level tag-elig-bad"${titleAttr}>Master&#39;s/PhD Only</span>`;
    }
    if (elig === INTERN_ELIG_REQUIRES_ENROLLMENT) {
      return ` <span class="tag-level tag-elig-bad"${titleAttr}>Enrollment Required</span>`;
    }
    return ` <span class="tag-level tag-elig-warn"${titleAttr}>Check Eligibility</span>`;
  }

  function passesInternshipGate(job) {
    if (!isInternshipJob(job)) return true;
    if (!state.picksIncludeInterns) return false;
    const elig = job.internship_eligibility || INTERN_ELIG_UNCLEAR;
    if (
      !state.picksShowEnrollment &&
      (elig === INTERN_ELIG_REQUIRES_ENROLLMENT || elig === INTERN_ELIG_GRAD_ONLY)
    ) {
      return false;
    }
    return true;
  }

  // ---------- Data Loading ----------

  async function loadData() {
    if (window.GHOSTJOB_DATA) return window.GHOSTJOB_DATA;
    const resp = await fetch("./data.json", { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  async function loadCitiesData() {
    if (window.US_CITIES) return window.US_CITIES;
    const resp = await fetch("./us_cities.json", { cache: "no-store" });
    if (!resp.ok) return { default_location: "San Antonio, TX", cities: [], aliases: {}, states: {}, zip_prefixes: {} };
    return resp.json();
  }

  function initTracks() {
    const tracks = Array.isArray(state.data?.tracks) && state.data.tracks.length
      ? state.data.tracks
      : DEFAULT_TRACKS;
    state.tracks = tracks;
    state.trackMap = {};
    state.dataRoleIds = new Set();
    tracks.forEach((t) => {
      state.trackMap[t.id] = t;
      if ((t.group || "").toLowerCase() === "data") {
        state.dataRoleIds.add(t.id);
      }
    });
    if (state.dataRoleIds.size === 0) {
      tracks.forEach((t) => state.dataRoleIds.add(t.id));
    }
  }

  // ---------- Filtering & Sorting ----------

  function matchesExpFilter(job, filterValue) {
    const eb = jobExpBucket(job);
    if (filterValue === "ALL") return true;
    if (filterValue === "ENTRY_FRIENDLY") {
      return eb === EXP_BUCKET_FIRST_JOB || eb === EXP_BUCKET_JUNIOR;
    }
    return eb === filterValue;
  }

  function getFilteredJobs() {
    const q = state.search.trim().toLowerCase();
    const radiusMiles = currentRadiusMiles();
    const useRadius = state.whereMode === "RADIUS" && state.radiusCenter !== null;
    const results = [];

    for (const job of state.data?.jobs || []) {
      if (state.role !== "ALL" && job.role_family !== state.role) continue;
      if (!matchesExpFilter(job, state.level)) continue;
      if (
        state.level === EXP_BUCKET_FIRST_JOB &&
        !state.showGradDegreeRoles &&
        isGradDegreeOnlyJob(job)
      ) {
        continue;
      }
      if (!passesInternshipGate(job)) continue;
      if (Number(job.ghost_score) > state.maxScore) continue;

      const wm = job.work_mode || (job.is_remote ? "Remote" : "On-site");
      let dist = null;

      if (state.whereMode === "REMOTE") {
        if (wm !== "Remote" && !job.is_remote) continue;
      } else if (state.whereMode === "HYBRID_ONSITE") {
        if (wm === "Remote") continue;
      } else if (state.whereMode === "RADIUS" && state.radiusCenter) {
        dist = jobDistanceMiles(job, state.radiusCenter);
        if (Number.isFinite(radiusMiles)) {
          const isRemoteJob = wm === "Remote" || Boolean(job.is_remote);
          const withinRadius = dist !== null && dist <= radiusMiles;
          if (!withinRadius && !(state.radiusIncludeRemote && isRemoteJob)) {
            continue;
          }
        }
      }

      const salMax = job.annual_salary_max ?? job.annual_salary_mid;
      const hasSal = salMax !== null && salMax !== undefined && Number(salMax) > 0;
      if (state.minSalary > 0) {
        if (hasSal) {
          if (Number(salMax) < state.minSalary) continue;
        } else if (!state.includeUndisclosedSalary) {
          continue;
        }
      }

      const st = getJobStatus(job);
      if (state.statusFilter === "ACTIVE" && st === "hidden") continue;
      if (
        state.statusFilter !== "ACTIVE" &&
        state.statusFilter !== "ALL" &&
        st !== state.statusFilter
      ) {
        continue;
      }

      if (q) {
        const hay = [
          job.title,
          job.company,
          job.location,
          job.city_label || "",
          job.work_mode || "",
          job.experience_level || "",
          job.exp_bucket || "",
          job.exp_reason || "",
          job.degree_level || "",
          job.degree_reason || "",
          job.cohort_year ? `${job.cohort_year} grad` : "",
          job.internship_eligibility || "",
          job.eligibility_reason || "",
          job.source || "",
          ...(job.skills || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) continue;
      }

      results.push({ job, dist });
    }

    const dir = state.sortDir === "asc" ? 1 : -1;
    results.sort((ea, eb) => {
      const a = ea.job;
      const b = eb.job;
      const k = state.sortBy;
      if (k === "distance") {
        const da = ea.dist ?? Infinity;
        const db = eb.dist ?? Infinity;
        if (da !== db) return (da - db) * dir;
        if (a.ghost_score !== b.ghost_score) return a.ghost_score - b.ghost_score;
        return (Number(a.days_open) || 0) - (Number(b.days_open) || 0);
      }
      if (k === "skill_match") {
        const ma = computeSkillMatch(a).matched;
        const mb = computeSkillMatch(b).matched;
        if (ma !== mb) return (ma - mb) * dir;
        if (a.ghost_score !== b.ghost_score) return a.ghost_score - b.ghost_score;
        return (Number(a.days_open) || 0) - (Number(b.days_open) || 0);
      }
      let va = a[k];
      let vb = b[k];
      if (k === "annual_salary_mid") {
        va = va ?? -1;
        vb = vb ?? -1;
      }
      if (typeof va === "string" || typeof vb === "string") {
        return String(va ?? "").localeCompare(String(vb ?? "")) * dir;
      }
      return ((Number(va) || 0) - (Number(vb) || 0)) * dir;
    });

    return results;
  }

  function countActiveSecondaryFilters() {
    let n = 0;
    if (state.maxScore < 100) n++;
    if (state.minSalary > 0 || !state.includeUndisclosedSalary) n++;
    if (state.statusFilter !== "ACTIVE") n++;
    if (state.mySkills.length > 0) n++;
    return n;
  }

  function updateMoreFiltersBadge() {
    const count = countActiveSecondaryFilters();
    const badge = el("more-filters-badge");
    if (!badge) return;
    if (count > 0) {
      badge.textContent = String(count);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  // ---------- Rendering ----------

  function renderHeader() {
    const mode = (state.data.mode || "demo").toLowerCase();
    const badge = el("mode-badge");
    badge.className = `pill ${mode === "live" ? "pill-live" : "pill-demo"}`;
    badge.innerHTML = `<span class="dot"></span>${mode === "live" ? "Live Feed" : "Demo Seed"}`;

    const iso = state.data.generated_at;
    const d = iso ? new Date(iso) : null;
    const updatedEl = el("updated-at");
    if (d && !Number.isNaN(d.getTime())) {
      const localText = d.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
      const utcText = d.toISOString().replace("T", " ").slice(0, 16) + " UTC";
      updatedEl.textContent = `Last updated: ${localText}`;
      updatedEl.title = `Generated at ${utcText}`;
    } else {
      updatedEl.textContent = `Last updated: ${formatShortDate(iso)}`;
    }
  }

  function renderTrackPills() {
    const container = el("track-pills-row");
    if (!container) return;

    const groups = [];
    const seen = new Map();
    state.tracks.forEach((t) => {
      const gKey = t.group || "other";
      if (!seen.has(gKey)) {
        const grp = { key: gKey, label: t.group_label || gKey, items: [] };
        seen.set(gKey, grp);
        groups.push(grp);
      }
      seen.get(gKey).items.push(t);
    });

    const parts = [
      `<button class="role-btn ${state.role === "ALL" ? "active" : ""}" data-role="ALL" style="--track-color:#38bdf8;">All</button>`,
    ];

    groups.forEach((grp) => {
      parts.push('<span class="track-divider" aria-hidden="true"></span>');
      const pills = grp.items
        .map(
          (t) =>
            `<button class="role-btn ${state.role === t.id ? "active" : ""}" data-role="${escapeHtml(t.id)}" style="--track-color:${escapeHtml(t.color)};">${escapeHtml(t.label)}</button>`
        )
        .join("");
      parts.push(`<div class="track-group">${pills}</div>`);
    });

    container.innerHTML = parts.join("");
    container.querySelectorAll(".role-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        container.querySelectorAll(".role-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.role = btn.dataset.role;
        state.visibleLimit = PAGE_SIZE;
        state.expandedUid = null;
        renderAll();
      });
    });
  }

  function syncExpFilterUI() {
    const sel = el("level-filter");
    if (sel) sel.value = state.level;
    document.querySelectorAll(".exp-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.exp === state.level);
    });
  }

  function activeFilterLabel() {
    const parts = [];
    if (state.role !== "ALL") {
      const tr = state.trackMap[state.role];
      parts.push(tr ? tr.label : state.role);
    }
    if (state.level === "ENTRY_FRIENDLY") parts.push("0–2 yrs");
    else if (state.level !== "ALL") parts.push(state.level);
    if (state.whereMode === "REMOTE") {
      parts.push("Remote Only");
    } else if (state.whereMode === "HYBRID_ONSITE") {
      parts.push("Hybrid / On-site");
    } else if (state.whereMode === "RADIUS" && state.radiusCenter) {
      const r = currentRadiusMiles();
      parts.push(
        Number.isFinite(r)
          ? `≤${r} mi of ${state.radiusCenter.label}`
          : `All US (from ${state.radiusCenter.label})`
      );
    }
    if (state.minSalary > 0) parts.push(`≥$${Math.round(state.minSalary / 1000)}k`);
    if (state.maxScore < 100) parts.push(`Risk ≤${state.maxScore}`);
    if (state.statusFilter === "saved") parts.push("Saved");
    if (state.statusFilter === "applied") parts.push("Applied");
    if (state.statusFilter === "hidden") parts.push("Hidden");
    return parts.length ? parts.join(" · ") : "All US roles";
  }

  function renderStatusSummary() {
    let saved = 0;
    let applied = 0;
    let hidden = 0;
    (state.data?.jobs || []).forEach((job) => {
      const st = getJobStatus(job);
      if (st === "saved") saved++;
      else if (st === "applied") applied++;
      else if (st === "hidden") hidden++;
    });
    el("status-summary").textContent = `Saved: ${saved} · Applied: ${applied} · Hidden: ${hidden}`;
  }

  function renderKPIs(filteredEntries) {
    const jobs = filteredEntries.map((e) => e.job);
    const allCount = state.data.jobs.length;
    const count = jobs.length;
    const scopeText = activeFilterLabel();
    const freshLow = jobs.filter((j) => j.days_open < 14 && j.ghost_score <= 24).length;
    const freshPct = count ? ((freshLow / count) * 100).toFixed(1) : "0.0";
    const avgScore = count
      ? (jobs.reduce((s, j) => s + Number(j.ghost_score || 0), 0) / count).toFixed(1)
      : "0.0";
    const salaries = jobs
      .map((j) => j.annual_salary_mid)
      .filter((v) => v !== null && v !== undefined && v > 0);
    const medSal = median(salaries);

    el("kpi-total").textContent = count.toLocaleString("en-US");
    el("kpi-total-sub").textContent =
      count === allCount ? `All ${allCount.toLocaleString("en-US")} active roles` : `${scopeText} (of ${allCount.toLocaleString("en-US")})`;

    el("kpi-fresh").textContent = `${freshPct}%`;
    el("kpi-fresh-sub").textContent = `${freshLow.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} postings (<14d & low risk)`;
    el("kpi-fresh-bar").style.width = `${Math.min(100, Number(freshPct))}%`;

    el("kpi-score").textContent = avgScore;
    el("kpi-score-sub").textContent =
      count === 0
        ? "No matching postings"
        : Number(avgScore) <= 24
        ? `Healthy (${scopeText})`
        : Number(avgScore) <= 49
        ? `Moderate (${scopeText})`
        : `Elevated (${scopeText})`;
    const scoreBar = el("kpi-score-bar");
    scoreBar.style.width = `${Math.min(100, Number(avgScore))}%`;
    scoreBar.style.background = scoreColor(Number(avgScore));

    el("kpi-salary").textContent = medSal ? formatMoney(medSal) : "—";
    el("kpi-salary-sub").textContent = `${salaries.length.toLocaleString("en-US")} of ${count.toLocaleString("en-US")} disclosed (${scopeText})`;
  }

  function renderTierBreakdown(filteredEntries) {
    const container = el("tier-breakdown");
    const counts = { Low: 0, Moderate: 0, Elevated: 0, High: 0 };
    filteredEntries.forEach(({ job }) => {
      counts[job.risk_tier] = (counts[job.risk_tier] || 0) + 1;
    });
    const total = Math.max(1, filteredEntries.length);
    container.innerHTML = TIER_META.map((t) => {
      const c = counts[t.key] || 0;
      const pct = Math.round((c / total) * 100);
      return `
        <div class="tier-row">
          <span class="muted">${t.label}</span>
          <div class="tier-track">
            <div class="tier-fill" style="width:${pct}%;background:${t.color};"></div>
          </div>
          <span class="tier-count">${c} (${pct}%)</span>
        </div>
      `;
    }).join("");
  }

  function renderQualitySummary() {
    const run = (state.data.recent_runs || [])[0];
    const grid = el("dq-summary");
    if (!run) {
      grid.innerHTML = '<div class="dim">No pipeline run metadata yet.</div>';
      return;
    }
    const items = [
      { lbl: "Rows Fetched", num: run.rows_fetched ?? 0 },
      { lbl: "Invalid Dropped", num: run.invalid_rows_dropped ?? 0 },
      { lbl: "Duplicates Merged", num: run.duplicates_merged ?? 0 },
      { lbl: "Reposts Flagged", num: run.reposts_detected ?? 0 },
    ];
    grid.innerHTML = items
      .map(
        (it) => `
        <div class="dq-stat">
          <div class="num">${it.num}</div>
          <div class="lbl">${it.lbl}</div>
        </div>
      `
      )
      .join("");
    el("dq-run-id").textContent = `Run: ${run.run_id}`;
  }

  function renderSkillChart() {
    const skills = (state.data.skills || []).slice(0, 15);
    const svg = el("skill-chart-svg");
    const tooltip = el("chart-tooltip");
    if (!skills.length) {
      svg.setAttribute("viewBox", "0 0 600 120");
      svg.innerHTML =
        '<text x="300" y="65" text-anchor="middle" fill="#64748b" font-size="13">No skills extracted yet.</text>';
      return;
    }

    const metric = state.skillMetric;
    const isPct = metric === "pct";
    const width = 760;
    const height = 310;
    const margin = { top: 18, right: 16, bottom: 72, left: 42 };
    const plotW = width - margin.left - margin.right;
    const plotH = height - margin.top - margin.bottom;
    const roles = ["DA", "DE", "DS"];
    const roleColor = (r) => state.trackMap[r]?.color || "#38bdf8";

    let maxVal = 0;
    skills.forEach((s) => {
      roles.forEach((r) => {
        const v = isPct ? Number(s.pct?.[r] || 0) : Number(s.counts?.[r] || 0);
        if (v > maxVal) maxVal = v;
      });
    });
    if (isPct) maxVal = Math.max(20, Math.ceil(maxVal / 20) * 20);
    else maxVal = Math.max(4, Math.ceil(maxVal / 2) * 2);

    const ticks = 4;
    let gridSvg = "";
    for (let i = 0; i <= ticks; i++) {
      const val = (maxVal / ticks) * i;
      const y = margin.top + plotH - (val / maxVal) * plotH;
      const label = isPct ? `${Math.round(val)}%` : `${Math.round(val)}`;
      gridSvg += `
        <line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}"
              stroke="#1e293b" stroke-dasharray="${i === 0 ? "" : "3 3"}" />
        <text x="${margin.left - 8}" y="${y + 4}" text-anchor="end" fill="#64748b" font-size="10"
              font-family="ui-monospace, monospace">${label}</text>
      `;
    }

    const groupW = plotW / skills.length;
    const barGap = 2;
    const innerPad = Math.max(4, groupW * 0.16);
    const barW = Math.max(4, (groupW - innerPad * 2 - barGap * 2) / roles.length);

    let barsSvg = "";
    skills.forEach((s, idx) => {
      const gx = margin.left + idx * groupW;
      roles.forEach((r, rIdx) => {
        const val = isPct ? Number(s.pct?.[r] || 0) : Number(s.counts?.[r] || 0);
        const h = (val / maxVal) * plotH;
        const x = gx + innerPad + rIdx * (barW + barGap);
        const y = margin.top + plotH - h;
        barsSvg += `
          <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, h).toFixed(1)}"
                rx="2" fill="${escapeHtml(roleColor(r))}" opacity="0.92"></rect>
        `;
      });

      const labelX = gx + groupW / 2;
      const labelY = margin.top + plotH + 14;
      barsSvg += `
        <g class="skill-hit" data-idx="${idx}" style="cursor:pointer;">
          <rect x="${gx.toFixed(1)}" y="${margin.top}" width="${groupW.toFixed(1)}" height="${plotH + margin.bottom - 10}" fill="transparent"></rect>
          <text x="${labelX.toFixed(1)}" y="${labelY}" text-anchor="end" fill="#cbd5e1" font-size="10.5"
                transform="rotate(-38 ${labelX.toFixed(1)} ${labelY})">${escapeHtml(s.skill)}</text>
        </g>
      `;
    });

    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.innerHTML = gridSvg + barsSvg;

    svg.querySelectorAll(".skill-hit").forEach((node) => {
      node.addEventListener("mouseenter", (evt) => {
        const s = skills[Number(node.dataset.idx)];
        tooltip.innerHTML = `
          <div class="tooltip-title">${escapeHtml(s.skill)} (${s.total} total)</div>
          ${roles
            .map(
              (r) => `
            <div class="tooltip-row">
              <span style="color:${escapeHtml(roleColor(r))};">${r}</span>
              <span>${s.counts?.[r] || 0} jobs · ${s.pct?.[r] || 0}%</span>
            </div>`
            )
            .join("")}
        `;
        tooltip.classList.add("visible");
        positionTooltip(evt);
      });
      node.addEventListener("mousemove", positionTooltip);
      node.addEventListener("mouseleave", () => tooltip.classList.remove("visible"));
    });
  }

  function positionTooltip(evt) {
    const tooltip = el("chart-tooltip");
    const pad = 14;
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    const rect = tooltip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = evt.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = evt.clientY - rect.height - pad;
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  function formatLocationDisplay(job) {
    const loc = String(job.location || "Unspecified");
    const parts = loc.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
    if (parts.length > 2) {
      const label = job.city_label || parts[0];
      return `<span title="${escapeHtml(loc)}">${escapeHtml(label)} <span class="dim">(+${parts.length - 1} locations)</span></span>`;
    }
    if (loc.length > 52) {
      return `<span title="${escapeHtml(loc)}">${escapeHtml(loc.slice(0, 49))}…</span>`;
    }
    return escapeHtml(loc);
  }

  function getTopPicks() {
    // Strictly default to First Job (0–1 yr) unless optional toggles are checked.
    // Still excludes Internships, Co-ops, PhD-only, Sales Engineers, and 3+ yr requirements unless toggled on.
    const allowedBuckets = new Set([EXP_BUCKET_FIRST_JOB]);
    if (state.picksAllowJunior) allowedBuckets.add(EXP_BUCKET_JUNIOR);
    if (state.picksIncludeSenior) {
      allowedBuckets.add(EXP_BUCKET_MID);
      allowedBuckets.add(EXP_BUCKET_SENIOR);
      allowedBuckets.add(EXP_BUCKET_UNSPECIFIED);
    }

    const bucketRank = (jb) => {
      const eb = jobExpBucket(jb);
      if (eb === EXP_BUCKET_FIRST_JOB) return 0;
      if (eb === EXP_BUCKET_JUNIOR) return 1;
      if (eb === EXP_BUCKET_MID) return 2;
      if (eb === EXP_BUCKET_UNSPECIFIED) return 3;
      return 4;
    };

    const candidates = (state.data?.jobs || []).filter((job) => {
      if (getJobStatus(job) === "hidden") return false;
      if (Number(job.ghost_score) > 35) return false;
      if (state.picksScope === "data" && !state.dataRoleIds.has(job.role_family)) return false;
      if (SALES_ENG_RE.test(job.title || "") || job.is_sales_eng) return false;
      if (!passesInternshipGate(job)) return false;
      if (!state.picksIncludeInterns) {
        if (job.is_intern_or_phd || INTERN_PHD_RE.test(job.title || "")) return false;
      } else if (!state.picksShowEnrollment) {
        if (
          /\b(?:ph\.?d\.?|doctorate|masters[\s-]only|m\.?s\.?[\s-]only)\b/i.test(job.title || "")
        ) {
          return false;
        }
      }
      const eb = jobExpBucket(job);
      if (!allowedBuckets.has(eb)) return false;
      if (!state.picksIncludeSenior) {
        if (isGradDegreeOnlyJob(job) && !state.showGradDegreeRoles) return false;
        if (job.min_years_exp != null && Number(job.min_years_exp) >= 3) return false;
        if ((job.experience_level || "") === "Senior") return false;
        if (SENIOR_GUARD_RE.test(job.title || "")) return false;
      }
      return true;
    });

    // Prioritize First Job (0–1 yr) -> actively hiring / immediate start (not 2027 cohort)
    // -> lowest ghost_score -> freshest days_open -> mild boost for disclosed salary.
    candidates.sort((a, b) => {
      const ba = bucketRank(a);
      const bb = bucketRank(b);
      if (ba !== bb) return ba - bb;

      const fa = a.cohort_year && Number(a.cohort_year) >= 2027 ? 1 : 0;
      const fb = b.cohort_year && Number(b.cohort_year) >= 2027 ? 1 : 0;
      if (fa !== fb) return fa - fb;

      if (Number(a.ghost_score) !== Number(b.ghost_score)) {
        return Number(a.ghost_score) - Number(b.ghost_score);
      }

      if ((Number(a.days_open) || 0) !== (Number(b.days_open) || 0)) {
        return (Number(a.days_open) || 0) - (Number(b.days_open) || 0);
      }

      const sa = a.has_disclosed_salary || a.annual_salary_mid ? 0 : 1;
      const sb = b.has_disclosed_salary || b.annual_salary_mid ? 0 : 1;
      return sa - sb;
    });

    const picked = [];
    const seenCompanies = new Set();
    for (const job of candidates) {
      const co = String(job.company || "").trim().toLowerCase();
      if (seenCompanies.has(co)) continue;
      seenCompanies.add(co);
      picked.push(job);
      if (picked.length >= 10) break;
    }
    return picked;
  }

  function renderTopPicks() {
    const grid = el("top-picks-grid");
    const picks = getTopPicks();
    el("picks-count").textContent = `${picks.length} Picks`;
    if (!picks.length) {
      grid.innerHTML =
        '<div class="empty-state" style="grid-column:1/-1;">No matching 0–1 yr picks yet. Try toggling "Allow 1–2 yrs", "Include Internships", or switching to "All Roles".</div>';
      return;
    }
    grid.innerHTML = picks
      .map(
        (job, idx) => `
        <a class="pick-item" href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">
          <div>
            <div class="pick-title">
              <span class="pick-rank">#${idx + 1}</span>${escapeHtml(job.title)}
            </div>
            <div class="pick-meta">
              <span>${escapeHtml(job.company)}</span>
              ${getTrackBadge(job.role_family)}
              ${levelTag(job)}
              ${workModeTag(job)}
              ${job.city_label ? `<span class="dim">${escapeHtml(job.city_label)}</span>` : ""}
            </div>
          </div>
          <div class="pick-right">
            <span class="score-pill tier-${escapeHtml(job.risk_tier)}">${job.ghost_score} · ${escapeHtml(job.risk_tier)}</span>
            <span class="mono dim" style="font-size:11px;">${job.days_open}d · ${escapeHtml(job.source)}</span>
          </div>
        </a>
      `
      )
      .join("");
  }

  function csvCell(val) {
    const str = String(val ?? "");
    if (/[",\n\r]/.test(str)) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  }

  function exportFilteredCsv() {
    const entries = getFilteredJobs();
    if (!entries.length) {
      alert("No filtered jobs to export.");
      return;
    }
    const headers = [
      "status",
      "title",
      "company",
      "role_family",
      "exp_bucket",
      "min_years_exp",
      "preferred_years_exp",
      "exp_reason",
      "degree_level",
      "degree_reason",
      "cohort_year",
      "internship_eligibility",
      "eligibility_reason",
      "experience_level",
      "location",
      "city_label",
      "work_mode",
      "distance_miles",
      "source",
      "ghost_score",
      "risk_tier",
      "days_open",
      "repost_count",
      "salary_min",
      "salary_max",
      "annual_salary_mid",
      "skills",
      "url",
    ];
    const lines = [headers.join(",")];
    entries.forEach(({ job: j, dist }) => {
      lines.push(
        [
          getJobStatus(j) || "active",
          j.title,
          j.company,
          j.role_family,
          j.exp_bucket || EXP_BUCKET_UNSPECIFIED,
          j.min_years_exp ?? "",
          j.preferred_years_exp ?? "",
          j.exp_reason || "",
          j.degree_level || "",
          j.degree_reason || "",
          j.cohort_year || "",
          j.internship_eligibility || "",
          j.eligibility_reason || "",
          j.experience_level || "Mid",
          j.location,
          j.city_label || "",
          j.work_mode || "",
          dist !== null && Number.isFinite(dist) ? Math.round(dist) : "",
          j.source,
          j.ghost_score,
          j.risk_tier,
          j.days_open,
          j.repost_count,
          j.salary_min ?? "",
          j.salary_max ?? "",
          j.annual_salary_mid ?? "",
          (j.skills || []).join("; "),
          j.url,
        ]
          .map(csvCell)
          .join(",")
      );
    });
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `ghostjob-radar-${stamp}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function renderPagination(totalFiltered, shownCount) {
    const bar = el("pagination-bar");
    if (!bar) return;
    if (totalFiltered === 0) {
      bar.innerHTML = "";
      return;
    }
    if (shownCount >= totalFiltered) {
      bar.innerHTML = `<span>Showing all <strong>${totalFiltered.toLocaleString("en-US")}</strong> matching postings</span>`;
      return;
    }
    const remaining = totalFiltered - shownCount;
    bar.innerHTML = `
      <span>Showing <strong>${shownCount.toLocaleString("en-US")}</strong> of <strong>${totalFiltered.toLocaleString("en-US")}</strong> matching postings</span>
      <div class="header-actions">
        <button id="load-more-btn" class="btn-load-more" type="button">Load More (+${Math.min(PAGE_SIZE, remaining)})</button>
        <button id="show-all-btn" class="btn-reset" type="button">Show All (${totalFiltered.toLocaleString("en-US")})</button>
      </div>
    `;
    el("load-more-btn").addEventListener("click", () => {
      state.visibleLimit += PAGE_SIZE;
      renderJobTable(getFilteredJobs());
    });
    el("show-all-btn").addEventListener("click", () => {
      state.visibleLimit = totalFiltered;
      renderJobTable(getFilteredJobs());
    });
  }

  function renderJobTable(filteredEntries) {
    const tbody = el("job-tbody");
    const totalFiltered = filteredEntries.length;
    el("table-count").textContent = `${totalFiltered.toLocaleString("en-US")} posting${totalFiltered === 1 ? "" : "s"}`;

    if (!totalFiltered) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">No postings match your current filters.</td></tr>';
      renderPagination(0, 0);
      return;
    }

    const visibleSlice = filteredEntries.slice(0, state.visibleLimit);
    const rowsHtml = visibleSlice
      .map(({ job, dist }) => {
        const isExpanded = state.expandedUid === job.job_uid;
        const repostTag =
          job.repost_count > 0
            ? `<span class="dim"> · Reposted ${job.repost_count}×</span>`
            : job.near_dup_similarity >= 0.85
            ? `<span class="dim"> · Near-dup (${Math.round(job.near_dup_similarity * 100)}%)</span>`
            : "";

        let detailRow = "";
        if (isExpanded) {
          const reasons = job.risk_reasons || [];
          const reasonsHtml = reasons.length
            ? `<ul class="reason-list">${reasons
                .map(
                  (r) => `
                <li class="reason-item">
                  <span class="reason-pts sev-${escapeHtml(r.severity)}">+${r.points}</span>
                  <div>
                    <div class="reason-cat">${escapeHtml(r.category)}</div>
                    <div>${escapeHtml(r.explanation)}</div>
                  </div>
                </li>`
                )
                .join("")}</ul>`
            : `<div class="clean-note">No ghost or scam red flags triggered. Posting appears fresh, specific, and transparent.</div>`;

          const skillsHtml = (job.skills || []).length
            ? job.skills.map((s) => `<span class="skill-chip">${escapeHtml(s)}</span>`).join("")
            : '<span class="dim">No taxonomy skills detected</span>';

          const coStats = (state.data.company_stats || {})[job.company];
          const coStatsHtml = coStats
            ? `<div class="company-health ${coStats.pct_stale_60d >= 50 ? "warn" : ""}">
                 <strong>Company stats (${escapeHtml(job.company)}):</strong>
                 ${coStats.total_open} open &bull; median age ${formatAgePlain(coStats.median_age_days)} &bull; ${coStats.pct_stale_60d}% stale &gt;60d
               </div>`
            : "";

          const distMeta =
            dist !== null && Number.isFinite(dist) && state.radiusCenter
              ? `<div><span class="lbl">Distance from ${escapeHtml(state.radiusCenter.label)}</span><span class="mono">${Math.round(dist).toLocaleString("en-US")} mi</span></div>`
              : "";

          const eligDetailHtml = isInternshipJob(job)
            ? `<div class="elig-detail ${
                job.internship_eligibility === INTERN_ELIG_RECENT_GRAD_OK
                  ? "elig-ok"
                  : job.internship_eligibility === INTERN_ELIG_REQUIRES_ENROLLMENT ||
                    job.internship_eligibility === INTERN_ELIG_GRAD_ONLY
                  ? "elig-bad"
                  : "elig-warn"
              }">
                 <strong>Internship Eligibility (${escapeHtml(job.internship_eligibility || INTERN_ELIG_UNCLEAR)}):</strong>
                 <span class="elig-quote">${escapeHtml(job.eligibility_reason || "No clear enrollment or degree requirement phrase found.")}</span>
               </div>`
            : "";

          detailRow = `
            <tr class="detail-row">
              <td colspan="6">
                <div class="detail-panel">
                  <div class="detail-section">
                    <h4>Ghost &amp; Scam Risk Breakdown (${job.ghost_score}/100 · ${escapeHtml(job.risk_tier)})</h4>
                    ${eligDetailHtml}
                    ${coStatsHtml}
                    ${reasonsHtml}
                  </div>
                  <div class="detail-section">
                    <h4>Extracted Skills</h4>
                    <div class="skill-chips">${skillsHtml}</div>
                    <h4>Posting Metadata</h4>
                    <div class="meta-grid">
                      <div style="grid-column:1/-1;"><span class="lbl">Experience Bucket</span>${escapeHtml(jobExpBucket(job))}${job.min_years_exp != null ? ` (min ${job.min_years_exp} yr)` : ""}${job.preferred_years_exp != null ? ` <span class="dim">· pref ${job.preferred_years_exp}+ yr</span>` : ""}${job.degree_level ? ` · <span class="deg-req-note">${escapeHtml(job.degree_level)}</span>` : ""}${job.exp_reason ? `<div class="exp-reason-quote">&ldquo;${escapeHtml(job.exp_reason)}&rdquo;</div>` : ""}${job.degree_reason ? `<div class="exp-reason-quote">Degree: &ldquo;${escapeHtml(job.degree_reason)}&rdquo;</div>` : ""}</div>
                      <div><span class="lbl">Source Feed</span>${escapeHtml(job.source)}</div>
                      <div><span class="lbl">Work Mode</span>${escapeHtml(job.work_mode || (job.is_remote ? "Remote" : "On-site"))}</div>
                      <div><span class="lbl">Primary Location</span>${escapeHtml(job.city_label || job.location)}</div>
                      ${distMeta}
                      <div><span class="lbl">Age Open</span><span class="mono">${escapeHtml(formatAgePlain(job.days_open))}</span></div>
                      <div><span class="lbl">First Seen</span>${formatShortDate(job.first_seen_at)}</div>
                      <div><span class="lbl">Last Seen</span>${formatShortDate(job.last_seen_at)}</div>
                      <div><span class="lbl">Repost Count</span><span class="mono">${job.repost_count}</span></div>
                      <div><span class="lbl">Max TF-IDF Sim</span><span class="mono">${Number(job.near_dup_similarity || 0).toFixed(2)}</span></div>
                      ${
                        job.contact_email
                          ? `<div style="grid-column:1/-1;"><span class="lbl">Contact Email</span><span class="mono">${escapeHtml(job.contact_email)}</span></div>`
                          : ""
                      }
                    </div>
                    <a class="btn-source" href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">
                      Open Source Posting &#8599;
                    </a>
                  </div>
                </div>
              </td>
            </tr>
          `;
        }

        const sm = computeSkillMatch(job);
        const matchBadge =
          sm.total > 0
            ? `<span class="match-badge ${sm.ratio >= 0.66 ? "match-high" : sm.ratio >= 0.33 ? "match-mid" : "match-low"}">${sm.matched}/${sm.total} match</span>`
            : "";

        const jobStatus = getJobStatus(job);
        const rowClass = [
          jobStatus === "saved" ? "saved-row" : "",
          jobStatus === "hidden" ? "row-hidden" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return `
          <tr class="job-row ${rowClass} ${isExpanded ? "expanded" : ""}" data-uid="${escapeHtml(job.job_uid)}">
            <td>
              <div class="job-title"><span class="chevron">&#9654;</span>${escapeHtml(job.title)}${matchBadge}</div>
              <div class="job-sub">${escapeHtml(job.company)} · ${levelTag(job)}${repostTag}</div>
              <div class="status-actions">
                <button type="button" class="act-pill ${jobStatus === "saved" ? "active-saved" : ""}" data-action="saved" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "saved" ? "★ Saved" : "Save"}</button>
                <button type="button" class="act-pill ${jobStatus === "applied" ? "active-applied" : ""}" data-action="applied" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "applied" ? "✓ Applied" : "Applied"}</button>
                <button type="button" class="act-pill ${jobStatus === "hidden" ? "active-hidden" : ""}" data-action="hidden" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "hidden" ? "Unhide" : "Hide"}</button>
              </div>
            </td>
            <td>${getTrackBadge(job.role_family)}</td>
            <td>
              <div>${formatLocationDisplay(job)} ${workModeTag(job)} ${distanceTag(dist)}</div>
              <div class="job-sub">${escapeHtml(job.source)}</div>
            </td>
            <td class="mono">${formatSalaryRange(job)}</td>
            <td class="mono">${formatAge(job.days_open)}</td>
            <td>
              <span class="score-pill tier-${escapeHtml(job.risk_tier)}">
                ${job.ghost_score} · ${escapeHtml(job.risk_tier)}
              </span>
            </td>
          </tr>
          ${detailRow}
        `;
      })
      .join("");

    tbody.innerHTML = rowsHtml;
    tbody.querySelectorAll(".act-pill").forEach((btn) => {
      btn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        const uid = btn.dataset.uid;
        const action = btn.dataset.action;
        const job = (state.data?.jobs || []).find((j) => j.job_uid === uid);
        if (!job) return;
        setJobStatus(job, action);
        if (state.expandedUid === uid && action === "hidden" && state.statusFilter === "ACTIVE") {
          state.expandedUid = null;
        }
        renderTopPicks();
        renderAll();
      });
    });

    tbody.querySelectorAll("tr.job-row").forEach((tr) => {
      tr.addEventListener("click", () => {
        const uid = tr.dataset.uid;
        state.expandedUid = state.expandedUid === uid ? null : uid;
        renderJobTable(getFilteredJobs());
      });
    });

    renderPagination(totalFiltered, visibleSlice.length);
  }

  function renderRadiusUI() {
    const row = el("radius-row");
    const show = state.whereMode === "RADIUS";
    row.hidden = !show;

    const miles = currentRadiusMiles();
    el("radius-value-pill").textContent = formatRadiusLabel(miles);
    el("radius-slider").value = String(state.radiusIndex);

    const hint = el("radius-resolved-label");
    if (state.radiusCenter) {
      hint.textContent = `Centered on ${state.radiusCenter.label}`;
      hint.classList.remove("warn");
    } else if (state.radiusCityQuery.trim()) {
      hint.textContent = "City or ZIP not found — try e.g. San Antonio, TX or 78205";
      hint.classList.add("warn");
    } else {
      hint.textContent = "Enter a US city, state, or 5-digit ZIP";
      hint.classList.remove("warn");
    }
  }

  function renderTrackExpSummary() {
    const strip = el("exp-track-summary");
    if (!strip) return;
    const matrix = {};
    state.tracks.forEach((t) => {
      matrix[t.id] = { fj: 0, ef: 0, un: 0, gradHidden: 0 };
    });
    (state.data?.jobs || []).forEach((job) => {
      if (getJobStatus(job) === "hidden") return;
      if (!passesInternshipGate(job)) return;
      const cell = matrix[job.role_family] || (matrix[job.role_family] = { fj: 0, ef: 0, un: 0, gradHidden: 0 });
      const eb = jobExpBucket(job);
      if (eb === EXP_BUCKET_FIRST_JOB) {
        if (isGradDegreeOnlyJob(job) && !state.showGradDegreeRoles) {
          cell.gradHidden++;
        } else {
          cell.fj++;
          cell.ef++;
        }
      } else if (eb === EXP_BUCKET_JUNIOR) {
        cell.ef++;
      } else if (eb === EXP_BUCKET_UNSPECIFIED) {
        cell.un++;
      }
    });

    const totalGradHidden = Object.values(matrix).reduce((s, c) => s + c.gradHidden, 0);
    const pills = state.tracks
      .map((t) => {
        const c = matrix[t.id] || { fj: 0, ef: 0, un: 0 };
        const dot = `<span class="summary-dot" style="background:${escapeHtml(t.color)};"></span>`;
        return `<span class="track-exp-pill" title="${escapeHtml(t.label)}: ${c.fj} in 0–1 yr, ${c.ef} in 0–2 yr, ${c.un} with exp not listed">${dot}<strong>${escapeHtml(t.label)}</strong> <span class="mono">${c.fj} / ${c.ef} / ${c.un}</span></span>`;
      })
      .join("");
    const gradNote =
      !state.showGradDegreeRoles && totalGradHidden > 0
        ? `<span class="track-exp-note">${totalGradHidden} PhD/Master&#39;s-only hidden in 0–1 yr</span>`
        : "";
    strip.innerHTML = `<span class="track-exp-key">0–1 yr / 0–2 yr / Exp not listed:</span>${pills}${gradNote}`;
  }

  function renderAll() {
    updateMoreFiltersBadge();
    renderTrackExpSummary();
    const filtered = getFilteredJobs();
    renderStatusSummary();
    renderKPIs(filtered);
    renderTierBreakdown(filtered);
    renderJobTable(filtered);
  }

  // ---------- Autocomplete ----------

  function closeAutocomplete() {
    const list = el("city-suggestions");
    if (list) {
      list.hidden = true;
      list.innerHTML = "";
    }
  }

  function openAutocomplete(query) {
    const list = el("city-suggestions");
    if (!list) return;
    const matches = suggestCities(query, 8);
    if (!matches.length) {
      closeAutocomplete();
      return;
    }
    list.innerHTML = matches
      .map(
        (m, idx) =>
          `<li class="autocomplete-item" role="option" data-idx="${idx}" data-label="${escapeHtml(m.label)}">
            <span>${escapeHtml(m.label)}</span>
            <span class="dim mono" style="font-size:11px;">${escapeHtml(m.sub || "")}</span>
          </li>`
      )
      .join("");
    list.hidden = false;
    list.querySelectorAll(".autocomplete-item").forEach((item) => {
      item.addEventListener("mousedown", (evt) => {
        evt.preventDefault();
        const lbl = item.dataset.label;
        state.radiusCityQuery = lbl;
        el("radius-city-input").value = lbl;
        state.radiusCenter = resolveGeoQuery(lbl);
        state.visibleLimit = PAGE_SIZE;
        closeAutocomplete();
        renderRadiusUI();
        renderAll();
      });
    });
  }

  // ---------- Controls Binding ----------

  function bindControls() {
    el("search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      state.visibleLimit = PAGE_SIZE;
      renderAll();
    });

    el("where-mode").addEventListener("change", (e) => {
      state.whereMode = e.target.value;
      if (state.whereMode === "RADIUS" && !state.radiusCenter) {
        state.radiusCenter = resolveGeoQuery(state.radiusCityQuery);
      }
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderRadiusUI();
      renderAll();
    });

    const cityInput = el("radius-city-input");
    cityInput.value = state.radiusCityQuery;
    cityInput.addEventListener("input", (e) => {
      state.radiusCityQuery = e.target.value;
      state.radiusCenter = resolveGeoQuery(state.radiusCityQuery);
      state.visibleLimit = PAGE_SIZE;
      openAutocomplete(state.radiusCityQuery);
      renderRadiusUI();
      renderAll();
    });
    cityInput.addEventListener("focus", () => openAutocomplete(state.radiusCityQuery));
    cityInput.addEventListener("blur", () => setTimeout(closeAutocomplete, 120));

    el("radius-slider").addEventListener("input", (e) => {
      state.radiusIndex = Number(e.target.value);
      state.visibleLimit = PAGE_SIZE;
      renderRadiusUI();
      renderAll();
    });

    el("radius-include-remote").addEventListener("change", (e) => {
      state.radiusIncludeRemote = Boolean(e.target.checked);
      state.visibleLimit = PAGE_SIZE;
      renderAll();
    });

    const moreBtn = el("more-filters-btn");
    const drawer = el("more-filters-drawer");
    moreBtn.addEventListener("click", () => {
      state.drawerOpen = !state.drawerOpen;
      drawer.hidden = !state.drawerOpen;
      moreBtn.setAttribute("aria-expanded", String(state.drawerOpen));
    });

    el("level-filter").addEventListener("change", (e) => {
      state.level = e.target.value;
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      syncExpFilterUI();
      renderAll();
    });

    document.querySelectorAll(".exp-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.level = btn.dataset.exp;
        state.visibleLimit = PAGE_SIZE;
        state.expandedUid = null;
        syncExpFilterUI();
        renderAll();
      });
    });

    el("salary-filter").addEventListener("change", (e) => {
      state.minSalary = Number(e.target.value) || 0;
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderAll();
    });

    el("include-undisclosed-salary").addEventListener("change", (e) => {
      state.includeUndisclosedSalary = Boolean(e.target.checked);
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderAll();
    });

    el("status-filter").addEventListener("change", (e) => {
      state.statusFilter = e.target.value;
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderAll();
    });

    el("export-csv-btn").addEventListener("click", exportFilteredCsv);

    el("score-filter").addEventListener("input", (e) => {
      state.maxScore = Number(e.target.value);
      state.visibleLimit = PAGE_SIZE;
      el("score-val").textContent = state.maxScore;
      renderAll();
    });

    const mySkillsInput = el("my-skills-input");
    mySkillsInput.value = state.mySkillsRaw;
    mySkillsInput.addEventListener("input", (e) => {
      saveMySkills(e.target.value);
      renderAll();
    });

    const sortSelect = el("sort-select");
    sortSelect.value = `${state.sortBy}:${state.sortDir}`;
    sortSelect.addEventListener("change", (e) => {
      const [key, dir] = e.target.value.split(":");
      state.sortBy = key;
      state.sortDir = dir || "desc";
      renderAll();
    });

    el("reset-btn").addEventListener("click", () => {
      state.role = "ALL";
      state.level = EXP_BUCKET_FIRST_JOB;
      state.whereMode = "ANYWHERE";
      state.radiusCityQuery = state.data?.default_location || "San Antonio, TX";
      state.radiusCenter = resolveGeoQuery(state.radiusCityQuery);
      state.radiusIndex = 2;
      state.radiusIncludeRemote = false;
      state.minSalary = 0;
      state.includeUndisclosedSalary = true;
      state.statusFilter = "ACTIVE";
      state.maxScore = 100;
      state.search = "";
      state.sortBy = "ghost_score";
      state.sortDir = "asc";
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      state.picksAllowJunior = false;
      state.picksIncludeInterns = false;
      state.picksShowEnrollment = false;
      state.picksIncludeSenior = false;
      state.showGradDegreeRoles = false;

      el("search-input").value = "";
      el("where-mode").value = "ANYWHERE";
      el("radius-city-input").value = state.radiusCityQuery;
      el("radius-include-remote").checked = false;
      el("salary-filter").value = "0";
      el("include-undisclosed-salary").checked = true;
      el("status-filter").value = "ACTIVE";
      el("sort-select").value = "ghost_score:asc";
      el("score-filter").value = "100";
      el("score-val").textContent = "100";
      el("picks-allow-junior").checked = false;
      el("picks-include-interns").checked = false;
      el("picks-show-enrollment").checked = false;
      el("show-enrollment-wrap").hidden = true;
      el("picks-include-senior").checked = false;
      el("show-grad-roles").checked = false;
      syncExpFilterUI();
      renderTrackPills();
      renderRadiusUI();
      renderTopPicks();
      renderAll();
    });

    document.querySelectorAll("thead th.sortable").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortBy === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortBy = key;
          state.sortDir = key === "company" ? "asc" : "desc";
        }
        renderAll();
      });
    });

    document.querySelectorAll(".picks-scope-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".picks-scope-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.picksScope = btn.dataset.scope;
        renderTopPicks();
      });
    });

    el("picks-allow-junior").addEventListener("change", (e) => {
      state.picksAllowJunior = Boolean(e.target.checked);
      renderTopPicks();
    });

    el("picks-include-interns").addEventListener("change", (e) => {
      state.picksIncludeInterns = Boolean(e.target.checked);
      const subWrap = el("show-enrollment-wrap");
      if (subWrap) subWrap.hidden = !state.picksIncludeInterns;
      if (!state.picksIncludeInterns) {
        state.picksShowEnrollment = false;
        const subChk = el("picks-show-enrollment");
        if (subChk) subChk.checked = false;
      }
      state.visibleLimit = PAGE_SIZE;
      renderTopPicks();
      renderAll();
    });

    el("picks-show-enrollment").addEventListener("change", (e) => {
      state.picksShowEnrollment = Boolean(e.target.checked);
      state.visibleLimit = PAGE_SIZE;
      renderTopPicks();
      renderAll();
    });

    el("picks-include-senior").addEventListener("change", (e) => {
      state.picksIncludeSenior = Boolean(e.target.checked);
      renderTopPicks();
    });

    el("show-grad-roles").addEventListener("change", (e) => {
      state.showGradDegreeRoles = Boolean(e.target.checked);
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderTopPicks();
      renderAll();
    });

    document.querySelectorAll(".metric-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".metric-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.skillMetric = btn.dataset.metric;
        renderSkillChart();
      });
    });
  }

  async function init() {
    try {
      const [data, citiesData] = await Promise.all([loadData(), loadCitiesData()]);
      state.data = data;
      state.citiesData = citiesData;
      state.cityIndex = buildCityIndex(citiesData);
      state.radiusCityQuery = data?.default_location || citiesData?.default_location || "San Antonio, TX";
      state.radiusCenter = resolveGeoQuery(state.radiusCityQuery);
      initTracks();
      loadStatuses();
      loadMySkills();
      renderHeader();
      renderTrackPills();
      renderRadiusUI();
      renderTopPicks();
      renderQualitySummary();
      renderSkillChart();
      bindControls();
      syncExpFilterUI();
      renderAll();
    } catch (err) {
      document.querySelector(".container").innerHTML = `
        <div class="card" style="margin-top:40px;text-align:center;">
          <h2>Unable to load dashboard data</h2>
          <p class="muted">Run <code>python -m pipeline.run --demo</code> to generate <code>dashboard/data.json</code> and <code>dashboard/data.js</code>.</p>
          <p class="dim" style="font-family:var(--mono);font-size:12px;">${escapeHtml(err.message)}</p>
        </div>
      `;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
