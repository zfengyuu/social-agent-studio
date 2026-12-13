import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import i18n from "@/i18n";
import { isUiLocale, writeUiLocale } from "@/i18n/locale";
import { Button } from "@/components/ui/button";

export function LanguageSwitcher() {
  const { t } = useTranslation("common");
  const locale = isUiLocale(i18n.resolvedLanguage) ? i18n.resolvedLanguage : "vi";
  const nextLocale = locale === "vi" ? "en" : "vi";
  const switchLabel = t("switchToLanguage", {
    language: t(nextLocale === "en" ? "english" : "vietnamese"),
  });

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="gap-2 px-2"
      aria-label={switchLabel}
      title={switchLabel}
      onClick={() => {
        void i18n.changeLanguage(nextLocale).then(() => writeUiLocale(nextLocale));
      }}
    >
      <Languages aria-hidden="true" className="size-4" />
      <span aria-hidden="true">{locale.toUpperCase()}</span>
    </Button>
  );
}
