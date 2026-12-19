import { useId } from "react";
import { useTranslation } from "react-i18next";
import { SUPPORTED_LANGUAGES } from "../i18n";

export function LanguageSwitcher() {
  const { i18n, t } = useTranslation();
  const selectId = useId();
  const current = i18n.language || "en";

  function handleChange(code) {
    i18n.changeLanguage(code);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("sanchay_lang", code);
    }
  }

  return (
    <div className="inline-flex items-center gap-1.5 rounded-[8px] border border-[#DCE5E2] bg-white px-2.5 py-1 text-xs shadow-2xs">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="w-3.5 h-3.5 text-[#1B433B] shrink-0"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
      </svg>
      <label htmlFor={selectId} className="text-[#5B6D68] font-medium">
        {t("lang.label")}:
      </label>
      <select
        id={selectId}
        data-testid="lang-select"
        value={current}
        onChange={(e) => handleChange(e.target.value)}
        aria-label={t("lang.label")}
        className="bg-transparent font-semibold text-[#1B433B] focus:outline-none cursor-pointer pr-1"
      >
        {SUPPORTED_LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {lang.nativeLabel}
          </option>
        ))}
      </select>
    </div>
  );
}
