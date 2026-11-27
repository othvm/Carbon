import React from "react";
import { createRoot } from "react-dom/client";
import "@carbon/ui/styles.css";
import "./styles.css";
import App from "./App";
import QuickBar from "./pages/QuickBar";

const container = document.getElementById("root");
if (!container) throw new Error("root not found");

const isBar = window.location.hash.includes("bar");

createRoot(container).render(
  <React.StrictMode>{isBar ? <QuickBar /> : <App />}</React.StrictMode>,
);
