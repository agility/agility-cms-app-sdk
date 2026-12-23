// @vitest-environment node
import { createServer, Server } from "node:http"
import { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// If the transport ever resolved the host name itself, this would make it fail.
vi.mock("node:dns", async (original) => {
	const actual: any = await original()
	const lookup = () => {
		throw new Error("the transport must not resolve host names")
	}
	return { ...actual, default: { ...actual, lookup }, lookup }
})

import { sendRequest } from "../../src/server/transport"

// A local server stands in for "the address that was checked". The host name in the URL is
// one that can't resolve (.invalid), so reaching the server proves the socket went to the
// pinned address and not to a fresh DNS answer.
let server: Server
let port: number
const seen: { host?: string; method?: string; body?: string }[] = []

beforeAll(async () => {
	server = createServer((req, res) => {
		let body = ""
		req.on("data", (chunk) => (body += chunk))
		req.on("end", () => {
			seen.push({ host: req.headers.host, method: req.method, body })
			res.setHeader("x-test", "1")
			res.end("pinned")
		})
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	port = (server.address() as AddressInfo).port
})

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

describe("sendRequest", () => {
	it("connects to the pinned address and sends the URL's host name", async () => {
		const controller = new AbortController()
		const response = await sendRequest({
			url: new URL(`http://public-name.invalid:${port}/path?q=1`),
			addresses: [{ address: "127.0.0.1", family: 4 }],
			method: "POST",
			headers: { "content-length": "5" },
			body: new TextEncoder().encode("hello"),
			signal: controller.signal
		})
		let text = ""
		for await (const chunk of response.stream) text += chunk
		expect(response.status).toBe(200)
		expect(response.headers["x-test"]).toBe("1")
		expect(text).toBe("pinned")
		expect(seen[seen.length - 1]).toEqual({ host: `public-name.invalid:${port}`, method: "POST", body: "hello" })
	})

	it("stops when aborted", async () => {
		const controller = new AbortController()
		controller.abort()
		await expect(
			sendRequest({
				url: new URL(`http://public-name.invalid:${port}/`),
				addresses: [{ address: "127.0.0.1", family: 4 }],
				method: "GET",
				headers: {},
				body: null,
				signal: controller.signal
			})
		).rejects.toThrow()
	})
})
