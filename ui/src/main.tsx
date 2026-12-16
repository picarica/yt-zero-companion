import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import Companion from "./device/Companion";
import { I18nProvider } from "./i18n";
import { applyStoredSurfaceMaterial } from "./surfaceMaterial";
import { applyStoredSurfaceTint } from "./surfaceTint";
import { applyStoredUiFont } from "./uiFonts";
import { applyStoredWatchedStyle } from "./watchedStyle";
import "./styles.css";

applyStoredWatchedStyle();
applyStoredUiFont();
applyStoredSurfaceMaterial();
applyStoredSurfaceTint();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
      <BrowserRouter>
        <Companion />
      </BrowserRouter>
    </I18nProvider>
  </React.StrictMode>
);
