import React from "react";
import ReactDOM from "react-dom/client";
import { i18nReady } from "@/i18n";
import App from "./App";
import "./App.css";

void i18nReady.then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});
