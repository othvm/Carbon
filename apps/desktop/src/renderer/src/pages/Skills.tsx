import { useEffect, useState } from "react";
import { Icon, SegmentedControl } from "@carbon/ui";
import { apiClient } from "../api";
import { BrainPanel, McpPanel, ServicesPanel } from "../components/Connections";
import { useI18n } from "../i18n";

type Tab = "tools" | "brain" | "mcp" | "apis";

export function Skills() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("tools");
  const [tools, setTools] = useState<Array<{ name: string; description: string; risk: string }>>([]);

  useEffect(() => {
    void apiClient.tools().then(setTools).catch(() => setTools([]));
  }, [tab]);

  return (
    <div className="main-inner wide">
      <header className="page-head is-actions-only">
        <SegmentedControl<Tab>
          value={tab}
          onChange={setTab}
          size="sm"
          options={[
            { value: "tools", label: t("navSkills") },
            { value: "brain", label: "Brain" },
            { value: "mcp", label: "MCP" },
            { value: "apis", label: "APIs" },
          ]}
        />
      </header>

      {tab === "tools" ? (
        <>
          <div className="section-title">
            <h3>
              {t("navSkills")} ({tools.length})
            </h3>
          </div>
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
          <p className="group-footer">{t("toolsFooter")}</p>
        </>
      ) : null}

      {tab === "brain" ? <BrainPanel /> : null}
      {tab === "mcp" ? <McpPanel /> : null}
      {tab === "apis" ? <ServicesPanel /> : null}
    </div>
  );
}
