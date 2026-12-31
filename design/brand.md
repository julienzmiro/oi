# Oi computer brand brief (draft)

This is the written version of the brand system, for anyone (person or agent) designing the landing page or the in-app interface. It is a draft. The extension is built from it: the build copies [tokens.css](tokens.css), [components.css](components.css) and [elements.js](elements.js) into the extension, so a change to them changes the product.

The brand sheet is [branding.html](branding.html): open it in a browser. It shows the logo, colours, type, tone of voice, sample pieces and patterns, reads its values from [tokens.css](tokens.css), and is the working copy to iterate on.

The same system was first drawn in the Figma file "Quick Drafts", page "oi". If the two differ, this folder wins:

- `oi · brand system` (node `756:1430`): eight sections, from logo to foundations.
- `oi · logo files` (node `766:1430`): the logo as components.
- Variables: collections `oi / colour`, `oi / roles`, `oi / size`. Text styles: `oi/…`.

Files in this folder:

- [tokens.css](tokens.css) and [tokens.json](tokens.json): colours, roles, spacing, radii and type.
- [logo/](logo/): the logo as SVG.
- [branding.html](branding.html): the brand sheet.
- [design-system.html](design-system.html): the in-app components, drawn from the brand. Their styles are in [components.css](components.css).
- [elements.js](elements.js): `<oi-logo>` (flat, recording, depth and pattern versions), `<oi-spinner>` and `<oi-icon>`, shared by both pages.

## The product in one line

Oi computer is a Chrome extension for giving feedback to a coding agent: you open a page, record yourself saying what is wrong while you point at it, and Oi sends the agent the page, the element and your words.

## Name

- Full name: **Oi computer**. Short name: **Oi**. Command: `oi`. Domain: oi.computer.
- Capital O, lower-case i and c. All caps appear only inside the drawn logo.
- "Oi" can be used as a verb in playful copy ("Type less, Oi more."), never in instructions.

## Logo

A fat O and a small i, drawn by hand. The O is also the record button: while Oi is recording, the hole in the O closes and it turns red.

| File | Use |
|---|---|
| [logo/oi-mark.svg](logo/oi-mark.svg) | The mark. One drawing at every size, down to 16 px. |
| [logo/oi-lockup.svg](logo/oi-lockup.svg) | Mark with the word "computer". Only when the mark is 64 px high or more. |
| [logo/oi-recording.svg](logo/oi-recording.svg) | Recording state. |
| [logo/oi-depth.svg](logo/oi-depth.svg) | Depth version, green. Marketing, and the header of the extension's tabs. 64 px high or more. |
| [logo/oi-icon-tile.svg](logo/oi-icon-tile.svg) | Proposed app icon: ink mark on a green tile, so it shows on light and dark toolbars. |
| [logo/oi-icon-tile-recording.svg](logo/oi-icon-tile-recording.svg) | Proposed app icon while recording. |

Rules:

- Flat is the master and is what the product uses. Depth is for brand moments: the landing page hero, launches, stickers.
- The mark is one flat colour: ink on a colour, or a colour on ink. The exceptions are the red O while recording and the depth version.
- To recolour, change the fill; the hole is a real cut-out.
- Never stretch, tilt or redraw it.
- With depth, 64 px high or more. Flat works down to 16 px.
- Patterns may fill the letters but never change the outline. They are first drafts (section 07 of the brand sheet). The product is trying them in one place: the depth mark that heads the reviews page takes a random colour each time it loads and, in ink on the O, either no pattern or one of stripes, dots, lines, waves, zigzag and beans.

Still open: the icon tiles are proposals and have not been tested as real 16, 32, 48 and 128 px icon files. At 16 px the gap between the dot and the stem of the i is under a pixel, so check it there first.

## Colour

Three loud colours, each with a tint and a deep step, on a base of ink and paper.

| Family | Tint | Core | Deep | Role |
|---|---|---|---|---|
| Green | Mint `#D5FBE1` | Green `#1BEA5B` | Deep green `#0A7A33` | Go. The main brand colour: primary buttons, the app icon, success. |
| Pink | Blush `#FBE3EF` | Pink `#FF2E93` | Deep pink `#C2166B` | Shout. Launches, marketing, the one thing that must be seen first. |
| Yellow | Butter `#FFF4A8` | Yellow `#FFE100` | Ochre `#7A6400` | Note. Highlights, tips, annotations, whatever is being pointed at. |
| Red | Red tint `#FDE4E2` | Red `#E5261F` | Deep red `#B81A14` | Recording and errors. Never decoration. |
| Neutral | White `#FFFFFF`, Paper `#F2F2F5` | Ink `#1C1C1F` | | Reading. Most of every screen. |

Greys: `#E3E3E8` (dividers, disabled fills), `#C8C8D0` (borders), `#8E8E98` (icons and placeholders, not text), `#5F5F68` (secondary text), `#3A3A40`.

Rules:

- Start with green. Use one loud colour per surface, paired with its tint and ink. Mixing two loud colours is for stickers and launches.
- Loud colours are fills, not text. Green and yellow are unreadable as text on white (contrast 1.5 and 1.2). For coloured text or thin lines use the deep step (all 5.5 or better on white).
- Ink text goes on every loud colour and tint (4.9 on pink, 10 or more on the rest). White text goes only on ink, the deep steps and red.
- White on red is 4.5: fine for a bold label, too weak for small text. Use deep red for error text on a light background.
- Red means recording or an error. The two are told apart by shape and words: recording is the closed O or a pill with a dot and a timer; an error is a message.
- There is no separate dark theme. Ink surfaces are used here and there (reversed logo, posters, footers).

Build with the role tokens in [tokens.css](tokens.css) (`--oi-action-primary`, `--oi-text-muted`, `--oi-status-danger-text` and so on), not the raw palette.

## Typography

- **Rubik** for everything; **JetBrains Mono** for code only. Both are open-licence fonts as far as we know; confirm the licences before shipping the font files.
- Weights in use: Regular 400, Medium 500, Bold 700, Black 900.

| Style | Font | Size / line height | Use |
|---|---|---|---|
| Display | Rubik Black | 160 / 160 | Landing hero on desktop only |
| Heading 1 | Rubik Black | 72 / 80 | Page and poster headlines |
| Heading 2 | Rubik Bold | 40 / 48 | Section headings |
| Heading 3 | Rubik Bold | 28 / 36 | Card headings |
| Heading 4 | Rubik Bold | 20 / 28 | Headings inside the interface: dialogs, panels |
| Body large | Rubik Regular | 22 / 34 | Marketing paragraphs |
| Body | Rubik Regular | 16 / 24 | Interface text |
| Body strong | Rubik Medium | 16 / 24 | Buttons, emphasis |
| Label | Rubik Medium | 14 / 20 | Form labels, small buttons |
| Caption | Rubik Medium | 12 / 16 | Timestamps, hints |
| Code | JetBrains Mono Regular | 14 / 22 | Code and commands |

Rules: Black is for a few words, never a paragraph. Sentence case, no all caps. Left-aligned; centre only short headlines. Mobile sizes for Display and Heading 1 are not defined yet.

## Layout

- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 64, 96.
- Corner radius: 8 inputs, 12 buttons, 16 cards, 24 tiles, 40 large sections, pill for tags and the recording pill.
- Borders: 1 px for dividers, 2 px ink for outlined buttons and focus rings.
- No soft shadows. The hard offset "depth" from the logo is used in three places: the logo itself, the primary button on hover, and under white panels that float above the page (menus, dialogs).
- Control heights: 32, 40 and 48.

## Tone of voice

Oi sounds like a sharp colleague leaning over your shoulder: quick, direct and a bit cheeky, and completely straight about what is being recorded.

- **Cheeky, not rude.** The joke is on the bug, never on the person. One wink per screen.
- **Short and plain.** Say it the way you would say it out loud. No jargon, no hype, no exclamation marks.
- **Straight about recording.** Always say what is recorded, where it goes and how to stop. Never joke about listening.
- **You and your agent.** Oi is the go-between. Talk to the person; give the agent the credit for the fix.

| Where | Say this | Not this |
|---|---|---|
| Headline | Oi, that button's off. | Leverage AI-powered feedback workflows. |
| Start button | Start review | Unleash the magic |
| While recording | Recording this tab and your microphone. Stop any time. | We're all ears! |
| After sending | Sent to your agent. | Woohoo! Your feedback is on its way! |
| Error | Couldn't reach your agent. Check it's running, then try again. | Oops! Something went wrong. |
| Empty state | Nothing to review yet. Open a page and say what's wrong. | No data available. |

Lines in use:

- Catch phrase: **Type less, Oi more.** A sign-off for stickers, footers and the end of a video. It does not explain the product, so pair it with a plain description wherever someone meets Oi for the first time.
- Headlines: "Oi, that button's off." and "Oi, this should be bigger."
- Plain description: "Say it. Your agent gets it."

Avoid the usual AI look and language: no sparkles, purple gradients, glowing orbs or "magic". Avoid the Oi! punk reference.

## For the landing page

Decided: green leads; the depth logo is the hero; one loud colour per section; Rubik Black headlines; the tone above.

Not decided yet, and needed:

- The message order: the one-line description, the three or four points under it, and the main action (presumably "Add to Chrome").
- A trust section saying what is recorded, where it goes and who can read it. Take the facts from the README and the connector guide; do not invent them.
- How product screenshots are framed, and whether there are illustrations.
- Mobile type sizes, favicon and social share image.
- Where patterns may appear.

## For the in-app design system

A first draft is in [design-system.html](design-system.html), with every style in [components.css](components.css). It was designed from the brand, not from the earlier look of the extension, and the popup and the review page now use it. The rules it follows:

- One green button per view. Chosen things (a ticked box, a selected row) are green too, and so is the mint banner that says a review is being processed.
- Red is recording or an error, including delete buttons. Yellow marks what the reviewer pointed at. Pink is only for "new". The exception is the depth mark that heads the tabs, which is green, pink or yellow at random on a paper page.
- Keyboard focus on a button or a link is its hover look, with no ring: a link gets the yellow fill. On a field or a box it is a second ink line 2 px outside the control; green on ink surfaces.
- Every button that sends or shares names its destination. Recording, processing and sending stay separate actions.

Not decided yet, and needed:

- A map from the current popup and review pages to these components, and the layout of each page.
- The components at real popup width, and checked with a keyboard and a screen reader.
- Whether the toolbar popup keeps following the system light and dark setting. There is no dark theme here.
- The toolbar icon cannot animate; it can only swap still images.
