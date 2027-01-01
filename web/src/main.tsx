import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AccountProvider } from "./account";
import { LanguageProvider, loadLang, readLang } from "./i18n";
import { watchUpdates } from "./Safety";
import { watchProblems } from "./track";
import "./styles.css";
import "./pages.css";
import "./friends.css";

watchUpdates();
watchProblems();

function show(): void {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LanguageProvider>
        <AccountProvider>
          <App />
        </AccountProvider>
      </LanguageProvider>
    </StrictMode>,
  );
}

// The visitor's language first, so that the page never shows in English for a blink; but not for ever.
void Promise.race([loadLang(readLang()), new Promise((resolve) => setTimeout(resolve, 3000))]).then(show);
