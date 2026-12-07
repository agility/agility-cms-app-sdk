/**
 * The Manager App's look, sent to every app so it can match it.  New in 2.6.0.
 *
 * Plenum 2.8+ switches its colours from these: `mode: "dark"` sets `data-mode="dark"` on the app's `<html>`.
 * `useAgilityAppSDK()` applies it for you unless you opt out (see `IAgilityAppSDKOptions.applyTheme`).
 */
export interface IAppTheme {
	/** `"2026"` while the Manager App shows its 2026 colours, otherwise `"classic"`. */
	colours: "2026" | "classic"
	/** The primary colour: `"blue"` with the 2026 colours, otherwise `"purple"`. */
	primary: "blue" | "purple"
	/** `"dark"` while the user's appearance is dark (the 2026 colours only), otherwise `"light"`. */
	mode: "light" | "dark"
}
