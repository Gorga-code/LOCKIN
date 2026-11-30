import { useTranslations } from "next-intl";
import { LocaleSwitcher } from "@/components/LocaleSwitcher";

export default function SettingsPage() {
  const t = useTranslations("site");

  return (
    <main className="lockin-site-page">
      <h1>{t("settings")}</h1>
      <section className="lockin-settings-panel">
        <h2>{t("language")}</h2>
        <LocaleSwitcher />
      </section>
    </main>
  );
}
