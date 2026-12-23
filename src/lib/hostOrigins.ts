/**
 * The pages this SDK talks to.
 *
 * An app runs in an `<iframe>` inside Agility Content Manager (the Manager App), and the two
 * talk with `postMessage`.  The SDK only sends messages to, and only accepts messages from,
 * the page that frames the app, and only when that page is on one of these origins:
 *
 * - `https://app.agilitycms.com` is Content Manager.
 * - The other three are Agility's own pre-release and development builds of Content Manager
 *   (UAT, QA and a developer's machine).
 * - A page on the app's own origin is also accepted.  It can already script the app, so
 *   nothing is gained by refusing it, and an app's own test page keeps working.
 *
 * Keep this list the same as the one in `@agility/web-studio-sdk`
 * (`src/util/allowedOrigins.ts`).  Both SDKs talk to the same Content Manager.
 *
 * To run an app inside a Content Manager on another origin (a preview build, a local build
 * on a different port), call `setAllowedHostOrigins()` before the app mounts.
 */
const CONTENT_MANAGER_ORIGINS: readonly string[] = [
	"https://app.agilitycms.com",
	"https://app-uat.agilitycms.com",
	"https://app-qa.publishwithagility.com",
	"https://app-local.publishwithagility.com:5680"
]

let extraOrigins: string[] = []

// the host's origin, once a message from it has been accepted
let confirmedHostOrigin: string | null = null

let warnedNoHost = false

// "https://example.com/some/page" and "https://example.com" both give "https://example.com".
// Anything that isn't an http(s) URL gives null.
const toOrigin = (value: unknown): string | null => {
	if (typeof value !== "string") return null
	try {
		const url = new URL(value.trim())
		if (url.protocol !== "https:" && url.protocol !== "http:") return null
		return url.origin
	} catch {
		return null
	}
}

/**
 * Allow Content Manager on more origins than the built-in list, for example a preview build
 * of Content Manager or one running on your machine.  Call it once, in your app's own code,
 * before the app mounts; each call replaces the list from the call before.  The built-in
 * origins are always allowed and can't be removed.
 *
 * Each entry must be a full origin, such as `https://manager-preview.example.com` or
 * `http://localhost:5680`.  Anything else is ignored with a console warning.
 *
 * New in the release after 2.6.0.
 */
export const setAllowedHostOrigins = (origins: string[]): void => {
	const next: string[] = []
	const list = Array.isArray(origins) ? origins : []
	list.forEach((entry) => {
		const origin = toOrigin(entry)
		if (!origin) {
			console.warn(`@agility/app-sdk: ignoring "${String(entry)}" in setAllowedHostOrigins: it must be a full origin such as https://example.com`)
			return
		}
		if (!next.includes(origin)) next.push(origin)
	})
	extraOrigins = next
	// an origin confirmed under the old list may no longer be allowed
	if (confirmedHostOrigin && !isAllowedHostOrigin(confirmedHostOrigin)) confirmedHostOrigin = null
}

/** The app's own origin, or null where it has none (server rendering, a sandboxed frame). */
const getOwnOrigin = (): string | null => {
	if (typeof window === "undefined") return null
	const origin = window.location?.origin
	return typeof origin === "string" && origin !== "" && origin !== "null" ? origin : null
}

/** Content Manager's origins: the built-in list, then any added with `setAllowedHostOrigins`. */
export const getContentManagerOrigins = (): string[] => {
	const origins = [...CONTENT_MANAGER_ORIGINS]
	extraOrigins.forEach((origin) => {
		if (!origins.includes(origin)) origins.push(origin)
	})
	return origins
}

export const isAllowedHostOrigin = (origin: unknown): boolean => {
	if (typeof origin !== "string" || origin === "" || origin === "null") return false
	return origin === getOwnOrigin() || getContentManagerOrigins().includes(origin)
}

/**
 * The origin of the page that frames this one, when it can be known before any message
 * arrives.  `undefined` means it can't be (Firefox, with a parent on another origin).
 */
const getParentOriginIfKnown = (): string | null | undefined => {
	if (typeof window === "undefined") return null

	// not in a frame, or framed by a page on the app's own origin: reading the parent's
	// location works only then, and throws for a parent on another origin
	try {
		if (window.parent === window) return getOwnOrigin()
		const parentOrigin = window.parent.location.origin
		if (typeof parentOrigin === "string" && parentOrigin !== "") return parentOrigin
	} catch {
		// the parent is on another origin
	}

	// Chromium and Safari say who the parent is; Firefox doesn't.  They also answer "null" when
	// they won't name it (the frame has referrerpolicy="no-referrer", or the parent has no
	// origin of its own).  That is "not known", the same as Firefox, and not "another site".
	const ancestors = window.location?.ancestorOrigins
	if (ancestors && ancestors.length > 0) {
		const parentOrigin = ancestors[0]
		if (typeof parentOrigin === "string" && parentOrigin !== "" && parentOrigin !== "null") return parentOrigin
	}

	return undefined
}

/**
 * The origins to use as `targetOrigin` when posting to the parent.  The browser delivers a
 * message only when the parent really is on that origin, so nothing reaches any other page.
 * Empty when the parent is known not to be Content Manager: then nothing is sent.
 */
export const getHostTargetOrigins = (): string[] => {
	if (confirmedHostOrigin && isAllowedHostOrigin(confirmedHostOrigin)) return [confirmedHostOrigin]

	const parentOrigin = getParentOriginIfKnown()
	if (parentOrigin !== undefined) {
		return parentOrigin !== null && isAllowedHostOrigin(parentOrigin) ? [parentOrigin] : []
	}

	// the browser doesn't say who the parent is: offer the message to each Content Manager origin
	return getContentManagerOrigins()
}

/**
 * True when a message came from the page that frames the app and that page is on an allowed
 * origin.  Every `message` listener in the SDK checks this first.
 */
export const isFromHost = (event: MessageEvent): boolean => {
	if (typeof window === "undefined" || !event) return false
	if (event.source !== window.parent) return false
	if (!isAllowedHostOrigin(event.origin)) return false
	// later messages go to this origin only
	confirmedHostOrigin = event.origin
	return true
}

/** Says once, in the console, why nothing is being sent. */
export const warnNoHost = (): void => {
	if (warnedNoHost) return
	warnedNoHost = true
	console.warn(
		"@agility/app-sdk: this page isn't framed by Agility Content Manager, so the SDK is sending nothing. " +
			"If Content Manager is running on another origin, allow it with setAllowedHostOrigins()."
	)
}

/** For tests: forget the confirmed host, the extra origins and the console warning. */
export const resetHostOrigins = (): void => {
	extraOrigins = []
	confirmedHostOrigin = null
	warnedNoHost = false
}
