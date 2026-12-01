import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";

function CatRow({ name, value, percent }) {
  return (
    <div className="cat-row">
      <div className="cat-row__head">
        <span className="cat-row__name">{name}</span>
        {" "}
        <span className="cat-row__val">{value}</span>
      </div>
      <div className="cat-bar"><div className="cat-bar__fill" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}></div></div>
    </div>
  );
}

function Donut({ values, labels }) {
  const ref = useRef(null);
  useEffect(() => {
    const styles = getComputedStyle(document.documentElement);
    const textColor = styles.getPropertyValue("--text").trim() || "#333";
    const chart = new Chart(ref.current.getContext("2d"), {
      type: "doughnut",
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: [
            styles.getPropertyValue("--primary").trim() || "#0066cc",
            styles.getPropertyValue("--danger").trim() || "#c4000f",
          ],
          borderWidth: 0,
          borderRadius: 4,
          spacing: 2,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        cutout: "68%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: textColor, usePointStyle: true, pointStyle: "circle", boxWidth: 8, boxHeight: 8, padding: 14,
              font: { size: 13, family: styles.getPropertyValue("--font").trim() || undefined },
            },
          },
        },
      },
    });
    return () => chart.destroy();
  }, []);
  return <canvas id="tasksChart" ref={ref}></canvas>;
}

export default function Stats() {
  const { t, tr, category } = useI18n();
  useTitle("AdaptPy – Štatistika");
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

  const tk = stats && stats.tasks;
  const showTasks = !!(tk && tk.total > 0);
  const showTaskCats = showTasks && !!(tk.categories && tk.categories.length);
  const showPretest = !!(stats && stats.pretest && stats.pretest.done && stats.pretest.categories.length);
  const showEmpty = loaded && !showTasks && !showPretest;

  const kpi = (v, l) => (
    <div className="stats-kpi"><div className="stats-kpi__v">{v}</div><div className="stats-kpi__l">{l}</div></div>
  );

  return (
    <AppShell
      active="stats"
      mainClass="app-main app-main--centered"
      greeting={<><h1>{t("stats.title")}</h1><p>{t("stats.subtitle")}</p></>}
    >
      <div className="centered-card" style={{ maxWidth: "640px" }}>
        <div className="card" id="tasks-card" style={{ display: showTasks ? "block" : "none", marginBottom: "18px" }}>
          <div className="stats-section-title">{t("stats.tasksTitle")}</div>
          <div className="stats-hero">
            <div className="stats-donut">
              {showTasks && <Donut values={[tk.solved, tk.failed]} labels={[tr("stats.solved", "Vyriešené"), tr("stats.failed", "Nevyriešené")]} />}
            </div>
            <div className="stats-big">
              <div className="stats-big__value" id="tasks-solved">{showTasks ? `${tk.solved}/${tk.total}` : "–"}</div>
              <div className="stats-big__label">{t("stats.tasksSolvedOf")}</div>
            </div>
          </div>
          <div className="stats-kpis" id="tasks-kpis">
            {showTasks && (
              <>
                {kpi(tk.score_percent != null ? `${tk.score_percent} %` : "–", tr("stats.tasksScore", "hodnotenie úloh"))}
                {kpi(tk.solved_first_try, tr("stats.tasksFirstTry", "na prvý pokus"))}
                {kpi(tk.hints_used, tr("stats.tasksHints", "použitých nápoved"))}
              </>
            )}
          </div>
          <div className="stats-note">{t("stats.scoreNote")}</div>
        </div>

        <div className="card" id="tasks-cats-card" style={{ display: showTaskCats ? "block" : "none", marginBottom: "18px" }}>
          <div className="stats-section-title">{t("stats.tasksByCategory")}</div>
          <div className="cat-list" id="tasks-cats">
            {showTaskCats && tk.categories.map((c, i) => (
              <CatRow key={i} name={category(c.category)} percent={c.score_percent}
                value={`${c.solved}/${c.total} · ${tr("stats.score", "hodnotenie")} ${c.score_percent} %`} />
            ))}
          </div>
        </div>

        <div className="card" id="pretest-cats-card" style={{ display: showPretest ? "block" : "none" }}>
          <div className="stats-section-title">{t("stats.pretestByCategory")}</div>
          <div className="cat-list" id="pretest-cats">
            {showPretest && stats.pretest.categories.map((c, i) => (
              <CatRow key={i} name={category(c.category)} percent={c.accuracy} value={`${c.correct}/${c.total} · ${c.accuracy}%`} />
            ))}
          </div>
        </div>

        <div className="card" id="stats-empty" style={{ display: showEmpty ? "block" : "none" }}>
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
