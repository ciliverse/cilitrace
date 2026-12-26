import { createContext, useContext, useMemo, useState, useLayoutEffect, type ReactNode } from "react";
import { isDemo } from "./mode";
import { chooseLanguage, locales, strings, type Language, type Strings } from "./i18n";

const storageKey = "cilitrace-language";
const LanguageContext = createContext<{
  lang: Language;
  t: Strings;
  changeLanguage: (next: Language) => void;
} | null>(null);

function initialLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(storageKey);
  } catch {
    // The URL and browser language still work with storage disabled.
  }
  return chooseLanguage(new URLSearchParams(location.search).get("lang"), saved, navigator.language);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState(initialLanguage);
  useLayoutEffect(() => {
    document.documentElement.lang = locales[lang];
    const t = strings[lang];
    document.title = "CiliTrace · " + (isDemo ? t.demo : t.once);
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", isDemo ? t.demoNote : t.description);
  }, [lang]);
  const value = useMemo(
    () => ({
      lang,
      t: strings[lang],
      changeLanguage(next: Language) {
        setLang(next);
        let saved = false;
        try {
          localStorage.setItem(storageKey, next);
          saved = true;
        } catch {
          /* Keep the choice in the URL when storage is unavailable. */
        }
        const url = new URL(location.href);
        if (!saved || url.searchParams.has("lang")) {
          url.searchParams.set("lang", next);
          history.replaceState(history.state, "", url);
        }
      },
    }),
    [lang],
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("Missing LanguageProvider");
  return context;
}
