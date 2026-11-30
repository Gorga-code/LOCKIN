import Link from "next/link";
import { useTranslations } from "next-intl";

export function Footer() {
  const t = useTranslations("site");

  return (
    <footer className="lockin-site-footer">
      <nav aria-label={t("whereTo")}>
        <h2>{t("whereTo")}</h2>
        <ul>
          <li><Link href="/session/new">{t("newSession")}</Link></li>
          <li><Link href="/settings">{t("settings")}</Link></li>
          <li><a href="#lockin-top">{t("home")}</a></li>
          <li><Link href="/login">{t("signIn")}</Link></li>
          <li><Link href="/team">{t("team")}</Link></li>
        </ul>
      </nav>
      <a className="lockin-back-top" href="#lockin-top">{t("backToTop")}</a>
    </footer>
  );
}

export default Footer;
