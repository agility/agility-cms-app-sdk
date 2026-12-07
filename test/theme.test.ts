import { describe, expect, it } from "vitest"
import { readFileSync } from "fs"
import { applyAgilityTheme, initializeArg, readTheme, SDK_CAPABILITIES, SDK_VERSION } from "../src/lib/theme"
import * as publicApi from "../src/index"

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

	it("is null when an older host sends none, or it isn't a theme", () => {
		expect(readTheme(undefined)).toBeNull()
		expect(readTheme("dark")).toBeNull()
		expect(readTheme({ something: "else" })).toBeNull()
	})

	it("keeps the known fields when a later host sends a value it doesn't know", () => {
		expect(readTheme({ ...dark, colours: "2027" })).toEqual({ colours: "classic", primary: "blue", mode: "dark" })
		expect(readTheme({ ...dark, mode: "system" })).toEqual({ colours: "2026", primary: "blue", mode: "light" })
		expect(readTheme({ colours: "2026", primary: "blue" })).toEqual({ colours: "2026", primary: "blue", mode: "light" })
	})
})

describe("applyAgilityTheme", () => {
	it("sets data-mode, data-primary, data-theme and color-scheme for dark mode", () => {
		const root = fakeRoot()
		applyAgilityTheme(dark, root as unknown as HTMLElement)
		expect(Object.fromEntries(root.attrs)).toEqual({ "data-mode": "dark", "data-primary": "blue", "data-theme": "2026" })
		expect(root.style.colorScheme).toBe("dark")
	})

	it("clears dark mode for light", () => {
		const root = fakeRoot()
		applyAgilityTheme(dark, root as unknown as HTMLElement)
		applyAgilityTheme({ ...dark, mode: "light" }, root as unknown as HTMLElement)
		expect(root.attrs.has("data-mode")).toBe(false)
		expect(root.style.colorScheme).toBe("")
	})

	it("changes nothing when the host sent no theme, so the app's own data-theme survives", () => {
		const root = fakeRoot()
		root.setAttribute("data-theme", "cupcake")
		root.style.colorScheme = "dark"
		applyAgilityTheme(null, root as unknown as HTMLElement)
		expect(Object.fromEntries(root.attrs)).toEqual({ "data-theme": "cupcake" })
		expect(root.style.colorScheme).toBe("dark")
	})
})

describe("initialize", () => {
	it("tells the host the SDK version and that it follows the theme", () => {
		expect(initializeArg()).toEqual({ sdkVersion: SDK_VERSION, capabilities: ["theme"] })
		expect(SDK_CAPABILITIES).toContain("theme")
	})

	it("isn't part of the public API", () => {
		expect("initializeArg" in publicApi).toBe(false)
	})

	it("reports the version in package.json", () => {
		expect(SDK_VERSION).toBe(JSON.parse(readFileSync(`${__dirname}/../package.json`, "utf8")).version)
	})
})
