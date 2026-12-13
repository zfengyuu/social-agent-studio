import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { resources } from "@/i18n/resources";
import { isUiLocale, readUiLocale } from "@/i18n/locale";

const i18n = i18next.createInstance();

function syncDocumentLanguage(language: string) {
  if (typeof document === "undefined") return;
  const locale = isUiLocale(language) ? language : "vi";
  document.documentElement.lang = locale;
}

i18n.on("languageChanged", syncDocumentLanguage);

export const i18nReady = i18n.use(initReactI18next).init({
  resources,
  lng: readUiLocale(),
  supportedLngs: ["vi", "en"],
  fallbackLng: "en",
  defaultNS: "common",
  ns: Object.keys(resources.en),
  returnEmptyString: false,
  interpolation: { escapeValue: false },
});

syncDocumentLanguage(i18n.language);

export default i18n;
