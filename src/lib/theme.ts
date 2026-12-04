import { IAppTheme } from "../types/IAppTheme"

/** This package's version, sent to the host in `initialize` so it knows what the app can do. */
export const SDK_VERSION = "2.6.0-beta.0"

/** What this version of the SDK can do, sent in `initialize`. `theme`: it applies the host's theme (2.6.0). */
export const SDK_CAPABILITIES = ["theme"] as const

/** The theme the host sent, or null when it sent none (an older Manager App) or something malformed. */
export const readTheme = (value: unknown): IAppTheme | null => {
	if (!value || typeof value !== "object") return null
	const { colours, primary, mode } = value as { colours?: unknown; primary?: unknown; mode?: unknown }
	if (colours !== "2026" && colours !== "classic") return null
	if (primary !== "blue" && primary !== "purple") return null
	if (mode !== "light" && mode !== "dark") return null
	return { colours, primary, mode }
}

/**
 * Applies the host's theme to the app's page, so Plenum 2.8+ (and the app's own `dark:` classes) follow it:
 * `data-mode="dark"` and `color-scheme: dark` in dark mode, `data-primary="blue"` with the blue primary and
 * `data-theme="2026"` with the 2026 colours. `null` (no theme from the host) clears them.
 */
export const applyAgilityTheme = (theme: IAppTheme | null, root?: HTMLElement) => {
	const el = root ?? (typeof document !== "undefined" ? document.documentElement : undefined)
	if (!el) return
	const set = (name: string, value: string | null) => (value ? el.setAttribute(name, value) : el.removeAttribute(name))
	set("data-mode", theme?.mode === "dark" ? "dark" : null)
	set("data-primary", theme?.primary === "blue" ? "blue" : null)
	set("data-theme", theme?.colours === "2026" ? "2026" : null)
	el.style.colorScheme = theme?.mode === "dark" ? "dark" : ""
}
