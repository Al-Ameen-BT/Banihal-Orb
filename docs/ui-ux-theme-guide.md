# Banihal UI/UX Theme Guide

How to make another Banihal application look and behave like Banihal Orb. Every value below is taken from the Orb client (`client/`), so copying them gives an exact match.

**Theme name:** Clean Enterprise Light
**Stack it was built on:** Next.js 15, React 18, Tailwind CSS 3.4, framer-motion 12, clsx. The tokens work in any Tailwind project; the component recipes assume React.

---

## 1. Principles

1. **One brand colour.** Blue `#2563EB` is the only accent. Everything else is the slate grey scale, plus red, amber, emerald, cyan and violet, used only to mean something (status, severity, role).
2. **Quiet surfaces, clear hierarchy.** White cards with a 1px slate border and a very soft shadow on an off-white canvas. Depth comes from borders and light shadows, never heavy colour blocks.
3. **Hover changes colour, never size.** Buttons and rows shift colour or shadow on hover. Nothing scales or moves in a way that shifts the layout (a 0.98 press on click is the only exception).
4. **Numbers are mono and tabular.** Counts, IDs and codes use the monospace face with tabular figures so columns line up.
5. **Explain, don't bounce.** When something is blocked or empty, say why and what to do, in place. Error pages always offer a way back.
6. **Accessible by default.** Visible keyboard focus everywhere, labelled icon buttons, Escape closes dialogs, reduced motion respected.

---

## 2. Colour

### 2.1 Core palette

| Token | Hex | Use |
|---|---|---|
| `brand` / `brand-600` | `#2563EB` | Primary buttons, links, active nav, focus rings, toggles "on" |
| `brand-700` | `#1D4ED8` | Primary hover, link hover |
| `brand-800` | `#1E40AF` | Primary active (pressed) |
| `brand-50` → `brand-500` | `#EFF6FF` `#DBEAFE` `#BFDBFE` `#93C5FD` `#60A5FA` `#3B82F6` | Tinted backgrounds, icon tiles, badges |
| `canvas` | `#F8FAFC` | Page background (slate-50) |
| surface | `#FFFFFF` | Cards, sidebar, dialogs, inputs |
| line | `#E2E8F0` | Card and divider borders (slate-200) |
| ink | `#0F172A` | Body text (slate-900) |

### 2.2 Text greys (Tailwind `slate`)

| Class | Use |
|---|---|
| `text-slate-900` | Headings, primary text, values |
| `text-slate-700` | Strong secondary text, labels on forms |
| `text-slate-600` | Secondary UI text, ghost buttons |
| `text-slate-500` | Subtitles, descriptions, table headers |
| `text-slate-400` | Hints, eyebrows, placeholders, inactive icons |

### 2.3 Semantic colours

Always as a **pair**: dark text on a 50-tint background, plus a solid dot. Never use them as large fills.

| Meaning | Badge classes | Dot |
|---|---|---|
| Success / Active / Completed | `text-emerald-700 bg-emerald-50` | `bg-emerald-500` |
| Warning / Pending / High | `text-amber-700 bg-amber-50` | `bg-amber-500` |
| Danger / Critical / Expired | `text-red-700 bg-red-50` | `bg-red-500` |
| In progress / Medium | `text-cyan-700 bg-cyan-50` | `bg-cyan-500` |
| Neutral / To do / Low / Suspended | `text-slate-600 bg-slate-100` | `bg-slate-400` |
| Declined | `text-rose-700 bg-rose-50` | `bg-rose-500` |
| Org admin role | `text-violet-700 bg-violet-50` | `bg-violet-500` |
| Platform administrator role | `text-rose-700 bg-rose-50` | `bg-rose-500` |

Status badges in dense views add a faint ring: `ring-1 ring-<colour>-600/15`.

---

## 3. Typography

| Role | Font | Weights | Loaded as |
|---|---|---|---|
| Everything (UI and body) | **Plus Jakarta Sans** (variable) | 400–800 | `--font-jakarta` |
| Numbers, IDs, codes, keys | **JetBrains Mono** (variable) | 400–600 | `--font-mono` |

Both fonts are **self-hosted** (`client/src/fonts/*.woff2`, OFL licences included) through `next/font/local`, so builds need no network. Copy the four files and load them the same way:

```ts
// app/layout.tsx
import localFont from 'next/font/local';
const jakarta = localFont({ src: '../fonts/PlusJakartaSans-latin-var.woff2', weight: '400 800', variable: '--font-jakarta' });
const mono    = localFont({ src: '../fonts/JetBrainsMono-latin-var.woff2',  weight: '400 600', variable: '--font-mono' });
// <html lang="en" className={`${jakarta.variable} ${mono.variable}`}>
```

Global font settings: `font-feature-settings: 'ss01', 'cv11', 'tnum'`, antialiased, `optimizeLegibility`.

### Type scale

| Element | Classes |
|---|---|
| Page title (h1) | `text-[1.6rem] font-bold tracking-tight text-slate-900 leading-tight` |
| Section heading (h2) | `text-base font-semibold text-slate-900` (usually `mb-4`) |
| Sub-section (h3) | `text-sm font-semibold text-slate-900` |
| Body | `text-sm text-slate-700` / `text-slate-900` |
| Subtitle / description | `text-sm text-slate-500`, max width `max-w-xl` |
| Small hint | `text-xs text-slate-500` or `text-[11px] text-slate-400` |
| Eyebrow (above page titles only) | `.eyebrow` → `text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400` |
| Tile / table header label | `text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500` |
| Big number | `font-mono text-2xl font-bold text-slate-900 tabular-nums leading-none` |

---

## 4. Shape, elevation and spacing

| Token | Value | Use |
|---|---|---|
| Radius — controls | `rounded-lg` (8px) | Buttons, inputs, nav items |
| Radius — cards | `rounded-xl` (12px) | Cards, icon tiles |
| Radius — dialogs | `rounded-2xl` (16px) | Confirm dialogs, modals |
| Radius — pills | `rounded-full` / `rounded-md` | Dots, toggles / badges |
| `shadow-xs` | `0 1px 2px 0 rgba(15,23,42,.04)` | Primary button |
| `shadow-card` | `0 1px 3px 0 rgba(15,23,42,.06), 0 1px 2px -1px rgba(15,23,42,.04)` | Every card |
| `shadow-card-hover` | `0 4px 12px -2px rgba(15,23,42,.10), 0 2px 6px -2px rgba(15,23,42,.06)` | Clickable card on hover |
| `shadow-pop` | `0 10px 30px -5px rgba(15,23,42,.18), 0 4px 10px -4px rgba(15,23,42,.10)` | Popovers, menus |
| `shadow-focus` | `0 0 0 3px rgba(37,99,235,.15)` | Focus halo |

**Spacing rhythm:** page padding `p-6 sm:p-8` (`p-4` on mobile-first pages), sections separated by `space-y-6`, cards padded `p-5` (tiles) or `p-12` (empty states), grids `gap-4`. Page content max width `max-w-[1600px] mx-auto`.

**Z-index scale:** dialogs `z-50`, toasts `z-[60]`, full modals `z-[80]`.

---

## 5. Layout

```
┌────────────┬──────────────────────────────────────────────┐
│ Sidebar    │  PageHeader  (icon tile · eyebrow · title)  [actions]
│ w-60 white │  ─────────────────────────────────────────── │
│ border-r   │  Summary tiles (grid-cols-2 lg:grid-cols-4)  │
│            │  Section h2                                  │
│ nav items  │  .card  (table / list / form)                │
│            │  Section h2                                  │
│ user block │  .card                                       │
└────────────┴──────────────────────────────────────────────┘
       canvas #F8FAFC, content max-w-[1600px], left-aligned
```

- **App shell:** `flex h-screen overflow-hidden bg-canvas` → `<Sidebar />` + `<main className="flex-1 overflow-y-auto">`.
- **Sidebar:** `w-60`, white, `border-r border-slate-200`, hidden below `lg` (a menu button opens it on mobile). Logo block on top, nav in the middle, user/role block and sign-out at the bottom.
- **Nav item:** 20px stroke icon (`text-slate-400`, `group-hover:text-slate-600`); the active item gets a brand icon plus a 4px brand bar on the left edge (`absolute left-0 w-1 h-5 rounded-r-full bg-brand`). Sign-out hovers red (`hover:bg-red-50 hover:text-red-600`).
- **Alignment:** everything is left-aligned. Centre only empty states, error pages and auth screens.

---

## 6. Components

Copy these class strings exactly. Names match the Orb source so developers can look them up.

### 6.1 Global CSS classes (`globals.css`)

```css
@layer components {
  .card  { @apply bg-white border border-slate-200 rounded-xl shadow-card; }
  .input {
    @apply w-full px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400
           bg-white border border-slate-300 rounded-lg
           focus:outline-none focus:border-brand transition-colors duration-150;
  }
  .input:focus { box-shadow: 0 0 0 3px rgba(59,130,246,.2); }
  .shimmer {
    background: linear-gradient(90deg,#F1F5F9 0%,#E2E8F0 50%,#F1F5F9 100%);
    background-size: 800px 100%; @apply animate-shimmer;
  }
  .kbd     { @apply inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 bg-slate-100 border border-slate-200 rounded text-[10px] font-medium text-slate-500; }
  .eyebrow { @apply text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400; }
}
```

`.input` is used for `<input>`, `<select>` and `<textarea>`. For compact selects in toolbars: `input !py-1 !px-2 text-xs w-auto`.

### 6.2 Button (`GlowButton`)

Base: `relative inline-flex items-center justify-center rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed`, press feedback `scale 0.98` for 100ms.

| Variant | Classes | When |
|---|---|---|
| primary | `bg-brand text-white font-semibold shadow-xs hover:bg-brand-700 active:bg-brand-800` | The one main action in a view |
| secondary | `bg-white text-slate-700 font-medium border border-slate-300 hover:bg-slate-50 hover:border-slate-400` | Cancel, alternatives, "Try again" |
| ghost | `bg-transparent text-slate-600 font-medium hover:bg-slate-100 hover:text-slate-900` | Row actions, low emphasis |
| danger | `bg-white text-red-600 font-medium border border-red-200 hover:bg-red-50 hover:border-red-300` | Destructive actions (outlined, never solid red) |

| Size | Classes |
|---|---|
| sm | `px-3 py-1.5 text-xs gap-1.5` |
| md (default) | `px-4 py-2.5 text-sm gap-2` |
| lg | `px-6 py-3 text-base gap-2.5` |

Loading state: a 14px spinner (`border-2 border-current border-r-transparent animate-spin`) before the label, and the button is disabled. Label changes to the progressive form ("Creating…").

### 6.3 Page header (`PageHeader`)

Icon tile (44px, `rounded-xl bg-gradient-to-br from-brand-50 to-brand-100 ring-1 ring-brand-200/70 text-brand`, hidden on mobile) + eyebrow + h1 + optional subtitle; actions sit on the right (`sm:flex-row sm:justify-between`). Fades in from 4px above in 250ms.

### 6.4 Summary tile (`SummaryTile`)

```
.card p-5
  [LABEL (11px uppercase slate-500)]        ● (2px tone dot)
  1,284   (mono 2xl bold tabular)
  hint    (11px slate-400, says WHICH population is counted)
```

Grid: `grid grid-cols-2 lg:grid-cols-4 gap-4` (three tiles: `sm:grid-cols-3`). Tones: brand, emerald, amber, violet, red.

### 6.5 Badge

`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold` + the semantic pair from §2.3 + a `w-1.5 h-1.5 rounded-full bg-current` dot. Ticket number / IDs: mono, `text-[11px] text-slate-500`.

### 6.6 Table (`DataTable`)

- Wrapper: `.card overflow-hidden` → `overflow-x-auto` → `<table className="min-w-full">`.
- Header row: `bg-slate-50 border-b border-slate-200`; cells `px-5 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500`.
- Body: `divide-y divide-slate-100`, cells `px-5 py-3 text-sm`.
- Empty: centred `py-14`, 36px slate-300 icon, `text-sm text-slate-500` message.
- Loading: shimmer rows, not a spinner.

### 6.7 Clickable list row / card

`.card relative overflow-hidden pl-5 pr-5 py-3.5 flex items-center gap-3 cursor-pointer hover:shadow-card-hover hover:border-slate-300 transition-all`, with a 4px status-coloured bar on the left edge. Enters with `opacity 0 → 1, y 4 → 0` in 200ms.

### 6.8 Toggle

Track `h-6 w-11 rounded-full`, `bg-brand` on / `bg-slate-200` off, 16px white knob animated with framer `layout`. Always rendered inside a row with a label (`text-sm font-medium text-slate-900`) and a description (`text-xs text-slate-500`); uses `aria-pressed` and `aria-label`.

### 6.9 Dialogs

| Kind | Recipe |
|---|---|
| Confirm (`useConfirm`) | Backdrop `bg-slate-900/40 backdrop-blur-sm`; panel `max-w-md rounded-2xl bg-white p-6 shadow-xl ring-1 ring-slate-900/5`; icon in a tinted circle; variants `default` (brand) and `danger` (red); optional "Don't ask me again". Promise-based: `if (await confirm({ title, message, confirmText, variant: 'danger' }))`. |
| Modal (forms, detail) | Same backdrop, `z-[80]`, anchored to the bottom edge on mobile and top-aligned on desktop; Escape closes; body scroll locked while open. |
| Feature locked | Small centred card: title "X isn't enabled", one sentence saying who to contact, support phone, single primary "Back to dashboard". |

Never use `window.alert/confirm`.

### 6.10 Toast

Top-right stack (`fixed top-4 right-4 z-[60] w-[min(92vw,360px)]`), white card with a coloured circle icon: success `text-emerald-600`, error `text-red-600`, info `text-brand`. Auto-dismiss after **4.2s**. Message says what happened in past tense, matching the button ("Role updated", not "Success!").

### 6.11 Empty state

`.card p-12 text-center` → 48px slate-100 circle with a slate-400 icon → `text-sm font-semibold text-slate-700` title → `text-xs text-slate-400 max-w-xs` hint → optional primary action. The hint tells the user what to do next.

### 6.12 Loading

Skeletons with `.shimmer` shaped like the content (`ShimmerCard`, `ShimmerRow`). Full-page auth check: a 36px ring spinner (`border-2 border-slate-200` + `border-t-brand animate-spin`) with "Authenticating…" in `text-xs text-slate-400`.

### 6.13 Error pages (403, 404, 500)

Centred white card on the canvas: tinted icon tile (red for 403/500), an `ERROR 403` pill (mono, red tint), a bold title ("Access Denied"), one sentence of cause, one sentence of remedy, then **Back to Dashboard** (primary) + **My Profile** (secondary), and a "Need help?" link. Always give a way out.

---

## 7. Icons

- **Style:** Heroicons outline, 24px viewBox, `fill="none" stroke="currentColor"`, `strokeLinecap/Join="round"`, stroke width **1.6** (2 inside small badges and toasts).
- **Sizes:** `w-4 h-4` inline with text, `w-5 h-5` nav and toolbar, `w-6 h-6` header tiles.
- Decorative icons get `aria-hidden="true"`; icon-only buttons get an `aria-label` and a `title`.
- Orb keeps nav icons as path strings in one map (`Sidebar.tsx → icons`); reuse it rather than adding an icon library.

---

## 8. Motion

| Pattern | Spec |
|---|---|
| Page/section entry | framer `initial={{opacity:0,y:8}} animate={{opacity:1,y:0}}`, 250ms, sections staggered by ~30–50ms (`delay: 0.03, 0.07, 0.1…`) |
| List item entry | `y: 4 → 0`, 180–200ms, with `layout` so reorders animate |
| Button press | `whileTap scale 0.98`, 100ms |
| Colour transitions | `transition-colors duration-150` |
| Skeleton | `shimmer 1.8s linear infinite` |
| Live dot | `pulse-soft 2s ease-in-out infinite` |

Rules: motion only confirms something the user did or shows something new arriving. No looping decoration except loading. `prefers-reduced-motion` collapses all animation and transition durations to 0.01ms globally (copy the media query from `globals.css`).

---

## 9. Accessibility checklist

- Focus ring on every interactive element: `focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2`.
- Text contrast: body slate-700/900 on white; don't put slate-400 on anything that must be read to complete a task.
- Every form control has a visible `<label>` (or `aria-label` in dense tables, e.g. "Raise tickets for Helpdesk").
- Dialogs: `role="dialog" aria-modal="true" aria-labelledby`, Escape closes, focus starts inside.
- Status is never colour-only: badges carry a text label.
- Tables have header cells; grids of checkboxes have a `<caption>` (can be `sr-only`).
- Live feedback uses `role="status"` (e.g. "Send test" result).

---

## 10. Content and voice

- **Sentence case** for buttons, titles and labels ("Create role", "Roles & access").
- **Buttons say exactly what happens:** "Send invite", "Delete role", "Back to dashboard". The success toast reuses the verb ("Invitation sent").
- **Errors explain cause and fix,** in the product's voice, without apologising: "Your role doesn't include this feature. To change your access, please contact Banihal Technologies."
- **Empty states invite the next action:** "No tickets yet. Raise your first IT support ticket and track it here."
- **Name things by what users manage,** not how they're built: "Notifications", not "push subscriptions".
- Destructive confirmations state the consequence: "3 members will move to the default role."

---

## 11. Drop-in setup for a new app

1. `npm i tailwindcss@^3.4 framer-motion clsx` (React apps).
2. Copy into the new project:
   - `client/tailwind.config.ts` → the `theme.extend` block (colours, fonts, shadows, animations, keyframes).
   - `client/src/app/globals.css` → whole file (CSS variables, base styles, component classes, reduced-motion rule).
   - `client/src/fonts/` → both `.woff2` files and both licence files; load them as in §3.
3. Copy the components you need from `client/src/components/ui/`: `GlowButton`, `PageHeader`, `SummaryTile`, `DataTable`, `Toggle`, `Toast` (+ `lib/toast-bus`), `ConfirmDialog`, `Shimmer`, `Sidebar` (as a starting shell), and `EmptyState` / `Modal` from `client/src/app/ticketing/shared.tsx`.
4. Use the badge maps in `client/src/lib/display.ts` and `client/src/app/ticketing/shared.tsx` (`statusCfg`, `priorityConfig`, `serviceStatusConfig`) instead of inventing new colours.
5. Check the new app against §9 and §12 before release.

---

## 12. Review checklist (for PRs in other apps)

- [ ] Only `brand` blue as accent; semantic colours used only for meaning, as text-on-tint pairs.
- [ ] Plus Jakarta Sans for UI, JetBrains Mono for numbers/IDs, both self-hosted.
- [ ] Cards use `.card`; inputs use `.input`; buttons use the four variants only.
- [ ] One primary button per view; destructive actions use `danger` and a confirm dialog.
- [ ] Page starts with `PageHeader`; sections are `h2 text-base font-semibold` + card.
- [ ] Loading = shimmer skeletons; empty = `EmptyState` with a next step; errors = cause + fix.
- [ ] No hover scaling; motion respects reduced-motion.
- [ ] Visible focus, labelled controls, Escape closes dialogs, no colour-only status.
- [ ] Copy is sentence case and the button verb matches the toast.

---

## Known gaps

- `darkMode: 'class'` is enabled in Tailwind but **no dark theme exists**; every surface is light. Don't ship `dark:` classes until a dark palette is designed.
- `.eyebrow` uses uppercase tracking; keep it to the single label above page titles, not on every section.
- The components are not a published package. Other apps copy them; if several apps adopt the theme, extract `components/ui` and the Tailwind preset into a shared package so they stay in sync.
