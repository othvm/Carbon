import { useEffect, useState } from "react";
import { GlassButton, Icon, SegmentedControl } from "@carbon/ui";
import { apiClient, type SkillView } from "../api";
import { BrainPanel, McpPanel, ServicesPanel } from "../components/Connections";
import { useApp } from "../store";
import { useI18n } from "../i18n";

type Tab = "skills" | "tools" | "brain" | "mcp" | "apis";

export function Skills() {
  const { t } = useI18n();
  const setToast = useApp((s) => s.setToast);
  const [tab, setTab] = useState<Tab>("skills");
  const [tools, setTools] = useState<Array<{ name: string; description: string; risk: string }>>([]);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [root, setRoot] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);

  const loadSkills = (): void => {
    void apiClient
      .skills()
      .then((result) => {
        setSkills(result.skills);
        setRoot(result.root);
      })
      .catch(() => setSkills([]));
  };

  useEffect(() => {
    if (tab === "skills") {
      loadSkills();
      return;
    }
    void apiClient.tools().then(setTools).catch(() => setTools([]));
  }, [tab]);

  const install = async (): Promise<void> => {
    const value = source.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      const skill = await apiClient.installSkill(value);
      setSource("");
      loadSkills();
      setToast(`${t("skillsInstalled")}: ${skill.name}`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (skill: SkillView): Promise<void> => {
    try {
      await apiClient.removeSkill(skill.name);
      loadSkills();
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="main-inner wide">
      <header className="page-head is-actions-only">
        <SegmentedControl<Tab>
          value={tab}
          onChange={setTab}
          size="sm"
          options={[
            { value: "skills", label: t("skillsTitle") },
            { value: "tools", label: t("navSkills") },
            { value: "brain", label: "Brain" },
            { value: "mcp", label: "MCP" },
            { value: "apis", label: "APIs" },
          ]}
        />
      </header>

      {tab === "skills" ? (
        <>
          <p className="hint">{t("skillsHint")}</p>
          <div className="project-memory-add">
            <input
              className="text-input"
              value={source}
              placeholder={t("skillsInstallPlaceholder")}
              onChange={(event) => setSource(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void install();
                }
              }}
            />
            <GlassButton variant="primary" onClick={() => void install()} disabled={busy || !source.trim()}>
              {t("skillsInstall")}
            </GlassButton>
          </div>
          {root ? <p className="hint" dir="ltr">{root}</p> : null}
          {skills.length === 0 ? <p className="hint">{t("skillsEmpty")}</p> : null}
          <div className="skill-grid">
            {skills.map((skill) => (
              <div className="skill-card" key={skill.name}>
                <span className="skill-glyph">
                  <Icon name="sparkles" size={15} />
                </span>
                <div>
                  <strong>{skill.name}</strong>
                  <p>{skill.description || t("skillsNoDescription")}</p>
                  {skill.tags.map((tag) => (
                    <span className="badge" key={tag}>
                      {tag}
                    </span>
                  ))}
                  {skill.source === "extra" ? (
                    <span className="badge">{t("skillsWatched")}</span>
                  ) : (
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => void remove(skill)}
                      title={t("delete")}
                      aria-label={t("delete")}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {tab === "tools" ? (
        <>
          <div className="skill-grid">
            {tools.map((tool) => (
              <div className="skill-card" key={tool.name}>
                <span className="skill-glyph">
                  <Icon
                    name={tool.risk === "read" ? "book" : tool.risk === "write" ? "files" : "terminal"}
                    size={15}
                  />
                </span>
                <div>
                  <strong>{tool.name}</strong>
                  <p>{tool.description}</p>
                  <span className={`badge skill-risk ${tool.risk !== "read" ? "is-warn" : ""}`}>{tool.risk}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {tab === "brain" ? <BrainPanel /> : null}
      {tab === "mcp" ? <McpPanel /> : null}
      {tab === "apis" ? <ServicesPanel /> : null}
    </div>
  );
}
