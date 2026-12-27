import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AccountProvider } from "./account";
import { LanguageProvider } from "./i18n";
import { watchUpdates } from "./Safety";
import "./styles.css";
import "./pages.css";
import "./friends.css";

watchUpdates();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LanguageProvider>
      <AccountProvider>
        <App />
      </AccountProvider>
    </LanguageProvider>
  </StrictMode>,
);
