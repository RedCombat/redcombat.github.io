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

  const state = {
    data: null,
    role: "ALL",
    level: "ALL",
    location: "ALL",
    minSalary: 0,
    includeUndisclosedSalary: true,
    statusFilter: "ACTIVE", // "ACTIVE" | "saved" | "applied" | "hidden" | "ALL"
    maxScore: 100,
    search: "",
    mySkillsRaw: "",
    mySkills: [],         // normalized user skill labels
    sortBy: "ghost_score",
    sortDir: "desc",
    visibleLimit: PAGE_SIZE,
    expandedUid: null,
    skillMetric: "count", // "count" | "pct"
    picksScope: "all",    // "all" (All CS Roles) | "data" (DA/DE/DS/AE)
    picksIncludeSenior: false,
    picksIncludeInterns: false,
    statuses: {},         // canonicalKey -> "saved" | "applied" | "hidden"
  };

  const SENIOR_GUARD_RE = /\b(?:staff|principal|lead|director|senior|sr\.?|vp|head\s+of|manager)\b/i;
  const INTERN_PHD_RE = /\b(?:ph\.?d\.?|doctorate|intern(?:ship)?|co-?op|masters[\s-]only|m\.?s\.?[\s-]only)\b/i;
  const SALES_ENG_RE = /\b(?:sales|account)\s+engineer\b/i;
  const DATA_ROLES = new Set(["DA", "DE", "DS", "AE"]);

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

  const ROLE_COLORS = {
    DA: "#38bdf8",
    DE: "#34d399",
    DS: "#a78bfa",
  };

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

  async function loadData() {
    if (window.GHOSTJOB_DATA) {
      return window.GHOSTJOB_DATA;
    }
    const resp = await fetch("./data.json", { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }

  function getFilteredJobs() {
    const q = state.search.trim().toLowerCase();
    const list = (state.data?.jobs || []).filter((job) => {
      if (state.role !== "ALL" && job.role_family !== state.role) return false;
      if (state.level !== "ALL" && (job.experience_level || "Mid") !== state.level) return false;
      if (job.ghost_score > state.maxScore) return false;

      const salMax = job.annual_salary_max ?? job.annual_salary_mid;
      const hasSal = salMax !== null && salMax !== undefined && Number(salMax) > 0;

      if (state.location === "RELOC_100K") {
        if (job.location_bucket !== "US Relocation") return false;
        if (hasSal) {
          if (Number(salMax) < 100000) return false;
        } else if (!state.includeUndisclosedSalary) {
          return false;
        }
      } else if (state.location !== "ALL" && job.location_bucket !== state.location) {
        return false;
      }

      if (state.minSalary > 0) {
        if (hasSal) {
          if (Number(salMax) < state.minSalary) return false;
        } else if (!state.includeUndisclosedSalary) {
          return false;
        }
      }

      const st = getJobStatus(job);
      if (state.statusFilter === "ACTIVE" && st === "hidden") return false;
      if (
        state.statusFilter !== "ACTIVE" &&
        state.statusFilter !== "ALL" &&
        st !== state.statusFilter
      ) {
        return false;
      }

      if (q) {
        const hay = [
          job.title,
          job.company,
          job.location,
          job.experience_level,
          job.source,
          ...(job.skills || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const dir = state.sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const k = state.sortBy;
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
    return list;
  }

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

  function activeFilterLabel() {
    const parts = [];
    if (state.role !== "ALL") parts.push(state.role === "CS" ? "CS/SWE" : state.role);
    if (state.level !== "ALL") parts.push(state.level);
    if (state.location === "RELOC_100K") parts.push("Reloc $100k+");
    else if (state.location !== "ALL") parts.push(state.location);
    if (state.minSalary > 0) parts.push(`≥$${Math.round(state.minSalary / 1000)}k`);
    if (state.maxScore < 100) parts.push(`≤${state.maxScore}`);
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

  function renderKPIs(filtered) {
    const allCount = state.data.jobs.length;
    const count = filtered.length;
    const scopeText = activeFilterLabel();
    const freshLow = filtered.filter((j) => j.days_open < 14 && j.ghost_score <= 24).length;
    const freshPct = count ? ((freshLow / count) * 100).toFixed(1) : "0.0";
    const avgScore = count
      ? (filtered.reduce((s, j) => s + Number(j.ghost_score || 0), 0) / count).toFixed(1)
      : "0.0";
    const salaries = filtered
      .map((j) => j.annual_salary_mid)
      .filter((v) => v !== null && v !== undefined && v > 0);
    const medSal = median(salaries);

    el("kpi-total").textContent = count;
    el("kpi-total-sub").textContent =
      count === allCount ? `All ${allCount} active roles` : `${scopeText} (of ${allCount})`;

    el("kpi-fresh").textContent = `${freshPct}%`;
    el("kpi-fresh-sub").textContent = `${freshLow} of ${count} postings (<14d & low risk)`;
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
    el("kpi-salary-sub").textContent = `${salaries.length} of ${count} disclosed (${scopeText})`;
  }

  function renderTierBreakdown(filtered) {
    const container = el("tier-breakdown");
    const counts = { Low: 0, Moderate: 0, Elevated: 0, High: 0 };
    filtered.forEach((j) => {
      counts[j.risk_tier] = (counts[j.risk_tier] || 0) + 1;
    });
    const total = Math.max(1, filtered.length);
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
                rx="2" fill="${ROLE_COLORS[r]}" opacity="0.92"></rect>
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
              <span style="color:${ROLE_COLORS[r]};">${r}</span>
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
    const parts = loc.split(";").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 2) {
      const label = job.location_bucket === "San Antonio, TX" ? "San Antonio, TX" : parts[0];
      return `<span title="${escapeHtml(loc)}">${escapeHtml(label)} <span class="dim">(+${parts.length - 1} locations)</span></span>`;
    }
    if (loc.length > 52) {
      return `<span title="${escapeHtml(loc)}">${escapeHtml(loc.slice(0, 49))}…</span>`;
    }
    return escapeHtml(loc);
  }

  function locationHighlightTag(job) {
    const tags = [];
    if (job.location_bucket === "San Antonio, TX") {
      tags.push('<span class="tag-satx">&#9733; San Antonio</span>');
    } else if (job.location_bucket === "Remote") {
      tags.push('<span class="tag-remote">Remote US</span>');
    } else if (job.location_bucket === "US Relocation") {
      tags.push('<span class="tag-reloc">US Reloc</span>');
    }
    if (job.is_100k_plus) {
      tags.push('<span class="tag-100k">$100k+</span>');
    }
    return tags.join(" ");
  }

  function levelTag(level) {
    const lv = level || "Mid";
    const cls = lv === "Entry / New Grad" ? "tag-level tag-entry" : "tag-level";
    return `<span class="${cls}">${escapeHtml(lv)}</span>`;
  }

  function getTopPicks() {
    const locRank = { "San Antonio, TX": 0, Remote: 1, "US Relocation": 2, Texas: 3, Other: 4 };
    const expRank = { "Entry / New Grad": 0, Mid: 1, Senior: 2 };

    const candidates = (state.data?.jobs || []).filter((job) => {
      if (getJobStatus(job) === "hidden") return false;
      if (Number(job.ghost_score) > 35) return false;
      if (state.picksScope === "data" && !DATA_ROLES.has(job.role_family)) return false;
      if (SALES_ENG_RE.test(job.title || "") || job.is_sales_eng) return false;
      if (!state.picksIncludeInterns) {
        if (job.is_intern_or_phd || INTERN_PHD_RE.test(job.title || "")) return false;
      }
      if (!state.picksIncludeSenior) {
        if ((job.experience_level || "Mid") === "Senior") return false;
        if (SENIOR_GUARD_RE.test(job.title || "")) return false;
      }
      return true;
    });

    candidates.sort((a, b) => {
      const ea = expRank[a.experience_level || "Mid"] ?? 2;
      const eb = expRank[b.experience_level || "Mid"] ?? 2;
      if (ea !== eb) return ea - eb;

      const pa = a.is_100k_plus ? 0 : 1;
      const pb = b.is_100k_plus ? 0 : 1;
      if (pa !== pb) return pa - pb;

      if (a.ghost_score !== b.ghost_score) return a.ghost_score - b.ghost_score;
      if ((Number(a.days_open) || 0) !== (Number(b.days_open) || 0)) {
        return (Number(a.days_open) || 0) - (Number(b.days_open) || 0);
      }

      const la = locRank[a.location_bucket] ?? 4;
      const lb = locRank[b.location_bucket] ?? 4;
      return la - lb;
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
        '<div class="empty-state" style="grid-column:1/-1;">No matching early-career postings yet. Try toggling "Include Senior" or switching to "All CS Roles".</div>';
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
              <span class="badge-role role-${escapeHtml(job.role_family)}">${escapeHtml(job.role_family)}</span>
              ${levelTag(job.experience_level)}
              ${locationHighlightTag(job)}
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
    const rows = getFilteredJobs();
    if (!rows.length) {
      alert("No filtered jobs to export.");
      return;
    }
    const headers = [
      "status",
      "title",
      "company",
      "role_family",
      "experience_level",
      "location",
      "location_bucket",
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
    rows.forEach((j) => {
      lines.push(
        [
          getJobStatus(j) || "active",
          j.title,
          j.company,
          j.role_family,
          j.experience_level || "Mid",
          j.location,
          j.location_bucket,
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

  function renderJobTable(filtered) {
    const tbody = el("job-tbody");
    el("table-count").textContent = `${filtered.length.toLocaleString("en-US")} posting${filtered.length === 1 ? "" : "s"}`;

    if (!filtered.length) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="empty-state">No postings match your current filters.</td></tr>';
      renderPagination(0, 0);
      return;
    }

    const visibleSlice = filtered.slice(0, state.visibleLimit);
    const rowsHtml = visibleSlice
      .map((job) => {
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

          detailRow = `
            <tr class="detail-row">
              <td colspan="6">
                <div class="detail-panel">
                  <div class="detail-section">
                    <h4>Ghost &amp; Scam Risk Breakdown (${job.ghost_score}/100 · ${escapeHtml(job.risk_tier)})</h4>
                    ${coStatsHtml}
                    ${reasonsHtml}
                  </div>
                  <div class="detail-section">
                    <h4>Extracted Skills</h4>
                    <div class="skill-chips">${skillsHtml}</div>
                    <h4>Posting Metadata</h4>
                    <div class="meta-grid">
                      <div><span class="lbl">Source Feed</span>${escapeHtml(job.source)}</div>
                      <div><span class="lbl">Location Bucket</span>${escapeHtml(job.location_bucket)}</div>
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
          job.location_bucket === "San Antonio, TX"
            ? "satx-row"
            : job.location_bucket === "Remote"
            ? "priority-row"
            : "",
          jobStatus === "hidden" ? "row-hidden" : "",
        ]
          .filter(Boolean)
          .join(" ");

        return `
          <tr class="job-row ${rowClass} ${isExpanded ? "expanded" : ""}" data-uid="${escapeHtml(job.job_uid)}">
            <td>
              <div class="job-title"><span class="chevron">&#9654;</span>${escapeHtml(job.title)}${matchBadge}</div>
              <div class="job-sub">${escapeHtml(job.company)} · ${levelTag(job.experience_level)}${repostTag}</div>
              <div class="status-actions">
                <button type="button" class="act-pill ${jobStatus === "saved" ? "active-saved" : ""}" data-action="saved" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "saved" ? "★ Saved" : "Save"}</button>
                <button type="button" class="act-pill ${jobStatus === "applied" ? "active-applied" : ""}" data-action="applied" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "applied" ? "✓ Applied" : "Applied"}</button>
                <button type="button" class="act-pill ${jobStatus === "hidden" ? "active-hidden" : ""}" data-action="hidden" data-uid="${escapeHtml(job.job_uid)}">${jobStatus === "hidden" ? "Unhide" : "Hide"}</button>
              </div>
            </td>
            <td><span class="badge-role role-${escapeHtml(job.role_family)}">${escapeHtml(job.role_family)}</span></td>
            <td>
              <div>${formatLocationDisplay(job)} ${locationHighlightTag(job)}</div>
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

    renderPagination(filtered.length, visibleSlice.length);
  }

  function renderAll() {
    const filtered = getFilteredJobs();
    renderStatusSummary();
    renderKPIs(filtered);
    renderTierBreakdown(filtered);
    renderJobTable(filtered);
  }

  function bindControls() {
    document.querySelectorAll(".role-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".role-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.role = btn.dataset.role;
        state.visibleLimit = PAGE_SIZE;
        state.expandedUid = null;
        renderAll();
      });
    });

    el("level-filter").addEventListener("change", (e) => {
      state.level = e.target.value;
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderAll();
    });

    el("loc-filter").addEventListener("change", (e) => {
      state.location = e.target.value;
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      renderAll();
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

    el("search-input").addEventListener("input", (e) => {
      state.search = e.target.value;
      state.visibleLimit = PAGE_SIZE;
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
      state.level = "ALL";
      state.location = "ALL";
      state.minSalary = 0;
      state.includeUndisclosedSalary = true;
      state.statusFilter = "ACTIVE";
      state.maxScore = 100;
      state.search = "";
      state.sortBy = "ghost_score";
      state.sortDir = "desc";
      state.visibleLimit = PAGE_SIZE;
      state.expandedUid = null;
      document.querySelectorAll(".role-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.role === "ALL");
      });
      el("level-filter").value = "ALL";
      el("loc-filter").value = "ALL";
      el("salary-filter").value = "0";
      el("include-undisclosed-salary").checked = true;
      el("status-filter").value = "ACTIVE";
      el("sort-select").value = "ghost_score:desc";
      el("score-filter").value = "100";
      el("score-val").textContent = "100";
      el("search-input").value = "";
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

    el("picks-include-interns").addEventListener("change", (e) => {
      state.picksIncludeInterns = Boolean(e.target.checked);
      renderTopPicks();
    });

    el("picks-include-senior").addEventListener("change", (e) => {
      state.picksIncludeSenior = Boolean(e.target.checked);
      renderTopPicks();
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

  const REMOTE_DATA_URL =
    "https://raw.githubusercontent.com/RedCombat/ghostjob-radar/main/dashboard/data.json";

  async function tryRefreshRemoteData() {
    if (!window.location.protocol.startsWith("http")) return;
    // Skip remote check on localhost so local QA stays completely isolated
    if (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") return;
    try {
      const resp = await fetch(REMOTE_DATA_URL, { cache: "no-store" });
      if (!resp.ok) return;
      const fresh = await resp.json();
      if (
        fresh &&
        fresh.generated_at &&
        (!state.data?.generated_at || new Date(fresh.generated_at) > new Date(state.data.generated_at))
      ) {
        state.data = fresh;
        renderHeader();
        renderTopPicks();
        renderQualitySummary();
        renderSkillChart();
        renderAll();
      }
    } catch {
      // Keep bundled local data.js silently if offline or rate-limited
    }
  }

  async function init() {
    try {
      state.data = await loadData();
      loadStatuses();
      loadMySkills();
      renderHeader();
      renderTopPicks();
      renderQualitySummary();
      renderSkillChart();
      bindControls();
      renderAll();
      tryRefreshRemoteData();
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
