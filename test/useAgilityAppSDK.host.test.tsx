// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import React from "react"
import { createRoot, Root } from "react-dom/client"
import { act } from "react-dom/test-utils"
import { useAgilityAppSDK, AgilityAddSKReturn } from "../src/useAgilityAppSDK"
import { useAgilityPreInstall } from "../src/useAgilityPreInstall"
import { resetHostOrigins } from "../src/lib/hostOrigins"

// The hooks only listen to the Manager App: the page that frames the app, on an allowed origin.
// Here the app is framed by the Manager App on another origin, as it is in production.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const APP_ID = "app-1"
const MANAGER_APP = "https://app.agilitycms.com"
const OTHER_SITE = "https://other-site.example"

type Posted = { message: { operationID: string; operationType: string }; targetOrigin: string }

let root: Root
let container: HTMLDivElement
let posted: Posted[]
let state: AgilityAddSKReturn | null
let preInstall: ReturnType<typeof useAgilityPreInstall> | null
let managerApp: { postMessage: (message: unknown, targetOrigin: string) => void; location: unknown }
let realParent: PropertyDescriptor | undefined

const Probe = () => {
	state = useAgilityAppSDK({ applyTheme: false })
	return null
}

const PreInstallProbe = () => {
	preInstall = useAgilityPreInstall()
	return null
}

const send = async (data: unknown, origin: string, source: unknown = managerApp) => {
	await act(async () => {
		// a plain Event carries any source; jsdom's MessageEvent only takes a real window
		const event = new Event("message") as Event & { data: unknown; origin: string; source: unknown }
		Object.assign(event, { data, origin, source })
		window.dispatchEvent(event)
	})
}

const sent = (operationType: string) => {
	const found = posted.find((p) => p.message.operationType === operationType)
	if (!found) throw new Error(`the hook never sent ${operationType}`)
	return found
}

const context = { app: { configuration: {} }, instance: { guid: "abc-u" }, locale: "en-us" }

beforeEach(() => {
	window.history.replaceState(null, "", `/?appID=${APP_ID}`)
	resetHostOrigins()
	posted = []
	state = null
	preInstall = null
	managerApp = {
		postMessage: (message, targetOrigin) => posted.push({ message: message as Posted["message"], targetOrigin }),
		// reading a parent on another origin throws, as it does in a browser
		get location(): never {
			throw new Error("Blocked a frame from accessing a cross-origin frame.")
		}
	}
	realParent = Object.getOwnPropertyDescriptor(window, "parent")
	Object.defineProperty(window, "parent", { configurable: true, get: () => managerApp })
	container = document.createElement("div")
	document.body.appendChild(container)
	root = createRoot(container)
})

afterEach(async () => {
	await act(async () => root.unmount())
	container.remove()
	if (realParent) Object.defineProperty(window, "parent", realParent)
	vi.restoreAllMocks()
})

describe("useAgilityAppSDK and its host", () => {
	it("sends initialize to Manager App origins only", async () => {
		await act(async () => root.render(<Probe />))
		const targets = posted.filter((p) => p.message.operationType === "initialize").map((p) => p.targetOrigin)
		expect(targets.length).toBeGreaterThan(0)
		expect(targets).not.toContain("*")
		for (const target of targets) expect(target).toMatch(/^https:\/\/app(-uat|-qa|-local)?\.(agilitycms|publishwithagility)\.com(:5680)?$/)
	})

	it("stays initializing when anything but the Manager App answers", async () => {
		await act(async () => root.render(<Probe />))
		const { operationID } = sent("initialize").message

		// the parent window, on a site that isn't the Manager App
		await send({ operationID, arg: { ...context, locale: "forged" } }, OTHER_SITE)
		// another window that claims the Manager App's origin
		await send({ operationID, arg: { ...context, locale: "forged" } }, MANAGER_APP, {})
		expect(state?.initializing).toBe(true)
		expect(state?.locale).toBeNull()

		await send({ operationID, arg: context }, MANAGER_APP)
		expect(state?.initializing).toBe(false)
		expect(state?.locale).toBe("en-us")
	})

	it("takes a context update from the Manager App only", async () => {
		await act(async () => root.render(<Probe />))
		await send({ operationID: sent("initialize").message.operationID, arg: context }, MANAGER_APP)

		const update = (name: string) => ({ appID: APP_ID, operationType: "contextUpdated", arg: { item: { name, id: "1" } } })
		await send(update("forged"), OTHER_SITE)
		await send(update("forged"), MANAGER_APP, {})
		expect(state?.item).toBeNull()

		await send(update("libraryfile"), MANAGER_APP)
		expect(state?.item).toEqual({ name: "libraryfile", id: "1" })
	})

	it("after the Manager App answers, sends later messages to that origin alone", async () => {
		await act(async () => root.render(<Probe />))
		await send({ operationID: sent("initialize").message.operationID, arg: { ...context, field: { name: "Title" }, contentItem: { values: { Title: "a" } } } }, MANAGER_APP)
		const listener = sent("addFieldListener")
		expect(posted.filter((p) => p.message.operationType === "addFieldListener").map((p) => p.targetOrigin)).toEqual([MANAGER_APP])
		expect(listener.targetOrigin).toBe(MANAGER_APP)

		// and the field value follows the Manager App, not another window
		await send({ operationID: `Title-${APP_ID}`, arg: { fieldValue: "forged" } }, OTHER_SITE)
		expect(state?.fieldValue).toBe("a")
		await send({ operationID: `Title-${APP_ID}`, arg: { fieldValue: "b" } }, MANAGER_APP)
		expect(state?.fieldValue).toBe("b")
	})
})

describe("useAgilityPreInstall and its host", () => {
	it("reads the install context from the Manager App only", async () => {
		await act(async () => root.render(<PreInstallProbe />))
		const { operationID } = sent("preInstall").message
		await send({ operationID, arg: { ...context, locale: "forged" } }, OTHER_SITE)
		expect(preInstall?.initializing).toBe(true)
		await send({ operationID, arg: context }, MANAGER_APP)
		expect(preInstall?.initializing).toBe(false)
		expect(preInstall?.locale).toBe("en-us")
	})
})
