import Image from "next/image";
import { useTranslations } from "next-intl";
import { members } from "./members";

function SocialLink({ name, label, href }: { name: string; label: string; href: string }) {
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label + " - " + name}>
      {label}
    </a>
  ) : (
    <button type="button" disabled>{label}</button>
  );
}

export default function TeamPage() {
  const t = useTranslations("site");

  return (
    <main className="lockin-site-page">
      <h1>{t("meetTeam")}</h1>
      <div className="lockin-team-list">
        {members.map((member, index) => {
          const name = member.name || t("member", { number: index + 1 });
          const experiences = member.experiences.length ? member.experiences : [t("experiencePending")];

          return (
            <article className="lockin-team-card" key={index}>
              <div className="lockin-team-photo">
                {member.photo ? (
                  <Image src={member.photo} alt="" width={216} height={216} />
                ) : (
                  <span aria-hidden="true">{name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("")}</span>
                )}
              </div>
              <div>
                <div className="lockin-team-name">
                  <h2>{name}</h2>
                  <p>{member.role || t("rolePending")}</p>
                </div>
                <ul className="lockin-team-experience">
                  {experiences.map((item, position) => <li key={position}>{item}</li>)}
                </ul>
                <div className="lockin-team-social">
                  <SocialLink name={name} label="LinkedIn" href={member.linkedin} />
                  <SocialLink name={name} label="Instagram" href={member.instagram} />
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </main>
  );
}
