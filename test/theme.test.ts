import { describe, expect, it } from "vitest"
import { readFileSync } from "fs"
import { applyAgilityTheme, readTheme, SDK_CAPABILITIES, SDK_VERSION } from "../src/lib/theme"
import { initializeArg } from "../src/useAgilityAppSDK"

const dark = { colours: "2026", primary: "blue", mode: "dark" } as const

/** A minimal <html> stand-in: the attributes and colorScheme applyAgilityTheme sets. */
const fakeRoot = () => {
	const attrs = new Map<string, string>()
	return {
		attrs,
		style: { colorScheme: "" },
		setAttribute: (name: string, value: string) => attrs.set(name, value),
		removeAttribute: (name: string) => attrs.delete(name)
	}
}

describe("readTheme", () => {
	it("reads a theme from the host", () => {
		expect(readTheme(dark)).toEqual(dark)
		expect(readTheme({ colours: "classic", primary: "purple", mode: "light" })).toEqual({
			colours: "classic",
			primary: "purple",
			mode: "light"
		})
	})

	it("is null when an older host sends none, or the theme is malformed", () => {
		expect(readTheme(undefined)).toBeNull()
		expect(readTheme({ colours: "2026", primary: "blue" })).toBeNull()
		expect(readTheme({ ...dark, mode: "dim" })).toBeNull()
		expect(readTheme("dark")).toBeNull()
	})
})

describe("applyAgilityTheme", () => {
	it("sets data-mode, data-primary, data-theme and color-scheme for dark mode", () => {
		const root = fakeRoot()
		applyAgilityTheme(dark, root as unknown as HTMLElement)
		expect(Object.fromEntries(root.attrs)).toEqual({ "data-mode": "dark", "data-primary": "blue", "data-theme": "2026" })
		expect(root.style.colorScheme).toBe("dark")
	})

	it("clears dark mode for light, and everything when there's no theme", () => {
		const root = fakeRoot()
		applyAgilityTheme(dark, root as unknown as HTMLElement)
		applyAgilityTheme({ ...dark, mode: "light" }, root as unknown as HTMLElement)
		expect(root.attrs.has("data-mode")).toBe(false)
		expect(root.style.colorScheme).toBe("")
		applyAgilityTheme(null, root as unknown as HTMLElement)
		expect(root.attrs.size).toBe(0)
	})
})

describe("initialize", () => {
	it("tells the host the SDK version and that it follows the theme", () => {
		expect(initializeArg()).toEqual({ sdkVersion: SDK_VERSION, capabilities: ["theme"] })
		expect(SDK_CAPABILITIES).toContain("theme")
	})

	it("reports the version in package.json", () => {
		expect(SDK_VERSION).toBe(JSON.parse(readFileSync(`${__dirname}/../package.json`, "utf8")).version)
	})
})
