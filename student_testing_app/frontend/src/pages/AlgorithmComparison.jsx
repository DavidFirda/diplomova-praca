import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import Link from "../components/Link";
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
  useTitle("Porovnanie algoritmov");
  useLegacyStylesheet();
  const [data, setData] = useState(null);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/admin/algorithms/stats?token=${getAdminToken()}`);
      const d = await res.json();
      const summary = d.summary;
      const algorithms = Object.keys(summary);
      const combinedScores = {};
      algorithms.forEach((algo) => {
        const overall = summary[algo].avg_overall_accuracy || 0;
        const weak = summary[algo].avg_weak_accuracy || 0;
        combinedScores[algo] = 0.6 * overall + 0.4 * weak;
      });
      setData({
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
              label: "Priemerná celková presnosť správnej odpovede (%)",
              data: algorithms.map((a) => summary[a].avg_overall_accuracy),
              backgroundColor: "#2196f3",
            }],
          },
          options: {
            plugins: { title: { display: true, text: "Celková úspešnosť algoritmov" } },
            scales: { y: { beginAtZero: true, max: 100 } },
          },
        },
        weakConfig: {
          type: "bar",
          data: {
            labels: algorithms,
            datasets: [{
              label: "Presnosť správnej odpovede v slabých kategóriách (%)",
              data: algorithms.map((a) => summary[a].avg_weak_accuracy),
              backgroundColor: "#4caf50",
            }],
          },
          options: {
            plugins: { title: { display: true, text: "Úspešnosť v slabých kategóriách" } },
            scales: { y: { beginAtZero: true, max: 100 } },
          },
        },
        categoryConfigs: algorithms.map((algo) => {
          const categories = summary[algo].category_stats || {};
          const labels = Object.keys(categories);
          return {
            type: "bar",
            data: {
              labels,
              datasets: [{
                label: "Celkový počet otázok",
                data: labels.map((cat) => categories[cat].total || 0),
                backgroundColor: "rgba(33, 150, 243, 0.7)",
              }],
            },
            options: {
              responsive: true,
              plugins: { title: { display: true, text: `Rozbor kategórií - ${algo}` } },
              scales: { y: { beginAtZero: true } },
            },
          };
        }),
      });
    })();
  }, []);

  return (
    <div className="container">
      <h1>Porovnanie algoritmov</h1>
      <div style={{ marginBottom: "40px" }}>
        {data && <BarChart config={data.overallConfig} height="100" />}
      </div>
      <div style={{ marginBottom: "40px" }}>
        {data && <BarChart config={data.weakConfig} height="100" />}
      </div>
      <div id="algo-stats-summary" style={{ fontSize: "1.1em" }}>
        {data && (
          <>
            <p><strong>Počet študentov testovaných na algoritmoch:</strong></p>
            <ul>
              {data.algorithms.map((algo) => <li key={algo}>{`${algo}: ${data.summary[algo].count} študentov`}</li>)}
            </ul>
            <p><strong>Najlepší algoritmus podľa priemernej celkovej presnosti:</strong> {data.bestOverall}</p>
            <p><strong>Najlepší algoritmus v zameraní na slabé kategórie:</strong> {data.bestWeak}</p>
            <p><strong>Celkovo najefektívnejší algoritmus (aj v priemernej presnosti aj v zamerani na slabé kategórie):</strong> {data.bestCombined}</p>
          </>
        )}
      </div>
      <div id="algo-category-details" className="category-summary-section" style={{ marginTop: "40px" }}>
        {data && (
          <>
            <h3>🧩 Detail kategórií pre každý algoritmus:</h3>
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
                          <th>Kategória</th>
                          <th>Počet otázok</th>
                          <th>Počet krát ako slabá</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(categories).map(([cat, val]) => (
                          <tr key={cat}>
                            <td>{cat}</td>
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
        <Link href="/" className="btn">Späť na domov</Link>
      </div>
    </div>
  );
}
