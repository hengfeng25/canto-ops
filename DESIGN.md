# Canto (`canto-ops`) — Visual Design Constitution (`DESIGN.md`)

> Aesthetic benchmark: **Linear** (crisp dark precision & hairline depth) × **Raycast** (keyboard-first speed & tactile micro-interactions) × **Apple Liquid Glass** (luminous frosted translucency) × **Editorial Gallery** (warm alabaster light mode).

## 1. Anti-AI-Slop Negative Constraints (Hard Rules)

- **No purple-blue SaaS gradients**: Never use `#6366F1` / `#8B5CF6` purple neon washes or rainbow gradient headings.
- **No nested double-box card soup**: Inside a `.glass-card`, lists use whisper-thin hairline dividers (`border-b` / `divide-y` with `var(--border-hairline)`), NOT another rounded bordered card inside every row.
- **No raw native form controls**: Never ship unstyled browser `<input type="checkbox">` or mismatched light `<select>` popups in dark mode. Always use `CantoSwitch`, `CantoSelect`, `CantoSegmented`, and `CantoButton`.
- **No emojis as UI icons**: All chrome icons come strictly from `lucide-react` (`strokeWidth={1.75}`).
- **No sluggish or linear animations**: Every motion uses spring physics or `[0.22, 1, 0.36, 1]` within `160ms–320ms`, respecting `prefers-reduced-motion`.

## 2. Color & Elevation Tokens

| Token | Midnight Ink (`dark`) | Editorial Ivory (`light`) | Role |
| :--- | :--- | :--- | :--- |
| `--bg-deep` | `#060911` | `#F4F0E8` | Deepest canvas layer |
| `--bg-rail` | `rgba(10, 14, 26, 0.84)` | `rgba(248, 245, 238, 0.88)` | Navigation & titlebar glass |
| `--bg-card` | `rgba(15, 21, 37, 0.72)` | `rgba(255, 253, 249, 0.86)` | Primary Bento surfaces |
| `--bg-inset` | `rgba(8, 12, 22, 0.72)` | `rgba(240, 235, 226, 0.82)` | Recessed inputs & code wells |
| `--border-hairline` | `rgba(148, 169, 204, 0.09)` | `rgba(24, 32, 48, 0.07)` | Internal list dividers |
| `--border-subtle` | `rgba(148, 169, 204, 0.16)` | `rgba(24, 32, 48, 0.12)` | Card & control borders |
| `--border-accent` | `rgba(232, 179, 102, 0.48)` | `rgba(194, 124, 50, 0.45)` | Active & focus highlights |
| `--accent-gold` | `#E8B366` | `#B8732A` | Primary brand accent (Canto sphere) |
| `--accent-periwinkle` | `#84A5DB` | `#466392` | Secondary harmonic arc accent |
| `--text-primary` | `#F6F2EA` | `#141822` | Primary copy & headings |
| `--text-secondary` | `#9EACC6` | `#4A556B` | Supporting metadata |
| `--text-muted` | `#647390` | `#7B869B` | Captions & subtle labels |

## 3. Typography & Spacing Scale

- **Brand / Display**: Editorial serif (`Georgia`, `Palatino Linotype`) used sparingly for brand wordmark and wizard headings.
- **UI Sans**: `Segoe UI Variable Text`, `Inter`, `Microsoft YaHei UI` — tight tracking (`-0.015em`) on headings, crisp `400/500/600` weight separation.
- **Telemetry / Code / Ports / IPs**: `JetBrains Mono`, `Cascadia Code`, `Consolas` with mandatory `font-variant-numeric: tabular-nums`.
- **Spacing Grid**: Strict `4px / 8px` rhythm; 4 consistent corner radii (`rounded-2xl` cards, `rounded-xl` buttons/inputs/pills, `rounded-lg` micro-controls, `rounded-full` status pills).

## 4. Signature Motion System

- **Ambient Canvas**: Subtle 2% architectural dot-grid + 3 GPU-composited drifting blurred orbs (`18s–26s`).
- **Navigation Rail**: Shared-element `layoutId` spring active pill (`stiffness: 420, damping: 30, mass: 0.78`) + one-shot surface sheen sweep + independent magnetic hover pill + glowing left accent bar.
- **Route Transitions**: Directional blur-slide-scale (`y: ±20px`, `scale: 0.986`, `blur(6px) → 0`) + sweeping starlight header beam.
- **Card Tactility**: Cursor-tracking aurora spotlight (`--mx / --my`) + optional traveling 1px `BorderBeam` accent on hero panels + spring-rolled `AnimatedNumber` metrics.
- **Command Palette (`Ctrl+K`)**: Raycast-style keyboard launcher for instant navigation, host switching, theme/language toggle, and diagnostics.
