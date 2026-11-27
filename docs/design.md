# Carbon — visual identity ("Monolith")

The interface identity extracted from the reference set: a monochrome studio
surface, not a decorated app. Colour is removed on purpose; hierarchy comes from
value, weight, spacing and one crisp white accent. Arabic RTL uses the same grid.

---

## 1. Principles

1. **One material.** Flat near-black surfaces separated by hairlines, not by
   gradients or glows. A single soft top light is the only atmosphere.
2. **White is the accent.** Primary actions are solid white pills with black
   text. Everything else is a hairline outline or a muted ghost.
3. **Type carries the brand.** Tight, heavy display headings; small, quiet
   labels. Numbers are the loudest element on any data row.
4. **Quiet motion.** 160–220 ms value/position changes. No bounce, no shimmer.
5. **Grayscale data.** Charts and meters are white on black with fades. Colour
   is reserved for two meanings only: positive and negative deltas.

---

## 2. Palette — dark

| Token | Value | Use |
|---|---|---|
| `--bg-void` | `#08080a` | window canvas |
| `--bg-atmosphere` | `#141416` | raised shell band behind panels |
| `--surface` | `#0d0d0f` | cards, rows, sheets |
| `--surface-raised` | `#17171a` | menus, popovers, hovered rows |
| `--ink` | `255 255 255` | alpha base for every hairline and tint |
| `--accent` | `#f7f7f8` | primary button fill |
| `--accent-ink` | `#08080a` | text on the accent |
| `--line` | `rgb(255 255 255 / .07)` | default 1px separation |
| `--line-strong` | `rgb(255 255 255 / .14)` | hover, focus, active |
| `--crystal-bright` | `#fafafa` | primary text |
| `--crystal-mid` | `#c7c7cc` | secondary text |
| `--crystal-muted` | `#8b8b93` | labels, metadata |
| `--crystal-dim` | `#5c5c63` | disabled, captions |
| positive | `#3ddc97` | up delta dot only |
| negative | `#ff5c5c` | down delta dot only |

## 3. Palette — light (the exact inverse)

| Token | Value |
|---|---|
| `--bg-void` | `#f2f2f4` |
| `--bg-atmosphere` | `#ffffff` |
| `--surface` | `#ffffff` |
| `--surface-raised` | `#fafafa` |
| `--ink` | `10 10 12` |
| `--accent` | `#0b0b0d` |
| `--accent-ink` | `#fafafa` |
| `--line` | `rgb(10 10 12 / .08)` |
| `--line-strong` | `rgb(10 10 12 / .16)` |
| `--crystal-bright` | `#0a0a0c` |
| `--crystal-mid` | `#3c3c42` |
| `--crystal-muted` | `#6a6a72` |
| `--crystal-dim` | `#97979e` |

Rules that make the inverse correct rather than approximate:

- Nothing may hardcode `#fff`, `#000` or a dark hex outside the token block.
  Accent surfaces use `--accent` / `--accent-ink`, separators use `--line`.
- Shadows invert: dark theme uses black elevation, light theme uses a 6–10%
  ink shadow, never a coloured one.
- The glass slider keeps one base per theme (`18 18 20` dark, `255 255 255`
  light) and only alpha changes.

## 4. Typography

| Role | Size | Weight | Tracking |
|---|---|---|---|
| Hero / welcome | 34px | 600 | −0.035em |
| Page title | 15px | 600 | −0.02em |
| Card title | 14px | 600 | −0.01em |
| Body | 14.5px | 400 | −0.005em |
| Row label | 12.6px | 500 | 0 |
| Group label | 10.5px | 500 | +0.12em, uppercase |
| Caption / meta | 10.5–11px | 400 | +0.02em |
| Numeric | tabular figures | 500–600 | −0.01em |

Font stacks stay system-first (`Segoe UI Variable Display` → `Inter` →
`system-ui`), with `Noto Sans Arabic` / `IBM Plex Sans Arabic` in the UI stack so
Arabic keeps the same rhythm.

## 5. Shape and spacing

- Radii: cards and sheets `20px`, panels and inputs `14px`, chips `12px`,
  buttons and segmented controls fully rounded `999px`.
- Hairlines are always `1px` and never more than `--line-strong` at rest.
- Grid: 4px base; component padding 12–16px; section gap 22–34px; page gutter
  24px; content measure 900px (1180px for lists).
- Elevation is `0 1px 0` inner highlight plus a wide low-opacity shadow, only on
  floating layers (sheet, menu, popover). Cards rest flat.

## 6. Component rules

- **Rail**: 44px icons, active item is a filled 12px-radius tile at
  `rgb(var(--ink) / .08)`; no coloured indicator bar.
- **Sidebar rows**: transparent until hover, then `surface-raised`; the active
  row keeps a hairline and a 2px white edge mark.
- **Buttons**: default is outline (`--line`); primary is accent fill; danger is
  text-only. Height 34px, 13px horizontal padding, 12px label.
- **Segmented control**: outline pill container; the selected pill is a solid
  value step (`rgb(var(--ink) / .12)` dark, `#fff` light) with bright text.
- **Inputs**: transparent fill, hairline border, accent border on focus, no glow.
- **Cards**: flat `--surface`, hairline, 20px radius; hover raises the border
  only. One elevated card per view is allowed to carry the accent.
- **Data**: big numbers first, label above in muted caps, delta as a dot plus
  percentage. Charts: white 1.5px line with a 0→18% vertical fade, no gridlines
  except faint horizontal rules at 3% ink.

## 7. Motion

`--ease: cubic-bezier(.2, .8, .2, 1)`. Hover changes value only. Entrance is a
5–7px rise with fade. Reduced motion multiplies every duration by
`--motion-scale` (0.001), so nothing moves.

## 8. Implementation map

| Layer | File |
|---|---|
| Tokens, components, themes | `packages/ui/src/prism.css` |
| Page-level layout details | `apps/desktop/src/renderer/src/styles.css` |
| Theme resolution and glass alpha | `apps/desktop/src/renderer/src/appearance.ts` |
| Icons (1.5px stroke, rounded) | `packages/ui/src/icons.tsx` |

A new component is only accepted when it uses the tokens above and reads
correctly in both themes and both directions.
