// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
	accessDeniedResponse,
	managementApiHostForGuid,
	MANAGEMENT_API_HOSTS,
	readAccessCredentials,
	verifyInstanceAccess,
	verifyRequestAccess
} from "../../src/server/instanceAccess"

// Fake values only. No test reaches a real Management API: every check gets a stubbed
// fetch, and the global fetch throws if anything falls through to it.
const TOKEN = "fake.test-token_value~123+/=="
const GUID = "0a1b2c3d-c"

function answering(status: number, headers: Record<string, string> = {}) {
	return vi.fn(async (_url: string, _init?: RequestInit) => new Response(status === 204 ? null : "{}", { status, headers }))
}

beforeEach(() => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => {
			throw new Error("the real fetch must not be called")
		})
	)
})
afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

describe("managementApiHostForGuid", () => {
	it.each([
		["0a1b2c3d-d", "mgmt-dev.aglty.io"],
		["0a1b2c3d-u", "mgmt.aglty.io"],
		["0a1b2c3d-us2", "mgmt-usa2.aglty.io"],
		["0a1b2c3d-c", "mgmt-ca.aglty.io"],
		["0a1b2c3d-e", "mgmt-eu.aglty.io"],
		["0a1b2c3d-a", "mgmt-aus.aglty.io"],
		["0A1B2C3D-US2", "mgmt-usa2.aglty.io"],
		["0A1B2C3D-C", "mgmt-ca.aglty.io"]
	])("%s is on %s", (guid, host) => {
		expect(managementApiHostForGuid(guid)).toBe(host)
	})

	it.each([
		"",
		"0a1b2c3d",
		"0a1b2c3d-",
		"-c",
		"0a1b2c3d-x",
		"0a1b2c3d-us",
		"0a1b2c3d-us3",
		"0a1b2c3d-ca",
		"0a1b-2c3d-c",
		"0a1b2c3d--c",
		"0a1b2c3d-c-",
		"0a1b2c3d-c-u",
		" 0a1b2c3d-c",
		"0a1b2c3d-c ",
		"0a1b2c3d-c\n",
		"0a1b2c3d -c",
		"0a1b2c3d-c\u0000",
		"../0a1b2c3d-c",
		"0a1b2c3d-c/../x",
		"..%2f0a1b2c3d-c",
		"0a1b2c3d%2Fx-c",
		"0a1b2c3d-c%2f..",
		"0a1b2c3d-c?x=1",
		"0a1b2c3d-c#x",
		"0a1b2c3d.evil.com-c",
		"0a1b2c3d-c.evil.com",
		"0a1b2c3d-c@evil.com",
		"0a1b2c3d-\u0441", // Cyrillic "c"
		"0a1b2c3d-toString",
		"0a1b2c3d-__proto__",
		"a".repeat(41) + "-c"
	])("refuses %j", (guid) => {
		expect(managementApiHostForGuid(guid)).toBeNull()
	})

	it.each([undefined, null, 123, {}, ["0a1b2c3d-c"]])("refuses %j", (guid) => {
		expect(managementApiHostForGuid(guid)).toBeNull()
	})

	it("can't be changed at runtime", () => {
		expect(() => {
			;(MANAGEMENT_API_HOSTS as any).c = "evil.example"
		}).toThrow()
		expect(managementApiHostForGuid(GUID)).toBe("mgmt-ca.aglty.io")
	})
})

describe("verifyInstanceAccess", () => {
	it("asks the guid's own region, with the token, without following redirects", async () => {
		const fetchStub = answering(200)
		const result = await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: fetchStub })

		expect(result).toEqual({ ok: true, guid: GUID, host: "mgmt-ca.aglty.io", baseUrl: "https://mgmt-ca.aglty.io" })
		expect(fetchStub).toHaveBeenCalledTimes(1)
		const [url, init] = fetchStub.mock.calls[0]
		expect(url).toBe("https://mgmt-ca.aglty.io/api/v1/instance/0a1b2c3d-c/locales")
		expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`)
		expect(init!.redirect).toBe("manual")
		expect(init!.cache).toBe("no-store")
		expect(init!.signal).toBeDefined()
	})

	it("lowers an upper-case guid before using it", async () => {
		const fetchStub = answering(200)
		const result = await verifyInstanceAccess({ guid: "0A1B2C3D-US2", token: TOKEN, fetch: fetchStub })
		expect(result).toMatchObject({ ok: true, guid: "0a1b2c3d-us2", host: "mgmt-usa2.aglty.io" })
		expect(fetchStub.mock.calls[0][0]).toBe("https://mgmt-usa2.aglty.io/api/v1/instance/0a1b2c3d-us2/locales")
	})

	it("uses the global fetch when none is given", async () => {
		const globalFetch = answering(200)
		vi.stubGlobal("fetch", globalFetch)
		expect((await verifyInstanceAccess({ guid: GUID, token: TOKEN })).ok).toBe(true)
		expect(globalFetch).toHaveBeenCalledTimes(1)
	})

	it.each([
		[{ guid: undefined, token: TOKEN }, "Missing instance guid."],
		[{ guid: "", token: TOKEN }, "Missing instance guid."],
		[{ guid: GUID, token: undefined }, "Missing token."],
		[{ guid: GUID, token: "" }, "Missing token."],
		[{ guid: "0a1b2c3d-zz", token: TOKEN }, "Invalid instance guid."],
		[{ guid: "../0a1b2c3d-c", token: TOKEN }, "Invalid instance guid."],
		[{ guid: GUID, token: "abc\ndef" }, "Invalid token."],
		[{ guid: GUID, token: "abc\r\nX-Injected: 1" }, "Invalid token."],
		[{ guid: GUID, token: "Bearer abc" }, "Invalid token."],
		[{ guid: GUID, token: " abc" }, "Invalid token."],
		[{ guid: GUID, token: "abc\u0000" }, "Invalid token."],
		[{ guid: GUID, token: "t\u00f6ken" }, "Invalid token."],
		[{ guid: GUID, token: "=abc" }, "Invalid token."],
		[{ guid: GUID, token: "a".repeat(8193) }, "Invalid token."],
		[{ guid: GUID, token: 42 }, "Invalid token."],
		[{ guid: GUID, token: { toString: () => TOKEN } }, "Invalid token."]
	])("answers 400 for %j without calling the API", async (input, reason) => {
		const fetchStub = answering(200)
		expect(await verifyInstanceAccess({ ...input, fetch: fetchStub })).toEqual({ ok: false, status: 400, reason })
		expect(fetchStub).not.toHaveBeenCalled()
	})

	it("never throws, whatever it is given", async () => {
		await expect(verifyInstanceAccess(undefined as any)).resolves.toMatchObject({ ok: false, status: 400 })
		await expect(verifyInstanceAccess(null as any)).resolves.toMatchObject({ ok: false, status: 400 })
		await expect(verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: "nope" as any })).resolves.toMatchObject({ ok: false, status: 502 })
	})

	it.each([
		[200, true, undefined],
		[204, true, undefined],
		[401, false, 401],
		[403, false, 403],
		[404, false, 403],
		[400, false, 502],
		[429, false, 502],
		[500, false, 502],
		[502, false, 502],
		[503, false, 502]
	])("the Management API answering %i: ok=%s status=%s", async (answer, ok, status) => {
		const result = await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: answering(answer) })
		expect(result.ok).toBe(ok)
		if (!result.ok) expect(result.status).toBe(status)
	})

	it.each([301, 302, 307, 308])("does not follow a %i from the Management API, and denies", async (status) => {
		const fetchStub = answering(status, { location: "https://evil.example/ok" })
		expect(await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: fetchStub })).toMatchObject({ ok: false, status: 502 })
		expect(fetchStub).toHaveBeenCalledTimes(1)
	})

	it("fails closed when the request fails", async () => {
		const fetchStub = vi.fn(async () => {
			throw new TypeError("fetch failed")
		})
		expect(await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: fetchStub })).toMatchObject({ ok: false, status: 502 })
	})

	it("fails closed on a timeout, even if fetch ignores the abort signal", async () => {
		const hanging = vi.fn(() => new Promise<Response>(() => {}))
		const started = Date.now()
		const result = await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: hanging, timeoutMs: 30 })
		expect(result).toMatchObject({ ok: false, status: 502 })
		expect(Date.now() - started).toBeLessThan(2000)
	})

	it("clamps a timeout too large for setTimeout instead of denying at once", async () => {
		const slowish = vi.fn(() => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response("{}")), 20)))
		expect((await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: slowish, timeoutMs: Infinity })).ok).toBe(true)
	})

	it("aborts the request it makes when the time is up", async () => {
		let seen: AbortSignal | undefined
		const fetchStub = vi.fn(
			(_url: string, init?: RequestInit) =>
				new Promise<Response>((_, reject) => {
					seen = init!.signal!
					seen.addEventListener("abort", () => reject(new Error("aborted")))
				})
		)
		await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: fetchStub, timeoutMs: 10 })
		expect(seen?.aborted).toBe(true)
	})

	it("denies when the caller's signal is already aborted", async () => {
		const controller = new AbortController()
		controller.abort()
		const fetchStub = vi.fn((_url: string, init?: RequestInit) =>
			init!.signal!.aborted ? Promise.reject(new Error("aborted")) : Promise.resolve(new Response("{}"))
		)
		expect(await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: fetchStub, signal: controller.signal })).toMatchObject({
			ok: false,
			status: 502
		})
	})

	it("never puts the token in what it returns", async () => {
		for (const status of [200, 401, 403, 500]) {
			const result = await verifyInstanceAccess({ guid: GUID, token: TOKEN, fetch: answering(status) })
			expect(JSON.stringify(result)).not.toContain(TOKEN)
		}
		const bad = await verifyInstanceAccess({ guid: GUID, token: "secret\nvalue" })
		expect(JSON.stringify(bad)).not.toContain("secret")
	})
})

describe("readAccessCredentials", () => {
	it("reads a standard Request", () => {
		const request = new Request("https://app.example/api/x", {
			headers: { Authorization: `Bearer ${TOKEN}`, "X-Agility-Guid": GUID }
		})
		expect(readAccessCredentials(request)).toEqual({ token: TOKEN, guid: GUID })
	})

	it("reads a Node / Next.js pages-router request", () => {
		expect(readAccessCredentials({ headers: { authorization: `bearer ${TOKEN}`, "x-agility-guid": ` ${GUID} ` } })).toEqual({
			token: TOKEN,
			guid: GUID
		})
	})

	it.each([
		[{}, { token: null, guid: null }],
		[{ authorization: `Basic ${TOKEN}` }, { token: null, guid: null }],
		[{ authorization: "Bearer" }, { token: null, guid: null }],
		[{ authorization: "Bearer " }, { token: null, guid: null }],
		[{ authorization: TOKEN }, { token: null, guid: null }],
		[{ authorization: [`Bearer ${TOKEN}`, "Bearer other"] }, { token: null, guid: null }],
		[{ "x-agility-guid": [GUID, "0a1b2c3d-u"] }, { token: null, guid: null }],
		[{ "x-agility-guid": "   " }, { token: null, guid: null }]
	])("treats %j as missing", (headers, expected) => {
		expect(readAccessCredentials({ headers: headers as any })).toEqual(expected)
	})

	it("never reads the guid or token from the query string", () => {
		const request = new Request(`https://app.example/api/x?guid=${GUID}&token=${encodeURIComponent(TOKEN)}`)
		expect(readAccessCredentials(request)).toEqual({ token: null, guid: null })
	})

	it("survives a request without headers", () => {
		expect(readAccessCredentials({} as any)).toEqual({ token: null, guid: null })
		expect(readAccessCredentials(undefined as any)).toEqual({ token: null, guid: null })
	})
})

describe("verifyRequestAccess", () => {
	it("checks the header guid and token", async () => {
		const fetchStub = answering(200)
		const request = new Request("https://app.example/api/x", { headers: { Authorization: `Bearer ${TOKEN}`, "X-Agility-Guid": GUID } })
		expect(await verifyRequestAccess(request, { fetch: fetchStub })).toMatchObject({ ok: true, guid: GUID })
	})

	it("takes the guid from the route when given, ignoring the header", async () => {
		const fetchStub = answering(200)
		const request = new Request("https://app.example/api/x", { headers: { Authorization: `Bearer ${TOKEN}`, "X-Agility-Guid": GUID } })
		const result = await verifyRequestAccess(request, { guid: "0a1b2c3d-e", fetch: fetchStub })
		expect(result).toMatchObject({ ok: true, guid: "0a1b2c3d-e", host: "mgmt-eu.aglty.io" })
	})

	it("answers 400 when the header is missing", async () => {
		const fetchStub = answering(200)
		expect(await verifyRequestAccess(new Request("https://app.example/"), { fetch: fetchStub })).toMatchObject({ ok: false, status: 400 })
		expect(fetchStub).not.toHaveBeenCalled()
	})
})

describe("accessDeniedResponse", () => {
	it.each([400, 401, 403, 502] as const)("answers %i as JSON, uncached", async (status) => {
		const response = accessDeniedResponse({ ok: false, status, reason: "No." })
		expect(response.status).toBe(status)
		expect(await response.json()).toEqual({ error: "No." })
		expect(response.headers.get("cache-control")).toBe("private, no-store")
		expect(response.headers.get("www-authenticate")).toBe(status === 401 ? 'Bearer error="invalid_token"' : null)
	})
})
