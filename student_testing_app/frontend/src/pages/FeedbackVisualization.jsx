import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import Link from "../components/Link";
import { useLegacyStylesheet, useTitle } from "../lib/hooks";
import { getAdminToken } from "../lib/config";

const LABELS = {
  gender: "Aké je tvoje pohlavie?",
  age: "Aký je tvoj vek?",
  experience: "Akú máš skúsenosť s programovaním?",
  field_of_study: "Aký je tvoj študijný odbor?",
  understand_questions: "Rozumel/a si úlohám?",
  easy_navigation: "Bolo používanie aplikácie pre teba intuitívne?",
  motivation_level: "Ako by si ohodnotil/a svoju motiváciu počas riešenia testu?",
  helpful_feedback: "Pomohla ti spätná väzba k odpovediam?",
  overall_usefulness: "Bol pre teba test užitočný?",
  difficulty_match: "Myslíš si, že úlohy boli primerané tvojej úrovni?",
  improved_skills: "Myslíš si, že si sa zlepšil/a v programovaní?",
  time_spent: "Koľko času si približne venoval/a riešeniu testu?",
  future_interest: "Chcel/a by si v budúcnosti riešiť viac takýchto úloh?",
  ui_satisfaction: "Bola pre teba vizuálna stránka a dizajn aplikácie vyhovujúca?",
  improvement_suggestion: "Máš návrhy na zlepšenie?",
};

function QuestionChart({ question, answers }) {
  const ref = useRef(null);
  useEffect(() => {
    const chart = new Chart(ref.current.getContext("2d"), {
      type: "bar",
      data: {
        labels: Object.keys(answers),
        datasets: [{
          label: "Odpovede (%)",
          data: Object.values(answers),
          backgroundColor: "#4caf50",
          borderRadius: 4,
          barThickness: 22,
        }],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (context) => `${context.label}: ${context.raw}%` } },
        },
        scales: {
          x: { ticks: { callback: (val) => `${val}%` }, max: 100, grid: { display: false } },
          y: { ticks: { font: { size: 13 } }, grid: { display: false } },
        },
      },
    });
    return () => chart.destroy();
  }, [answers]);

  return (
    <div style={{ marginBottom: "30px", background: "#fafafa", border: "1px solid #e0e0e0", borderRadius: "8px", padding: "15px", boxShadow: "0 2px 6px rgba(0,0,0,0.05)" }}>
      <h3 style={{ marginBottom: "10px", fontSize: "1.1em", color: "#333" }}>{LABELS[question] || question}</h3>
      <canvas id={`chart-${question}`} className="feedback-chart" ref={ref} style={{ maxHeight: "200px", width: "100%" }}></canvas>
    </div>
  );
}

function Insights({ summary, total }) {
  const helper = (key, label, all = false) => {
    const obj = summary[key];
    if (!obj) return null;
    if (all) {
      return (
        <li><strong>{label}:</strong><ul style={{ marginTop: "4px" }}>
          {Object.entries(obj).map(([k, v]) => <li key={k}>{k}: {v}%</li>)}
        </ul></li>
      );
    }
    const maxEntry = Object.entries(obj).sort((a, b) => b[1] - a[1])[0];
    if (maxEntry) return <li><strong>{label}:</strong> {maxEntry[0]} ({maxEntry[1]}%)</li>;
    return null;
  };

  let avgAge = "N/A";
  if (summary.age) {
    let totalAgeSum = 0;
    let totalCount = 0;
    for (const [ageStr, percent] of Object.entries(summary.age)) {
      const age = parseInt(ageStr, 10);
      if (!isNaN(age)) {
        totalAgeSum += age * (percent / 100);
        totalCount += 1;
      }
    }
    if (totalCount > 0) avgAge = Math.round(totalAgeSum);
  }

  return (
    <>
      <ul>
        {helper("gender", "Rozloženie pohlavia", true)}
        <li><strong>Priemerný vek:</strong> {avgAge}</li>
        {helper("experience", "Úroveň skúseností")}
        {helper("understand_questions", "Rozumenie úlohám")}
        {helper("easy_navigation", "Používanie aplikácie")}
        {helper("motivation_level", "Úroveň motivácie")}
        {helper("helpful_feedback", "Spätná väzba k odpovediam bola užitočná")}
        {helper("overall_usefulness", "Celková užitočnosť aplikácie")}
        {helper("improved_skills", "Zlepšenie v programovaní")}
        {helper("time_spent", "Čas venovaný riešeniu testu")}
        {helper("future_interest", "Záujem o ďalšie využívanie aplikácie")}
      </ul>
      <p><strong>Celkový počet respondentov:</strong> {total}</p>
    </>
  );
}

export default function FeedbackVisualization() {
  useTitle("Prehľad dotazníka - Admin");
  useLegacyStylesheet();
  const [data, setData] = useState(null);

  useEffect(() => {
    (async () => {
      const res = await fetch("/admin/feedback/summary?token=" + getAdminToken());
      const { summary, total_responses } = await res.json();
      if (summary && typeof summary === "object") setData({ summary, total: total_responses });
    })();
  }, []);

  return (
    <div className="container">
      <h1>Vyhodnotenie dotazníka</h1>
      <div id="feedback-summary" className="left-align" style={{ marginBottom: "40px" }}>
        {data && <Insights summary={data.summary} total={data.total} />}
      </div>
      <h2>Jednotlivé otázky</h2>
      <div id="charts-section">
        {data && Object.entries(data.summary).map(([question, answers]) => (
          <QuestionChart key={question} question={question} answers={answers} />
        ))}
      </div>
      <div className="btn-container">
        <Link href="/" className="btn">Späť na domov</Link>
      </div>
    </div>
  );
}
