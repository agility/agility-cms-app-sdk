import { IAppTheme } from "../types/IAppTheme"

/** This package's version, sent to the host in `initialize` so it knows what the app can do. */
export const SDK_VERSION = "2.6.0-beta.1"

/** What this version of the SDK can do, sent in `initialize`. `theme`: it applies the host's theme (2.6.0). */
export const SDK_CAPABILITIES = ["theme"] as const

/** What `initialize` tells the host about this SDK (2.6.0; older SDKs send no `arg`). */
export const initializeArg = () => ({ sdkVersion: SDK_VERSION, capabilities: [...SDK_CAPABILITIES] })

/**
 * The theme the host sent, or null when it sent none (an older Manager App).  Each field is read on its own, so a
 * value a later Manager App adds (say `mode: "system"`) falls back to that field's default (`light`, `purple`,
 * `classic`) instead of throwing away the rest: a dark-mode user stays dark when only the colours are new.
 */
export const readTheme = (value: unknown): IAppTheme | null => {
	if (!value || typeof value !== "object") return null
	const { colours, primary, mode } = value as { colours?: unknown; primary?: unknown; mode?: unknown }
	const known = {
		colours: colours === "2026" || colours === "classic" ? colours : undefined,
		primary: primary === "blue" || primary === "purple" ? primary : undefined,
		mode: mode === "light" || mode === "dark" ? mode : undefined
	}
	if (!known.colours && !known.primary && !known.mode) return null
	return { colours: known.colours ?? "classic", primary: known.primary ?? "purple", mode: known.mode ?? "light" }
}

/**
 * Applies the host's theme to the app's page, so Plenum 2.8+ (and the app's own `dark:` classes) follow it:
 * `data-mode="dark"` and `color-scheme: dark` in dark mode, `data-primary="blue"` with the blue primary and
 * `data-theme="2026"` with the 2026 colours.  `null` (the host sent no theme) changes nothing, so an app's own
 * `data-theme` or dark mode is left alone on an older Manager App or outside Agility.
 */
export const applyAgilityTheme = (theme: IAppTheme | null, root?: HTMLElement) => {
	const el = root ?? (typeof document !== "undefined" ? document.documentElement : undefined)
	if (!el || !theme) return
	const set = (name: string, value: string | null) => (value ? el.setAttribute(name, value) : el.removeAttribute(name))
	set("data-mode", theme.mode === "dark" ? "dark" : null)
	set("data-primary", theme.primary === "blue" ? "blue" : null)
	set("data-theme", theme.colours === "2026" ? "2026" : null)
	el.style.colorScheme = theme.mode === "dark" ? "dark" : ""
}
