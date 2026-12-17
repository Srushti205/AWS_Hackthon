# UI Design Spec

**Product:** Winter Stocking & Resilience  
**Users:** Government officers  
**Style:** Clean, professional, minimal, data-first. Desktop-first; responsive on tablet/mobile.

## Theme: Himalayan Slate

| Token | Value |
|---|---|
| Background | `#F5F7F8` |
| Surface | `#FFFFFF` |
| Primary | `#233D50` |
| Secondary | `#52778A` |
| Accent | `#A8C3CC` |
| Winter warning | `#C18B52` |
| Text | `#263640` |
| Muted text | `#65747D` |
| Border | `#E1E7EA` |
| Success | `#287A58` |
| Danger | `#B54747` |
| Info | `#426F89` |

Use semantic colors only for status. Keep contrast high.

## Typography

- Headings: **Manrope** (500/600/700).
- Body/UI/data: **Inter** (400/500/600).
- Page title: 28–32px; section: 21–24px; body: 14–16px; table: 13–14px.
- Use tabular numerals for metrics. Sentence case.

## Layout

- Structure: sidebar + top header + main content.
- Page background light; content surfaces white.
- Desktop padding: 24px; card padding: 20–24px; spacing scale: 4/8/12/16/24/32px.
- Card radius: 12px; control radius: 8px; subtle borders; no heavy shadows.
- Responsive: collapse sidebar, stack cards, allow tables to scroll horizontally.

## Components

- **Cards:** white, subtle border, 12px radius, consistent padding.
- **Buttons:** primary navy with white text; secondary white with border. Include hover/focus/disabled states.
- **Tables:** clear headers, horizontal dividers, aligned numbers, visible units, sorting/filtering only when functional.
- **Forms:** labels above fields, clear units, validation and error messages.
- **Charts:** use primary/secondary/accent palette; amber for warnings. Label axes and units.
- **Alerts/badges:** consistent success/warning/danger/info states; never rely on color alone.
- **Navigation:** primary color for active item; muted text for inactive items; consistent line icons.

## Screen Hierarchy

Page title → module/description → KPI summary → filters/actions → tables/charts/maps/alerts.

Use real application data. Mark demo data clearly; never imply mock values are live.

## Agent Rules

1. Read this file before UI work; treat it as the visual source of truth.
2. Reuse existing tokens/components. Do not add fonts, colors or styling systems.
3. Keep all screens consistent, responsive and accessible.
4. Build functional controls only; no fake buttons or interactions.
5. Include loading, empty, error and success states.
6. Avoid gradients, glassmorphism, decorative illustrations, emoji and unnecessary animation.
7. Prioritize readability, clear status and efficient officer workflows.

**Goal:** A trustworthy, restrained government operations interface for Himalayan winter preparedness.
