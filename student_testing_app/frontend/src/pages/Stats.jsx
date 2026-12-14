import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";

// Farba kategórie = jej poradie v taxonómii (backend/taxonomy.py) -> --cat-1 až --cat-4
// v css/parts/06-stats.css. Farba patrí kategórii, nie poradiu podľa výsledku.
const catVar = (i) => `--cat-${(i % 4) + 1}`;

function cssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

// Prekreslenie grafu po prepnutí svetlej/tmavej témy (farby sa čítajú z CSS premenných).
function useThemeTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const obs = new MutationObserver(() => setTick((n) => n + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  return tick;
}

function sourceLabel(tr, source) {
  if (source === "task") return tr("stats.srcTaskOne", "Úloha");
  if (source === "predtest") return tr("stats.srcPretestOne", "Predtest");
  return tr("stats.srcTestOne", "Test");
}

function resultLabel(tr, result) {
  if (result >= 1) return `✓ ${tr("stats.resultCorrect", "správne")}`;
  if (result <= 0) return `✗ ${tr("stats.resultWrong", "nesprávne")}`;
  return `◐ ${tr("stats.resultPartial", "s nápovedou")} (${Math.round(result * 100)} %)`;
}

// ------------------------------------------------------------
// Vývoj znalostí: odhad zvládnutia kategórií po každom výsledku
// ------------------------------------------------------------
function TrendChart({ knowledge }) {
  const { tr, category, lang } = useI18n();
  const ref = useRef(null);
  const themeTick = useThemeTick();
  const { timeline, categories, weak_threshold: threshold } = knowledge;

  useEffect(() => {
    const text = cssVar("--text", "#1d1d1f");
    const muted = cssVar("--text-muted", "#5f5f64");
    const faint = cssVar("--text-faint", "#66666b");
    const grid = cssVar("--border", "#dcdce1");
    const font = { family: cssVar("--font", undefined), size: 12 };
    const labels = timeline.map((p) => p.n);

    const line = (label, data, color, extra = {}) => ({
      label, data, borderColor: color, backgroundColor: color,
      borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, pointHitRadius: 10,
      pointHoverBorderWidth: 2, pointHoverBorderColor: cssVar("--surface", "#fff"),
      tension: 0, ...extra,
    });

    const datasets = [
      ...categories.map((c, i) => line(category(c.category), timeline.map((p) => p.estimates[c.category]), cssVar(catVar(i), "#257de0"))),
      line(tr("stats.trendOverall", "Celkovo"), timeline.map((p) => p.overall), text, { borderWidth: 2.5, borderDash: [6, 4] }),
      line(tr("stats.trendThreshold", "Hranica slabej kategórie"), timeline.map(() => threshold), faint,
        { borderWidth: 1, borderDash: [2, 4], pointHoverRadius: 0, pointHitRadius: 0, tension: 0, isThreshold: true }),
    ];

    const chart = new Chart(ref.current.getContext("2d"), {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 400 },
        interaction: { mode: "index", intersect: false },
        scales: {
          y: {
            min: 0, max: 100,
            ticks: { stepSize: 25, color: muted, font, callback: (v) => `${v} %` },
            grid: { color: grid, drawTicks: false }, border: { display: false },
          },
          x: {
            title: { display: true, text: tr("stats.trendX", "poradie výsledku"), color: muted, font },
            ticks: { color: muted, font, maxTicksLimit: 12, autoSkip: true, maxRotation: 0 },
            grid: { display: false }, border: { color: grid },
          },
        },
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: text, font, usePointStyle: true, pointStyle: "line", boxWidth: 18, padding: 14,
              filter: (item, data) => !data.datasets[item.datasetIndex].isThreshold,
            },
          },
          tooltip: {
            filter: (item) => !item.dataset.isThreshold,
            itemSort: (a, b) => b.parsed.y - a.parsed.y,
            callbacks: {
              title: (items) => {
                const p = timeline[items[0].dataIndex];
                const sub = p.subcategory ? ` › ${category(p.subcategory)}` : "";
                const lines = [`#${p.n} · ${sourceLabel(tr, p.source)} · ${category(p.category)}${sub}`, resultLabel(tr, p.result)];
                // odmena POMDP = zmena odhadu zvládnutia (model študenta)
                if (p.reward != null) {
                  const r = p.reward > 0 ? `+${p.reward}` : `${p.reward}`;
                  const change = p.concept_before != null ? ` (${p.concept_before} → ${p.concept_after} %)` : "";
                  lines.push(`${tr("stats.reward", "odmena POMDP")} ${r}${change}`);
                }
                return lines;
              },
              label: (item) => ` ${item.dataset.label}: ${item.parsed.y} %`,
            },
          },
        },
      },
    });
    return () => chart.destroy();
  }, [knowledge, lang, themeTick]);

  return <div className="stats-trend"><canvas ref={ref} aria-label={tr("stats.trendTitle", "Vývoj znalostí")} role="img"></canvas></div>;
}

// ------------------------------------------------------------
// Úspešnosť podľa kategórií (rozbaliteľné na podkategórie)
// ------------------------------------------------------------
function sourcesText(tr, row) {
  const parts = [];
  if (row.pretest.total) parts.push(`${tr("stats.srcPretest", "predtest")} ${row.pretest.correct}/${row.pretest.total}`);
  if (row.test.total) parts.push(`${tr("stats.srcTest", "testy")} ${row.test.correct}/${row.test.total}`);
  if (row.tasks.total) parts.push(`${tr("stats.srcTasks", "úlohy")} ${row.tasks.solved}/${row.tasks.total} (${row.tasks.score_percent} %)`);
  return parts.length ? parts.join(" · ") : tr("stats.noResults", "zatiaľ bez výsledkov");
}

function Bar({ percent, color, thin }) {
  return (
    <div className={`know-bar${thin ? " know-bar--thin" : ""}`}>
      <div className="know-bar__fill" style={{ width: `${percent == null ? 0 : percent}%`, background: `var(${color})` }}></div>
    </div>
  );
}

function CategoryRow({ row, index }) {
  const { tr, category } = useI18n();
  const color = catVar(index);
  return (
    <details className="know-cat">
      <summary className="know-cat__summary">
        <div className="know-cat__head">
          <span className="know-swatch" style={{ background: `var(${color})` }} aria-hidden="true"></span>
          <span className="know-cat__name">{category(row.category)}</span>
          {row.weak && <span className="dash-pill dash-pill--warn">{tr("stats.weak", "slabá oblasť")}</span>}
          <span className="know-cat__pct">{row.percent == null ? "–" : `${row.percent} %`}</span>
          <svg className="know-cat__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </div>
        <Bar percent={row.percent} color={color} />
        <div className="know-cat__meta">
          {sourcesText(tr, row)}
          {row.items > 0 && row.estimate != null && ` · ${tr("stats.modelEstimate", "odhad zvládnutia")} ${row.estimate} %`}
        </div>
      </summary>
      <div className="know-subs">
        {row.subcategories.map((s) => (
          <div className="know-sub" key={s.subcategory}>
            <div className="know-sub__head">
              <span className="know-sub__name">{category(s.subcategory)}</span>
              <span className="know-sub__pct">{s.percent == null ? "–" : `${s.percent} %`}</span>
            </div>
            <Bar percent={s.percent} color={color} thin />
            <div className="know-cat__meta">
              {sourcesText(tr, s)}
              {s.observed && s.mastery != null && ` · ${tr("stats.modelEstimate", "odhad zvládnutia")} ${s.mastery} %`}
              {s.stagnation && ` · ${tr("stats.stagnation", "bez zlepšenia")}`}
              {s.review && ` · ${tr("stats.review", "na zopakovanie")}`}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}

export default function Stats() {
  const { t, tr } = useI18n();
  useTitle("title.stats");
  useAccessCheck();
  const [stats, setStats] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      let s = null;
      try {
        const r = await fetch("/api/auth/stats", { credentials: "include" });
        if (r.ok) s = await r.json();
      } catch (e) {}
      setStats(s);
      setLoaded(true);
    })();
  }, []);

  const k = stats && stats.knowledge;
  const tk = stats && stats.tasks;
  const hasData = !!(k && k.overall.items > 0);
  const showTrend = hasData && k.timeline.length >= 2;

  const kpi = (v, l) => (
    <div className="stats-kpi"><div className="stats-kpi__v">{v}</div><div className="stats-kpi__l">{l}</div></div>
  );

  return (
    <AppShell
      active="stats"
      mainClass="app-main app-main--centered"
      greeting={<><h1>{t("stats.title")}</h1><p>{t("stats.subtitle")}</p></>}
    >
      <div className="centered-card stats-page">
        {hasData && (
          <div className="card stats-card">
            <div className="stats-section-title">{tr("stats.overviewTitle", "Celkový prehľad")}</div>
            <div className="stats-big stats-big--left">
              <div className="stats-big__value">{k.overall.percent} %</div>
              <div className="stats-big__label">
                {tr("stats.overallLabel", "celková úspešnosť")}{" · "}
                {tr("stats.overallSub", "z {n} vyhodnotených úloh a otázok").replace("{n}", k.overall.items)}
              </div>
            </div>
            <div className="stats-kpis stats-kpis--auto">
              {kpi(stats.pretest.total ? `${stats.pretest.correct}/${stats.pretest.total}` : "–", tr("stats.kpiPretest", "predtest"))}
              {kpi(tk.total ? `${tk.solved}/${tk.total}` : "–", tr("stats.kpiTasks", "vyriešené úlohy"))}
              {kpi(tk.score_percent != null ? `${tk.score_percent} %` : "–", tr("stats.tasksScore", "hodnotenie úloh"))}
              {kpi(tk.solved_first_try, tr("stats.tasksFirstTry", "na prvý pokus"))}
              {kpi(tk.hints_used, tr("stats.tasksHints", "použitých nápoved"))}
            </div>
          </div>
        )}

        {hasData && (
          <div className="card stats-card">
            <div className="stats-section-title">{tr("stats.trendTitle", "Vývoj znalostí")}</div>
            {showTrend
              ? <TrendChart knowledge={k} />
              : <div className="stats-note">{tr("stats.trendEmpty", "Graf sa zobrazí po aspoň dvoch výsledkoch.")}</div>}
          </div>
        )}

        {hasData && (
          <div className="card stats-card">
            <div className="stats-section-title">{tr("stats.catTitle", "Úspešnosť podľa kategórií a podkategórií")}</div>
            <div className="know-list">
              {k.categories.map((row, i) => <CategoryRow key={row.category} row={row} index={i} />)}
            </div>
            <div className="stats-note">{tr("stats.catHint", "")} {t("stats.scoreNote")} {tr("stats.modelNote", "")}</div>
          </div>
        )}

        <div className="card" id="stats-empty" style={{ display: loaded && !hasData ? "block" : "none" }}>
          <div className="stats-empty">
            <div className="stats-empty__icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M3 3v18h18" /><path d="M7 15l3-4 3 2 4-6" /></svg>
            </div>
            <div className="stats-empty__title">{t("stats.emptyTitle")}</div>
            <div className="stats-empty__text">{t("stats.emptyText")}</div>
            <Link className="btn" href="/dashboard">{t("stats.emptyBtn")}</Link>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
