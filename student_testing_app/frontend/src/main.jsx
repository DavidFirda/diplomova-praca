import "codemirror/lib/codemirror.css";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";
import App from "./App";
import { I18nProvider } from "./lib/i18n";
import { applyTheme } from "./lib/theme";
import { initMotion } from "./lib/motion";
import { setRouter } from "./lib/nav";
import Landing from "./pages/Landing";

const page = (load) => ({
  lazy: async () => ({ Component: (await load()).default }),
});

applyTheme();
initMotion();

const router = createBrowserRouter([
  {
    element: <App />,
    HydrateFallback: () => null,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/login", ...page(() => import("./pages/Login")) },
      { path: "/register", ...page(() => import("./pages/Register")) },
      { path: "/forgot-password", ...page(() => import("./pages/ForgotPassword")) },
      { path: "/reset-password", ...page(() => import("./pages/ResetPassword")) },
      { path: "/change-password", ...page(() => import("./pages/ChangePassword")) },
      { path: "/dashboard", ...page(() => import("./pages/Dashboard")) },
      { path: "/profile", ...page(() => import("./pages/Profile")) },
      { path: "/predtest", ...page(() => import("./pages/Pretest")) },
      { path: "/hlavnytest", ...page(() => import("./pages/MainTest")) },
      { path: "/analyza", ...page(() => import("./pages/Stats")) },
      { path: "/feedback", ...page(() => import("./pages/Questionnaire")) },
      { path: "/feedback-form", ...page(() => import("./pages/FeedbackForm")) },
      { path: "/feedback-visualization", ...page(() => import("./pages/FeedbackVisualization")) },
      { path: "/algorithm-comparison", ...page(() => import("./pages/AlgorithmComparison")) },
      { path: "/cvicenia", ...page(() => import("./pages/Exercises")) },
      { path: "/cvicenie", ...page(() => import("./pages/Exercise")) },
      { path: "/ulohy", ...page(() => import("./pages/Tasks")) },
      { path: "/materialy", ...page(() => import("./pages/Materials")) },
      { path: "/admin-users", ...page(() => import("./pages/admin/AdminUsers")) },
      { path: "/admin-feedback", ...page(() => import("./pages/admin/AdminFeedback")) },
      { path: "/admin-exercises", ...page(() => import("./pages/admin/AdminExercises")) },
      { path: "/admin-tests", ...page(() => import("./pages/admin/AdminTests")) },
      { path: "/admin-user-exercises", ...page(() => import("./pages/admin/AdminUserExercises")) },
      { path: "/admin-user-ulohy", ...page(() => import("./pages/admin/AdminUserTasks")) },
      { path: "/admin-user-tests", ...page(() => import("./pages/admin/AdminUserTests")) },
      { path: "/admin-assistant", ...page(() => import("./pages/admin/AdminAssistant")) },
      { path: "/admin-materials", ...page(() => import("./pages/admin/AdminMaterials")) },
      { path: "*", element: <Landing /> },
    ],
  },
]);

setRouter(router);

createRoot(document.getElementById("root")).render(
  <I18nProvider>
    <RouterProvider router={router} />
  </I18nProvider>,
);
