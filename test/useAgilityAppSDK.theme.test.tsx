// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { createRoot, Root } from "react-dom/client"
import { act } from "react-dom/test-utils"
import { useAgilityAppSDK, IAgilityAppSDKOptions } from "../src/useAgilityAppSDK"

// React 18 warns about act() outside a test environment it recognises
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const APP_ID = "app-1"
const html = document.documentElement

let root: Root
let container: HTMLDivElement
let posted: { operationID: string; operationType: string; arg?: unknown }[]

const Probe = ({ options }: { options?: IAgilityAppSDKOptions }) => {
	useAgilityAppSDK(options)
	return null
}

const mount = async (options?: IAgilityAppSDKOptions) => {
	await act(async () => root.render(<Probe options={options} />))
}

/** The host's message, as the Manager App posts it to the app's window. */
const fromHost = async (data: unknown) => {
	await act(async () => {
		// jsdom has no frames: the test window is its own parent, so the host's origin is the page's own
		window.dispatchEvent(new MessageEvent("message", { data, source: window.parent, origin: window.location.origin }))
	})
}

const replyToInitialize = (theme?: unknown) => {
	const init = posted.find((p) => p.operationType === "initialize")
	if (!init) throw new Error("the hook never sent initialize")
	return fromHost({
		operationID: init.operationID,
		operationType: "initialize",
		arg: { app: {}, instance: {}, locale: "en-us", ...(theme ? { theme } : {}) }
	})
}

const dark = { colours: "2026", primary: "blue", mode: "dark" }

beforeEach(() => {
	window.history.replaceState(null, "", `/?appID=${APP_ID}`)
	posted = []
	vi.spyOn(window.parent, "postMessage").mockImplementation((message: unknown) => {
		posted.push(message as (typeof posted)[number])
	})
	for (const name of ["data-mode", "data-primary", "data-theme"]) html.removeAttribute(name)
	html.style.colorScheme = ""
	container = document.createElement("div")
	document.body.appendChild(container)
	root = createRoot(container)
})

afterEach(async () => {
	await act(async () => root.unmount())
	container.remove()
	vi.restoreAllMocks()
})

describe("useAgilityAppSDK theme", () => {
	it("tells the host it follows the theme", async () => {
		await mount()
		expect(posted.find((p) => p.operationType === "initialize")?.arg).toMatchObject({ capabilities: ["theme"] })
	})

	it("leaves the app's own attributes alone until the host sends a theme", async () => {
		html.setAttribute("data-theme", "cupcake")
		await mount()
		expect(html.getAttribute("data-theme")).toBe("cupcake")
		await replyToInitialize() // an older Manager App: no theme
		expect(html.getAttribute("data-theme")).toBe("cupcake")
	})

	it("applies the theme from initialize, and follows contextUpdated", async () => {
		await mount()
		await replyToInitialize(dark)
		expect(html.getAttribute("data-mode")).toBe("dark")
		expect(html.style.colorScheme).toBe("dark")

		await fromHost({ operationType: "contextUpdated", appID: APP_ID, arg: { theme: { ...dark, mode: "light" } } })
		expect(html.hasAttribute("data-mode")).toBe(false)
		expect(html.style.colorScheme).toBe("")
	})

	it("doesn't touch the page with applyTheme: false", async () => {
		await mount({ applyTheme: false })
		await replyToInitialize(dark)
		expect(html.hasAttribute("data-mode")).toBe(false)
	})
})
