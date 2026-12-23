import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getManagementAPIToken } from "../src/methods/getManagementAPIToken"
import { setHeight } from "../src/methods/setHeight"
import { addFieldListener } from "../src/methods/contentItem/addFieldListener"
import { operationDispatcher } from "../src/lib/operationDispatcher"
import { deleteOperation, peekOperation } from "../src/lib/operationAccess"
import { isAllowedHostOrigin, isFromHost, resetHostOrigins, setAllowedHostOrigins } from "../src/lib/hostOrigins"

// Who the SDK sends to and who it listens to.  A minimal window stands in for the app's
// iframe; `parent` is the page that frames it.

const MANAGER_APP = "https://app.agilitycms.com"
const UAT = "https://app-uat.agilitycms.com"
const BUILT_IN = [MANAGER_APP, UAT, "https://app-qa.publishwithagility.com", "https://app-local.publishwithagility.com:5680"]
const APP = "https://my-app.example"
const OTHER_SITE = "https://other-site.example"

const postMessage = vi.fn()
// reading a parent on another origin throws, as it does in a browser
const crossOriginParent = {
	postMessage,
	get location(): never {
		throw new Error("Blocked a frame from accessing a cross-origin frame.")
	}
}

/** The app framed by `parentOrigin`.  `undefined` is a browser that doesn't say who the parent is (Firefox). */
function frameApp(parentOrigin: string | undefined) {
	vi.stubGlobal("window", {
		location: {
			search: "?appID=app-1",
			origin: APP,
			...(parentOrigin === undefined ? {} : { ancestorOrigins: [parentOrigin] })
		},
		parent: crossOriginParent
	})
}

const message = (data: unknown, origin: string, source: unknown = crossOriginParent) => ({ data, origin, source }) as unknown as MessageEvent

const targets = () => postMessage.mock.calls.map(([, targetOrigin]) => targetOrigin)

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
	postMessage.mockReset()
	resetHostOrigins()
	warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
	vi.unstubAllGlobals()
	warn.mockRestore()
})

describe("sending", () => {
	it("addresses a message to the Manager App that frames the app, and to nothing else", () => {
		frameApp(MANAGER_APP)
		setHeight({ height: 120 })
		expect(targets()).toEqual([MANAGER_APP])
	})

	it("works inside each of Agility's own Manager App builds", () => {
		for (const origin of BUILT_IN) {
			postMessage.mockReset()
			resetHostOrigins()
			frameApp(origin)
			setHeight({ height: 1 })
			expect(targets()).toEqual([origin])
		}
	})

	it("sends nothing when another site frames the app, and says so once", () => {
		frameApp(OTHER_SITE)
		void getManagementAPIToken()
		setHeight({ height: 120 })
		expect(postMessage).not.toHaveBeenCalled()
		expect(warn).toHaveBeenCalledTimes(1)
	})

	it("never uses a wildcard target", () => {
		for (const origin of [MANAGER_APP, OTHER_SITE, undefined]) {
			frameApp(origin)
			setHeight({ height: 1 })
		}
		expect(targets()).not.toContain("*")
	})

	it("offers the message to each Manager App origin when the browser doesn't say who the parent is", () => {
		frameApp(undefined)
		setHeight({ height: 120 })
		expect(targets()).toEqual(BUILT_IN)
	})

	it("treats a parent the browser won't name as not known, and offers the message to each Manager App origin", () => {
		for (const unnamed of ["null", ""]) {
			postMessage.mockReset()
			resetHostOrigins()
			frameApp(unnamed)
			setHeight({ height: 120 })
			expect(targets()).toEqual(BUILT_IN)
			expect(warn).not.toHaveBeenCalled()
		}
	})

	it("still accepts only an allowed origin from a parent the browser won't name", () => {
		frameApp("null")
		expect(isFromHost(message({}, OTHER_SITE))).toBe(false)
		expect(isFromHost(message({}, "null"))).toBe(false)
		expect(isFromHost(message({}, MANAGER_APP))).toBe(true)
		setHeight({ height: 240 })
		expect(targets()).toEqual([MANAGER_APP])
	})

	it("then sends to the one origin the Manager App answered from", () => {
		frameApp(undefined)
		setHeight({ height: 120 })
		expect(isFromHost(message({}, UAT))).toBe(true)
		postMessage.mockReset()
		setHeight({ height: 240 })
		expect(targets()).toEqual([UAT])
	})

	it("sends to a page on the app's own origin that frames it", () => {
		const sameOriginParent = { postMessage, location: { origin: APP } }
		vi.stubGlobal("window", { location: { search: "?appID=app-1", origin: APP }, parent: sameOriginParent })
		setHeight({ height: 120 })
		expect(targets()).toEqual([APP])
	})
})

describe("receiving", () => {
	beforeEach(() => frameApp(MANAGER_APP))

	it("accepts the Manager App's reply to an operation", async () => {
		const token = getManagementAPIToken()
		const { operationID } = postMessage.mock.calls[0][0]
		operationDispatcher(message({ operationID, arg: { token: "abc" } }, MANAGER_APP))
		await expect(token).resolves.toBe("abc")
	})

	it("ignores a reply from the parent window when it isn't on an allowed origin", () => {
		void getManagementAPIToken()
		const { operationID } = postMessage.mock.calls[0][0]
		for (const origin of [OTHER_SITE, "null", "", "https://app.agilitycms.com.other-site.example"]) {
			operationDispatcher(message({ operationID, arg: { token: "forged" } }, origin))
		}
		// still waiting for the real answer
		expect(peekOperation(operationID)).not.toBeNull()
		deleteOperation(operationID)
	})

	it("ignores a reply from any window that isn't the parent, whatever origin it claims", () => {
		void getManagementAPIToken()
		const { operationID } = postMessage.mock.calls[0][0]
		const sibling = { postMessage: vi.fn() }
		operationDispatcher(message({ operationID, arg: { token: "forged" } }, MANAGER_APP, sibling))
		operationDispatcher(message({ operationID, arg: { token: "forged" } }, MANAGER_APP, null))
		expect(peekOperation(operationID)).not.toBeNull()
		deleteOperation(operationID)
	})

	it("delivers a field change from the Manager App, and not one from another window", () => {
		const onChange = vi.fn()
		addFieldListener({ fieldName: "Title", onChange })
		const update = { operationID: "Title-app-1", arg: { fieldValue: "from the editor" } }
		operationDispatcher(message({ ...update, arg: { fieldValue: "forged" } }, MANAGER_APP, {}))
		operationDispatcher(message({ ...update, arg: { fieldValue: "forged" } }, OTHER_SITE))
		expect(onChange).not.toHaveBeenCalled()
		operationDispatcher(message(update, MANAGER_APP))
		expect(onChange).toHaveBeenCalledTimes(1)
		expect(onChange).toHaveBeenCalledWith("from the editor")
		deleteOperation("Title-app-1")
	})

	it("ignores a message with no data", () => {
		expect(() => operationDispatcher(message(null, MANAGER_APP))).not.toThrow()
		expect(() => operationDispatcher(message("text", MANAGER_APP))).not.toThrow()
	})
})

describe("setAllowedHostOrigins", () => {
	const PREVIEW = "https://manager-preview.example"

	it("lets the app run inside a Manager App on another origin", async () => {
		frameApp(PREVIEW)
		setHeight({ height: 1 })
		expect(postMessage).not.toHaveBeenCalled()

		setAllowedHostOrigins([`${PREVIEW}/some/path`, "http://localhost:5680"])
		const token = getManagementAPIToken()
		expect(targets()).toEqual([PREVIEW])
		const { operationID } = postMessage.mock.calls[0][0]
		operationDispatcher(message({ operationID, arg: { token: "abc" } }, PREVIEW))
		await expect(token).resolves.toBe("abc")
	})

	it("keeps the built-in origins, and replaces the extra ones on each call", () => {
		frameApp(MANAGER_APP)
		setAllowedHostOrigins([PREVIEW])
		expect(isAllowedHostOrigin(PREVIEW)).toBe(true)
		setAllowedHostOrigins([])
		expect(isAllowedHostOrigin(PREVIEW)).toBe(false)
		for (const origin of BUILT_IN) expect(isAllowedHostOrigin(origin)).toBe(true)
	})

	it("ignores anything that isn't a full http(s) origin", () => {
		frameApp(MANAGER_APP)
		setAllowedHostOrigins(["*", "manager-preview.example", "javascript:alert(1)", "", null as unknown as string])
		expect(isAllowedHostOrigin("*")).toBe(false)
		expect(isAllowedHostOrigin("null")).toBe(false)
		expect(isAllowedHostOrigin("https://manager-preview.example")).toBe(false)
		expect(warn).toHaveBeenCalledTimes(5)
	})

	it("is offered to every Manager App origin, the extra ones included, when the browser doesn't say who the parent is", () => {
		frameApp(undefined)
		setAllowedHostOrigins([PREVIEW])
		setHeight({ height: 1 })
		expect(targets()).toEqual([...BUILT_IN, PREVIEW])
	})

	it("can't be changed by a message", () => {
		frameApp(OTHER_SITE)
		for (const data of [
			{ operationType: "setAllowedHostOrigins", arg: [OTHER_SITE] },
			{ appID: "app-1", operationType: "contextUpdated", arg: { allowedHostOrigins: [OTHER_SITE] } }
		]) {
			operationDispatcher(message(data, OTHER_SITE))
		}
		expect(isAllowedHostOrigin(OTHER_SITE)).toBe(false)
	})
})
