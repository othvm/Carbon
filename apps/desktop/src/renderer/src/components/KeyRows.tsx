import { useState } from "react";
import { GlassButton, Icon } from "@carbon/ui";

/**
 * An ordered list of API keys: position 1 is tried first. Shared by the Brain
 * key pool and the engine's cloud keys so both read the same way.
 */
export function KeyRows({
  items,
  onMove,
  onRemove,
  onAdd,
  placeholder = "sk-…",
}: {
  items: string[];
  onMove: (from: number, to: number) => void;
  onRemove: (index: number) => void;
  onAdd: (key: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState("");
  const value = draft.trim();

  return (
    <>
      <div className="key-list">
        {items.map((label, index) => (
          <div className="key-row" key={`${index}-${label}`}>
            <span className="key-priority">{index + 1}</span>
            <span className="mono key-mask">{label}</span>
            <span className="spacer" />
            <button
              type="button"
              className="icon-button key-move"
              disabled={index === 0}
              onClick={() => onMove(index, index - 1)}
              aria-label={`${label} ↑`}
            >
              ↑
            </button>
            <button
              type="button"
              className="icon-button key-move"
              disabled={index === items.length - 1}
              onClick={() => onMove(index, index + 1)}
              aria-label={`${label} ↓`}
            >
              ↓
            </button>
            <button type="button" className="icon-button" onClick={() => onRemove(index)} aria-label={`${label} ✕`}>
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="row-inline">
        <input
          className="text-input"
          spellCheck={false}
          value={draft}
          placeholder={placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && value) {
              onAdd(value);
              setDraft("");
            }
          }}
        />
        <GlassButton
          onClick={() => {
            if (!value) return;
            onAdd(value);
            setDraft("");
          }}
          disabled={!value}
        >
          <Icon name="plus" size={13} />
        </GlassButton>
      </div>
    </>
  );
}
