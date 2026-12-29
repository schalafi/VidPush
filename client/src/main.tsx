import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

const Page = /^\/studio\/?$/.test(location.pathname) ? React.lazy(() => import("./studio/StudioPage")) : App;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense fallback={<p>Loading…</p>}><Page /></React.Suspense>
  </React.StrictMode>
);
