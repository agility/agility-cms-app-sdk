// @vitest-environment node
import { Readable } from "node:stream"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The transport is the only thing that opens sockets; it is stubbed for every test here.
vi.mock("../../src/server/transport", () => ({ sendRequest: vi.fn() }))
// So is DNS: a test that forgot to pass `lookup` fails instead of resolving for real.
vi.mock("node:dns/promises", () => ({
	lookup: vi.fn(async () => {
		throw new Error("the system resolver must not be used in tests")
	})
}))

import { safeFetch, SafeFetchError } from "../../src/server/safeFetch"
import { sendRequest } from "../../src/server/transport"

const send = vi.mocked(sendRequest)

const PUBLIC = [{ address: "93.184.215.14", family: 4 }]
const dns = (table: Record<string, { address: string; family: number }[]>) =>
	vi.fn(async (hostname: string) => {
		if (!(hostname in table)) throw new Error("ENOTFOUND")
		return table[hostname]
	})

function reply(status: number, headers: Record<string, string | string[]> = {}, body?: string | Buffer) {
	const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]) as any
	stream.complete = true
	return { status, statusText: "", headers, stream }
}

async function refusal(promise: Promise<unknown>): Promise<SafeFetchError> {
	try {
		await promise
	} catch (error) {
		expect(error).toBeInstanceOf(SafeFetchError)
		return error as SafeFetchError
	}
	throw new Error("expected a SafeFetchError")
}

beforeEach(() => {
	send.mockReset()
})
afterEach(() => vi.useRealTimers())

describe("safeFetch: the URL", () => {
	it.each(["file:///etc/passwd", "ftp://example.com/", "gopher://example.com/", "data:text/plain,hi", "javascript:alert(1)", "ws://example.com/", "blob:https://example.com/x"])(
		"refuses %s",
		async (url) => {
			const lookup = dns({})
			expect((await refusal(safeFetch(url, { lookup }))).code).toBe("unsupported_scheme")
			expect(lookup).not.toHaveBeenCalled()
			expect(send).not.toHaveBeenCalled()
		}
	)

	it.each(["not a url", "http://", "https://exa mple.com/", ""])("refuses %j as invalid", async (url) => {
		expect((await refusal(safeFetch(url, { lookup: dns({}) }))).code).toBe("invalid_url")
	})

	it.each(["http://example.com:25/", "https://example.com:6667/", "http://example.com:22/", "http://8.8.8.8:10080/"])(
		"refuses the port fetch refuses in %s",
		async (url) => {
			expect((await refusal(safeFetch(url, { lookup: dns({ "example.com": PUBLIC }) }))).code).toBe("blocked_port")
			expect(send).not.toHaveBeenCalled()
		}
	)

	it("allows ordinary ports", async () => {
		send.mockImplementation(async () => reply(200))
		for (const url of ["http://example.com:8080/", "https://example.com:8443/", "http://example.com:3000/"]) {
			await safeFetch(url, { lookup: dns({ "example.com": PUBLIC }) })
		}
		expect(send).toHaveBeenCalledTimes(3)
	})

	it.each(["http://user:pass@example.com/", "https://user@example.com/", "https://:pass@example.com/"])("refuses credentials in %s", async (url) => {
		expect((await refusal(safeFetch(url, { lookup: dns({ "example.com": PUBLIC }) }))).code).toBe("credentials_in_url")
		expect(send).not.toHaveBeenCalled()
	})

	it.each(["http://localhost/", "http://LOCALHOST:3000/", "http://localhost./", "http://localhost../", "http://app.localhost/", "http://a.b.LocalHost./"])(
		"refuses the local name in %s without resolving it",
		async (url) => {
			const lookup = dns({})
			expect((await refusal(safeFetch(url, { lookup }))).code).toBe("blocked_host")
			expect(lookup).not.toHaveBeenCalled()
		}
	)

	it.each([
		"http://127.0.0.1/",
		"http://127.0.0.1:8080/admin",
		"http://2130706433/", // decimal
		"http://0x7f000001/", // hex
		"http://017700000001/", // octal
		"http://0x7f.1/",
		"http://0177.0.0.1/",
		"http://127.1/",
		"http://127.0.0.1./",
		"http://0/",
		"http://0.0.0.0/",
		"http://10.0.0.1/",
		"http://172.16.5.4/",
		"http://192.168.0.1/",
		"http://100.64.0.1/",
		"http://169.254.169.254/latest/meta-data/",
		"http://0xa9fea9fe/",
		"http://2852039166/",
		"http://[::1]/",
		"http://[::]/",
		"http://[0:0:0:0:0:0:0:1]/",
		"http://[::ffff:127.0.0.1]/",
		"http://[::ffff:7f00:1]/",
		"http://[::ffff:169.254.169.254]/",
		"http://[::127.0.0.1]/",
		"http://[64:ff9b::169.254.169.254]/",
		"http://[fe80::1]/",
		"http://[fc00::1]/",
		"http://[fd00:ec2::254]/",
		"http://[2002:7f00:1::]/",
		"http://[2001:db8::1]/",
		"http://224.0.0.1/",
		"http://255.255.255.255/"
	])("refuses the private address in %s without a lookup or a request", async (url) => {
		const lookup = dns({})
		expect((await refusal(safeFetch(url, { lookup }))).code).toBe("blocked_host")
		expect(lookup).not.toHaveBeenCalled()
		expect(send).not.toHaveBeenCalled()
	})

	it("refuses a name that resolves to a private address", async () => {
		const lookup = dns({ "internal.example.com": [{ address: "10.1.2.3", family: 4 }] })
		expect((await refusal(safeFetch("https://internal.example.com/", { lookup }))).code).toBe("blocked_host")
		expect(send).not.toHaveBeenCalled()
	})

	it.each([
		[[{ address: "93.184.215.14", family: 4 }, { address: "127.0.0.1", family: 4 }]],
		[[{ address: "127.0.0.1", family: 4 }, { address: "93.184.215.14", family: 4 }]],
		[[{ address: "2606:2800:21f:cb07:6820:80da:af6b:8b2c", family: 6 }, { address: "::1", family: 6 }]],
		[[{ address: "93.184.215.14", family: 4 }, { address: "::ffff:169.254.169.254", family: 6 }]],
		[[{ address: "93.184.215.14", family: 4 }, { address: "", family: 4 }]]
	])("refuses a name with any private address among several: %j", async (answers) => {
		const lookup = dns({ "mixed.example.com": answers })
		expect((await refusal(safeFetch("https://mixed.example.com/", { lookup }))).code).toBe("blocked_host")
		expect(send).not.toHaveBeenCalled()
	})

	it("refuses a name that doesn't resolve", async () => {
		expect((await refusal(safeFetch("https://nowhere.example.com/", { lookup: dns({}) }))).code).toBe("dns_failed")
		expect((await refusal(safeFetch("https://empty.example.com/", { lookup: dns({ "empty.example.com": [] }) }))).code).toBe("dns_failed")
	})

	it("connects only to the checked addresses", async () => {
		const answers = [
			{ address: "93.184.215.14", family: 4 },
			{ address: "2606:2800:21f:cb07:6820:80da:af6b:8b2c", family: 6 }
		]
		send.mockResolvedValueOnce(reply(200, { "content-type": "text/plain" }, "hello"))
		const response = await safeFetch("https://Example.COM/a?b=1", { lookup: dns({ "example.com": answers }) })

		expect(await response.text()).toBe("hello")
		expect(response.status).toBe(200)
		expect(response.url).toBe("https://example.com/a?b=1")
		expect(response.redirected).toBe(false)
		expect(send).toHaveBeenCalledTimes(1)
		expect(send.mock.calls[0][0].addresses).toEqual(answers)
		expect(send.mock.calls[0][0].url.hostname).toBe("example.com")
	})

	it("allows a public IP literal without a lookup", async () => {
		const lookup = dns({})
		send.mockResolvedValueOnce(reply(200, {}, "ok"))
		await safeFetch("http://[2606:4700:4700::1111]:8080/", { lookup })
		expect(lookup).not.toHaveBeenCalled()
		expect(send.mock.calls[0][0].addresses).toEqual([{ address: "2606:4700:4700::1111", family: 6 }])
	})

	it("returns error statuses as responses, as fetch does", async () => {
		send.mockResolvedValueOnce(reply(404, {}, "missing"))
		const response = await safeFetch("https://example.com/", { lookup: dns({ "example.com": PUBLIC }) })
		expect(response.status).toBe(404)
		expect(response.ok).toBe(false)
	})

	it("keeps error messages free of the URL", async () => {
		const error = await refusal(safeFetch("http://169.254.169.254/secret-path?key=abc", { lookup: dns({}) }))
		expect(error.message).not.toContain("169.254")
		expect(error.message).not.toContain("secret")
	})
})

describe("safeFetch: redirects", () => {
	const lookup = dns({
		"example.com": PUBLIC,
		"other.example.net": [{ address: "151.101.1.1", family: 4 }],
		"rebind.example.com": [{ address: "169.254.169.254", family: 4 }]
	})

	it("follows a relative redirect, checking it again", async () => {
		send.mockResolvedValueOnce(reply(302, { location: "/next" })).mockResolvedValueOnce(reply(200, {}, "done"))
		const response = await safeFetch("https://example.com/start", { lookup })
		expect(await response.text()).toBe("done")
		expect(response.url).toBe("https://example.com/next")
		expect(response.redirected).toBe(true)
		expect(send).toHaveBeenCalledTimes(2)
	})

	it.each([
		"http://169.254.169.254/latest/meta-data/",
		"http://127.0.0.1:6379/",
		"http://[::1]/",
		"http://2130706433/",
		"http://localhost/",
		"https://rebind.example.com/"
	])("refuses a public host redirecting to %s, without requesting it", async (location) => {
		send.mockResolvedValueOnce(reply(301, { location }))
		expect((await refusal(safeFetch("https://example.com/", { lookup }))).code).toBe("blocked_host")
		expect(send).toHaveBeenCalledTimes(1)
	})

	it.each(["file:///etc/passwd", "gopher://example.com/", "https://user:pw@example.com/"])("refuses a redirect to %s", async (location) => {
		send.mockResolvedValueOnce(reply(307, { location }))
		const error = await refusal(safeFetch("https://example.com/", { lookup }))
		expect(["unsupported_scheme", "credentials_in_url"]).toContain(error.code)
		expect(send).toHaveBeenCalledTimes(1)
	})

	it("stops after maxRedirects", async () => {
		send.mockImplementation(async () => reply(302, { location: "/again" }))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxRedirects: 3 }))).code).toBe("too_many_redirects")
		expect(send).toHaveBeenCalledTimes(4)
	})

	it("refuses any redirect with maxRedirects: 0", async () => {
		send.mockResolvedValueOnce(reply(302, { location: "/x" }))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxRedirects: 0 }))).code).toBe("too_many_redirects")
		expect(send).toHaveBeenCalledTimes(1)
	})

	it("returns a 3xx without a Location as it is", async () => {
		send.mockResolvedValueOnce(reply(304))
		expect((await safeFetch("https://example.com/", { lookup })).status).toBe(304)
	})

	it("drops credentials on a redirect to another origin, and keeps them on the same one", async () => {
		send
			.mockResolvedValueOnce(reply(302, { location: "https://example.com/same" }))
			.mockResolvedValueOnce(reply(302, { location: "https://other.example.net/away" }))
			.mockResolvedValueOnce(reply(200, {}, "ok"))
		await safeFetch("https://example.com/", { lookup, headers: { Authorization: "Bearer fake", Cookie: "a=1", "X-Keep": "yes" } })
		expect(send.mock.calls[1][0].headers.authorization).toBe("Bearer fake")
		expect(send.mock.calls[2][0].headers.authorization).toBeUndefined()
		expect(send.mock.calls[2][0].headers.cookie).toBeUndefined()
		expect(send.mock.calls[2][0].headers["x-keep"]).toBe("yes")
	})

	it("turns a POST into a GET without a body on 303, and keeps it on 307", async () => {
		send.mockResolvedValueOnce(reply(307, { location: "/b" })).mockResolvedValueOnce(reply(303, { location: "/c" })).mockResolvedValueOnce(reply(200))
		await safeFetch("https://example.com/a", { lookup, method: "POST", body: "x=1", headers: { "Content-Type": "text/plain" } })
		expect(send.mock.calls[1][0].method).toBe("POST")
		expect(new TextDecoder().decode(send.mock.calls[1][0].body!)).toBe("x=1")
		expect(send.mock.calls[2][0].method).toBe("GET")
		expect(send.mock.calls[2][0].body).toBeNull()
		expect(send.mock.calls[2][0].headers["content-type"]).toBeUndefined()
	})
})

describe("safeFetch: limits", () => {
	const lookup = dns({ "example.com": PUBLIC })

	it("refuses a declared length over maxBytes before reading", async () => {
		send.mockResolvedValueOnce(reply(200, { "content-length": "5000" }, "x"))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxBytes: 100 }))).code).toBe("too_large")
	})

	it("refuses a body that grows past maxBytes without a declared length", async () => {
		send.mockResolvedValueOnce(reply(200, {}, "y".repeat(5000)))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxBytes: 100 }))).code).toBe("too_large")
	})

	it("decompresses, and counts the decompressed size", async () => {
		send.mockResolvedValueOnce(reply(200, { "content-encoding": "gzip", "content-length": "999" }, gzipSync("hello gzip")))
		const response = await safeFetch("https://example.com/", { lookup })
		expect(await response.text()).toBe("hello gzip")
		expect(response.headers.get("content-encoding")).toBeNull()
		expect(response.headers.get("content-length")).toBeNull()

		send.mockResolvedValueOnce(reply(200, { "content-encoding": "gzip" }, gzipSync(Buffer.alloc(1024 * 1024))))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxBytes: 1000 }))).code).toBe("too_large")
	})

	it("caps compressed input that decodes to nothing", async () => {
		// A gzip header with FNAME set and a file name that never ends: zlib eats it and emits nothing.
		const header = Buffer.from([0x1f, 0x8b, 0x08, 0x08, 0, 0, 0, 0, 0, 0x03])
		send.mockResolvedValueOnce(reply(200, { "content-encoding": "gzip" }, Buffer.concat([header, Buffer.alloc(200000, 0x61)])))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxBytes: 1000 }))).code).toBe("too_large")
	})

	it("clamps a timeout too large for setTimeout instead of firing at once", async () => {
		send.mockResolvedValueOnce(reply(200, {}, "ok"))
		expect((await safeFetch("https://example.com/", { lookup, timeoutMs: Infinity })).status).toBe(200)
		send.mockResolvedValueOnce(reply(200, {}, "ok"))
		expect((await safeFetch("https://example.com/", { lookup, timeoutMs: 3e9 })).status).toBe(200)
	})

	it("caps maxRedirects at 20", async () => {
		send.mockImplementation(async () => reply(302, { location: "/again" }))
		expect((await refusal(safeFetch("https://example.com/", { lookup, maxRedirects: Infinity }))).code).toBe("too_many_redirects")
		expect(send).toHaveBeenCalledTimes(21)
	})

	it("accepts null as init", async () => {
		send.mockResolvedValueOnce(reply(200, {}, "ok"))
		await expect(safeFetch("http://8.8.8.8/", null)).resolves.toBeInstanceOf(Response)
	})

	it("times out a request that never answers", async () => {
		send.mockImplementationOnce(() => new Promise(() => {}))
		expect((await refusal(safeFetch("https://example.com/", { lookup, timeoutMs: 30 }))).code).toBe("timeout")
	})

	it("times out a lookup that never answers", async () => {
		const slow = vi.fn(() => new Promise<{ address: string; family: number }[]>(() => {}))
		expect((await refusal(safeFetch("https://example.com/", { lookup: slow, timeoutMs: 30 }))).code).toBe("timeout")
		expect(send).not.toHaveBeenCalled()
	})

	it("times out a body that trickles", async () => {
		const stream = new Readable({ read() {} }) as any
		stream.push("a")
		send.mockResolvedValueOnce({ status: 200, statusText: "", headers: {}, stream })
		expect((await refusal(safeFetch("https://example.com/", { lookup, timeoutMs: 30 }))).code).toBe("timeout")
	})

	it("stops when the caller aborts", async () => {
		const controller = new AbortController()
		send.mockImplementationOnce(() => new Promise(() => {}))
		const pending = safeFetch("https://example.com/", { lookup, signal: controller.signal })
		controller.abort()
		expect((await refusal(pending)).code).toBe("aborted")
	})

	it("passes on the abort signal to the transport", async () => {
		send.mockImplementationOnce(async (request) => {
			expect(request.signal).toBeInstanceOf(AbortSignal)
			return reply(200)
		})
		await safeFetch("https://example.com/", { lookup })
	})

	it("reports a failed connection as a network error", async () => {
		send.mockRejectedValueOnce(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }))
		expect((await refusal(safeFetch("https://example.com/", { lookup }))).code).toBe("network_error")
	})
})

describe("safeFetch: the request", () => {
	const lookup = dns({ "example.com": PUBLIC })

	it("drops a caller's Host and framing headers", async () => {
		send.mockResolvedValueOnce(reply(200))
		await safeFetch("https://example.com/", {
			lookup,
			headers: [
				["Host", "169.254.169.254"],
				["Transfer-Encoding", "chunked"],
				["Accept", "text/html"]
			]
		})
		const headers = send.mock.calls[0][0].headers
		expect(headers.host).toBeUndefined()
		expect(headers["transfer-encoding"]).toBeUndefined()
		expect(headers.accept).toBe("text/html")
	})

	it("accepts a Headers object", async () => {
		send.mockResolvedValueOnce(reply(200))
		await safeFetch("https://example.com/", { lookup, headers: new Headers({ "X-A": "1" }) })
		expect(send.mock.calls[0][0].headers["x-a"]).toBe("1")
	})

	it.each([
		[{ headers: { "X-A": "1\r\nX-Injected: 2" } }],
		[{ headers: { "Bad Name": "1" } }],
		[{ method: "GET", body: "x" }],
		[{ method: "CONNECT" }],
		[{ method: "TRACE" }],
		[{ method: "G E T" }],
		[{ method: "POST", body: { not: "supported" } as any }]
	])("refuses %j", async (init) => {
		expect((await refusal(safeFetch("https://example.com/", { lookup, ...init }))).code).toBe("invalid_request")
		expect(send).not.toHaveBeenCalled()
	})

	it("sends a form body with its content type", async () => {
		send.mockResolvedValueOnce(reply(200))
		await safeFetch("https://example.com/", { lookup, method: "post", body: new URLSearchParams({ a: "1" }) })
		const request = send.mock.calls[0][0]
		expect(request.method).toBe("POST")
		expect(request.headers["content-type"]).toBe("application/x-www-form-urlencoded;charset=UTF-8")
		expect(request.headers["content-length"]).toBe("3")
	})

	it("answers HEAD and 204 with no body", async () => {
		send.mockResolvedValueOnce(reply(200, { "content-length": "10" }))
		expect((await safeFetch("https://example.com/", { lookup, method: "HEAD" })).body).toBeNull()
		send.mockResolvedValueOnce(reply(204))
		expect((await safeFetch("https://example.com/", { lookup })).status).toBe(204)
	})

	it("keeps repeated response headers", async () => {
		send.mockResolvedValueOnce(reply(200, { "set-cookie": ["a=1", "b=2"], "x-one": "1" }, "ok"))
		const response = await safeFetch("https://example.com/", { lookup })
		expect(response.headers.get("x-one")).toBe("1")
		expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"])
	})

	it("refuses a response with an impossible status", async () => {
		send.mockResolvedValueOnce(reply(999, {}, "x"))
		expect((await refusal(safeFetch("https://example.com/", { lookup }))).code).toBe("invalid_response")
	})
})
