# Design system

Dark, chunky and arcade-like: a night sky over a card table. The tokens live in `web/src/app.css`; this page says what each is for.

## Colour

| Token | Use |
| --- | --- |
| `--bg` | Page background |
| `--surface`, `--surface-2` | Cards and panels; `-2` for panels set inside or beside another |
| `--line`, `--line-2` | Borders and dividers; `-2` for borders on controls |
| `--text`, `--soft`, `--muted` | Body text, secondary text, labels and captions |
| `--ink` | Text on a bright fill (amber, sky, coral buttons and cards) |
| `--amber` | The primary action, the winner, the current player, "best" highlights |
| `--sky` | Secondary actions, focus rings, information |
| `--coral` | Danger, penalties (doubled scores), high cards |
| `--green` | Good outcomes, low cards |
| `--indigo`, `--violet` | Negative cards; accents |

Each bright colour has a `-d` (darker) partner used only for the 3D button shadow.

**Cards** are coloured by value (`tone()` in `web/src/lib/game/logic.ts`): negative indigo, 0 sky, 1–4 green, 5–8 amber, 9+ coral. Use these for card values only, not for round or game totals, which are normally far higher.

**Players** each get a colour from `AVATAR_COLORS` in the same file, by seat.

Canvas drawing (the share picture in `web/src/lib/game/share.ts`) can't read CSS variables, so it keeps its own copy of the palette: change both together.

## Type

- `--display` (Bricolage Grotesque, 800): headings, buttons, scores and other numbers that matter.
- `--body` (Inter): everything else.
- Copy is sentence case ("Watch replay"); `.btn` makes its own label uppercase.

## Components

- `.btn` plus `.btn-amber` (primary), `.btn-sky`, `.btn-navy` (secondary) or `.btn-coral` (destructive): 52px tall, raised by a 5px shadow that sinks on press.
- `.btn-ghost`: 44px outlined button for quieter actions.
- `.icon-btn`: 44px square icon button; `aria-pressed="true"` gives it a sky border.
- `.mark`: the logo tile. Card backs use the same starry `--stratosphere` background.
- Touch targets are at least 44px.

## Layout and motion

- Everything fits the viewport without scrolling, from 360×640 phones to desktop; 700px wide is the switch to the wider layout.
- Focus shows as a 3px sky outline (`:focus-visible`); don't remove it.
- Motion is short and springy. `prefers-reduced-motion` cuts animations to a frame; mark purely decorative ones `data-motion="still"` to drop them entirely.
