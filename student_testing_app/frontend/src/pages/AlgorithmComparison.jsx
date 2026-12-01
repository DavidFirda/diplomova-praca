import { useEffect, useMemo, useRef, useState } from "react";
import Chart from "chart.js/auto";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useLegacyStylesheet, useTitle } from "../lib/hooks";
import { getAdminToken } from "../lib/config";

function BarChart({ config, height, style }) {
  const ref = useRef(null);
  useEffect(() => {
    const chart = new Chart(ref.current.getContext("2d"), config);
    return () => chart.destroy();
  }, [config]);
  return <canvas ref={ref} height={height} style={style}></canvas>;
}

export default function AlgorithmComparison() {
  const { tr, category, lang } = useI18n();
  useTitle("title.algorithms");
  useLegacyStylesheet();
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/admin/algorithms/stats?token=${getAdminToken()}`);
      const d = await res.json();
      setSummary(d.summary);
    })();
  }, []);

  // grafy sa skladajú pri vykreslení, aby sa ich popisy prepli spolu s jazykom
  const data = useMemo(() => {
    if (!summary) return null;
    const algorithms = Object.keys(summary);
    const combinedScores = {};
    algorithms.forEach((algo) => {
      const overall = summary[algo].avg_overall_accuracy || 0;
      const weak = summary[algo].avg_weak_accuracy || 0;
      combinedScores[algo] = 0.6 * overall + 0.4 * weak;
    });
    return {
      summary,
      algorithms,
      bestOverall: algorithms.reduce((a, b) => (summary[a].avg_overall_accuracy > summary[b].avg_overall_accuracy ? a : b)),
      bestWeak: algorithms.reduce((a, b) => (summary[a].avg_weak_accuracy > summary[b].avg_weak_accuracy ? a : b)),
      bestCombined: algorithms.reduce((a, b) => (combinedScores[a] > combinedScores[b] ? a : b)),
      overallConfig: {
        type: "bar",
        data: {
          labels: algorithms,
          datasets: [{
            label: tr("algo.overallLabel", "Priemerná celková presnosť správnej odpovede (%)"),
            data: algorithms.map((a) => summary[a].avg_overall_accuracy),
            backgroundColor: "#2196f3",
          }],
        },
        options: {
          plugins: { title: { display: true, text: tr("algo.overallTitle", "Celková úspešnosť algoritmov") } },
          scales: { y: { beginAtZero: true, max: 100 } },
        },
      },
      weakConfig: {
        type: "bar",
        data: {
          labels: algorithms,
          datasets: [{
            label: tr("algo.weakLabel", "Presnosť správnej odpovede v slabých kategóriách (%)"),
            data: algorithms.map((a) => summary[a].avg_weak_accuracy),
            backgroundColor: "#4caf50",
          }],
        },
        options: {
          plugins: { title: { display: true, text: tr("algo.weakTitle", "Úspešnosť v slabých kategóriách") } },
          scales: { y: { beginAtZero: true, max: 100 } },
        },
      },
      categoryConfigs: algorithms.map((algo) => {
        const categories = summary[algo].category_stats || {};
        const labels = Object.keys(categories);
        return {
          type: "bar",
          data: {
            labels: labels.map((c) => category(c)),
            datasets: [{
              label: tr("algo.questionsTotal", "Celkový počet otázok"),
              data: labels.map((cat) => categories[cat].total || 0),
              backgroundColor: "rgba(33, 150, 243, 0.7)",
            }],
          },
          options: {
            responsive: true,
            plugins: { title: { display: true, text: `${tr("algo.catBreakdown", "Rozbor kategórií")} - ${algo}` } },
            scales: { y: { beginAtZero: true } },
          },
        };
      }),
    };
  }, [summary, lang]);

  return (
    <div className="container">
      <h1>{tr("algo.title", "Porovnanie algoritmov")}</h1>
      <div style={{ marginBottom: "40px" }}>
        {data && <BarChart config={data.overallConfig} height="100" />}
      </div>
      <div style={{ marginBottom: "40px" }}>
        {data && <BarChart config={data.weakConfig} height="100" />}
      </div>
      <div id="algo-stats-summary" style={{ fontSize: "1.1em" }}>
        {data && (
          <>
            <p><strong>{tr("algo.studentsPerAlgo", "Počet študentov testovaných na algoritmoch:")}</strong></p>
            <ul>
              {data.algorithms.map((algo) => <li key={algo}>{`${algo}: ${data.summary[algo].count} ${tr("algo.students", "študentov")}`}</li>)}
            </ul>
            <p><strong>{tr("algo.bestOverall", "Najlepší algoritmus podľa priemernej celkovej presnosti:")}</strong> {data.bestOverall}</p>
            <p><strong>{tr("algo.bestWeak", "Najlepší algoritmus v zameraní na slabé kategórie:")}</strong> {data.bestWeak}</p>
            <p><strong>{tr("algo.bestCombined", "Celkovo najefektívnejší algoritmus (aj v priemernej presnosti aj v zameraní na slabé kategórie):")}</strong> {data.bestCombined}</p>
          </>
        )}
      </div>
      <div id="algo-category-details" className="category-summary-section" style={{ marginTop: "40px" }}>
        {data && (
          <>
            <h3>🧩 {tr("algo.catDetail", "Detail kategórií pre každý algoritmus:")}</h3>
            {data.algorithms.map((algo, i) => {
              const categories = data.summary[algo].category_stats || {};
              return (
                <div key={algo} style={{ marginBottom: "40px" }}>
                  <BarChart config={data.categoryConfigs[i]} style={{ marginTop: "15px", maxHeight: "250px", width: "100%" }} />
                  <div>
                    <table border="1" style={{ borderCollapse: "collapse", marginTop: "10px" }}>
                      <thead>
                        <tr style={{ background: "#f0f0f0" }}>
                          <th colSpan="3">{algo}</th>
                        </tr>
                        <tr>
                          <th>{tr("algo.colCategory", "Kategória")}</th>
                          <th>{tr("algo.colQuestions", "Počet otázok")}</th>
                          <th>{tr("algo.colWeak", "Počet krát ako slabá")}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(categories).map(([cat, val]) => (
                          <tr key={cat}>
                            <td>{category(cat)}</td>
                            <td>{val.total}</td>
                            <td>{val.weak_count}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      <div className="btn-container">
        <Link href="/" className="btn">{tr("common.backHome", "Späť na domov")}</Link>
      </div>
    </div>
  );
}
