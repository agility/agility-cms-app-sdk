/**
 * Fetching a URL the app's server didn't choose: a preview URL, an image URL, a sitemap, a
 * webhook target. Without checks, a caller could make the server request internal addresses
 * (cloud metadata, databases, admin consoles) or use it as an open proxy.
 *
 * Every hop is checked before it is requested: http(s) only, no credentials in the URL, no
 * `localhost` names, and every address the host resolves to must be public. Redirects are
 * followed here, one at a time, with the same check on each. The socket connects only to
 * the addresses that were checked (see transport.ts), so a changing DNS answer can't
 * redirect it. Time and size are capped.
 *
 * SERVER ONLY (Node.js runtime).
 */

import { lookup as dnsLookup } from "node:dns/promises"
import type { IncomingHttpHeaders, IncomingMessage } from "node:http"
import * as zlib from "node:zlib"
import { isIPLiteral, isPublicAddress, parseIPv4 } from "./address"
import { PinnedAddress, sendRequest } from "./transport"

export type SafeFetchErrorCode =
	| "invalid_url"
	| "unsupported_scheme"
	| "credentials_in_url"
	| "blocked_host"
	| "blocked_port"
	| "dns_failed"
	| "invalid_request"
	| "too_many_redirects"
	| "too_large"
	| "timeout"
	| "aborted"
	| "network_error"
	| "invalid_response"

/** Thrown by safeFetch when it refuses or can't complete a request. The message is safe to log; it holds no URL. */
export class SafeFetchError extends Error {
	readonly code: SafeFetchErrorCode
	constructor(code: SafeFetchErrorCode, message: string) {
		super(message)
		this.name = "SafeFetchError"
		this.code = code
		Object.setPrototypeOf(this, SafeFetchError.prototype)
	}
}

/** Resolves a host name to every address it has. Defaults to the system resolver. */
export type LookupFunction = (hostname: string) => Promise<{ address: string; family: number }[]>

export interface SafeFetchInit {
	/** Default "GET". */
	method?: string
	headers?: Record<string, string> | [string, string][] | { forEach(callback: (value: string, name: string) => void): void }
	body?: string | Uint8Array | ArrayBuffer | URLSearchParams | null
	/** Aborts the whole request, redirects included. */
	signal?: AbortSignal
	/** Time for the whole request: every hop and the body. Default 10000 ms. */
	timeoutMs?: number
	/** Largest body accepted, after decompression. Default 10 MiB. */
	maxBytes?: number
	/** Redirects to follow; each is checked like the first URL. Default 5, at most 20. 0 refuses any redirect. */
	maxRedirects?: number
	/** Replaces the system DNS resolver. Its answers are checked the same way. */
	lookup?: LookupFunction
}

const DEFAULT_TIMEOUT_MS = 10000
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024
const DEFAULT_MAX_REDIRECTS = 5
const MAX_REDIRECTS = 20
/** setTimeout's largest delay; a longer one fires at once. */
const MAX_TIMEOUT_MS = 2147483647
/** The ports fetch refuses (WHATWG Fetch "bad port"), so other protocols can't be spoken to. */
const BAD_PORTS = [
	1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113,
	115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556,
	563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667,
	6668, 6669, 6679, 6697, 10080
]
const REDIRECT_STATUSES = [301, 302, 303, 307, 308]
const NULL_BODY_STATUSES = [101, 103, 204, 205, 304]
/** Request headers the caller may not set: the transport sets them, or they'd change where the request goes. */
const DROPPED_REQUEST_HEADERS = ["host", "content-length", "transfer-encoding", "connection", "keep-alive", "upgrade", "te", "trailer"]
/** Request headers that never follow a redirect to a different origin. */
const CREDENTIAL_HEADERS = ["authorization", "cookie", "proxy-authorization"]

const defaultLookup: LookupFunction = (hostname) => dnsLookup(hostname, { all: true, verbatim: true })

/** The checks that need no DNS: scheme, credentials, local names, literal addresses. */
function checkUrl(value: string | URL): URL {
	let url: URL
	try {
		url = new URL(String(value))
	} catch {
		throw new SafeFetchError("invalid_url", "Invalid URL.")
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") {
		throw new SafeFetchError("unsupported_scheme", "Only http and https URLs are allowed.")
	}
	if (url.username || url.password) throw new SafeFetchError("credentials_in_url", "URLs with credentials are not allowed.")
	if (url.port && BAD_PORTS.indexOf(Number(url.port)) !== -1) throw new SafeFetchError("blocked_port", "That port is not allowed.")

	const name = url.hostname.toLowerCase().replace(/\.+$/, "")
	if (!name) throw new SafeFetchError("invalid_url", "Invalid URL.")
	if (name === "localhost" || /\.localhost$/.test(name)) throw new SafeFetchError("blocked_host", "The URL is not on a public host.")
	if (isIPLiteral(url.hostname) && !isPublicAddress(url.hostname)) {
		throw new SafeFetchError("blocked_host", "The URL is not on a public host.")
	}
	return url
}

/** Every address the host has, refused unless all of them are public. */
async function resolvePublic(url: URL, lookup: LookupFunction): Promise<PinnedAddress[]> {
	if (isIPLiteral(url.hostname)) {
		const address = url.hostname.charAt(0) === "[" ? url.hostname.slice(1, -1) : url.hostname
		return [{ address, family: parseIPv4(address) !== null ? 4 : 6 }]
	}

	let answers: { address: string; family: number }[]
	try {
		answers = await lookup(url.hostname)
	} catch {
		throw new SafeFetchError("dns_failed", "The host name could not be resolved.")
	}
	if (!Array.isArray(answers) || !answers.length) throw new SafeFetchError("dns_failed", "The host name could not be resolved.")

	const addresses: PinnedAddress[] = []
	for (const answer of answers) {
		const address = answer && typeof answer.address === "string" ? answer.address : ""
		// One private address is enough to refuse: the connection could pick any of them.
		if (!isPublicAddress(address)) throw new SafeFetchError("blocked_host", "The URL is not on a public host.")
		addresses.push({ address, family: parseIPv4(address) !== null ? 4 : 6 })
	}
	return addresses
}

function normalizeHeaders(headers: SafeFetchInit["headers"]): Record<string, string> {
	const out: Record<string, string> = {}
	const add = (name: string, value: string) => {
		const key = String(name).toLowerCase()
		const text = String(value)
		if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/.test(key) || /[\r\n\0]/.test(text)) {
			throw new SafeFetchError("invalid_request", "Invalid request header.")
		}
		if (DROPPED_REQUEST_HEADERS.indexOf(key) === -1) out[key] = text
	}
	if (!headers) return out
	if (Array.isArray(headers)) headers.forEach(([name, value]) => add(name, value))
	else if (typeof (headers as any).forEach === "function" && typeof (headers as any).get === "function") {
		;(headers as any).forEach((value: string, name: string) => add(name, value))
	} else Object.keys(headers).forEach((name) => add(name, (headers as Record<string, string>)[name]))
	return out
}

function encodeBody(body: SafeFetchInit["body"], headers: Record<string, string>): Uint8Array | null {
	if (body === undefined || body === null) return null
	if (typeof body === "string") return new TextEncoder().encode(body)
	if (body instanceof URLSearchParams) {
		if (!headers["content-type"]) headers["content-type"] = "application/x-www-form-urlencoded;charset=UTF-8"
		return new TextEncoder().encode(body.toString())
	}
	if (body instanceof Uint8Array) return body
	if (body instanceof ArrayBuffer) return new Uint8Array(body)
	throw new SafeFetchError("invalid_request", "Unsupported request body.")
}

function decoderFor(encoding: string): NodeJS.ReadWriteStream | null | undefined {
	switch (encoding) {
		case "":
		case "identity":
			return null
		case "gzip":
		case "x-gzip":
			return zlib.createGunzip()
		case "deflate":
			return zlib.createInflate()
		case "br":
			return zlib.createBrotliDecompress()
		default:
			return undefined // unknown: pass the bytes through as they are
	}
}

function readBody(stream: IncomingMessage, decoder: NodeJS.ReadWriteStream | null, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = []
		let size = 0
		let settled = false

		const finish = (error: Error | null) => {
			if (settled) return
			settled = true
			signal.removeEventListener("abort", onAbort)
			if (error) {
				stream.destroy()
				;(decoder as any)?.destroy?.()
				reject(error)
			} else resolve(new Uint8Array(Buffer.concat(chunks)))
		}
		const onAbort = () => finish(abortError(signal))
		if (signal.aborted) return onAbort()
		signal.addEventListener("abort", onAbort)

		// Compressed bytes count too: a stream that decodes to nothing must not run forever.
		let raw = 0
		if (decoder) {
			stream.on("data", (chunk: Buffer) => {
				raw += chunk.length
				if (raw > maxBytes + 65536) finish(new SafeFetchError("too_large", "The response is too large."))
			})
		}
		const source: NodeJS.ReadableStream = decoder ? stream.pipe(decoder as any) : stream
		source.on("data", (chunk: Buffer) => {
			size += chunk.length
			if (size > maxBytes) return finish(new SafeFetchError("too_large", "The response is too large."))
			chunks.push(chunk)
		})
		source.on("end", () => finish(null))
		source.on("error", () => finish(new SafeFetchError("network_error", "The response could not be read.")))
		stream.on("error", () => finish(new SafeFetchError("network_error", "The response could not be read.")))
		stream.on("close", () => {
			if (!stream.complete) finish(new SafeFetchError("network_error", "The connection closed early."))
		})
	})
}

function abortError(signal: AbortSignal): SafeFetchError {
	return signal.reason === "timeout"
		? new SafeFetchError("timeout", "The request timed out.")
		: new SafeFetchError("aborted", "The request was aborted.")
}

function toResponseHeaders(source: IncomingHttpHeaders, decoded: boolean): [string, string][] {
	const out: [string, string][] = []
	for (const name of Object.keys(source)) {
		if (decoded && (name === "content-encoding" || name === "content-length")) continue
		const value = source[name]
		if (Array.isArray(value)) value.forEach((item) => out.push([name, item]))
		else if (value !== undefined) out.push([name, String(value)])
	}
	return out
}

/**
 * fetch, for URLs the caller chose. Answers with a standard Response (its `url` is the final
 * URL, after redirects), whatever the status. Throws SafeFetchError when it refuses a URL,
 * a redirect, the size or the time.
 */
export async function safeFetch(input: string | URL, options?: SafeFetchInit | null): Promise<Response> {
	const init: SafeFetchInit = options || {}
	const timeoutMs =
		typeof init.timeoutMs === "number" && init.timeoutMs > 0 ? Math.min(init.timeoutMs, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS
	const maxBytes = typeof init.maxBytes === "number" && init.maxBytes >= 0 ? init.maxBytes : DEFAULT_MAX_BYTES
	const maxRedirects = typeof init.maxRedirects === "number" && init.maxRedirects >= 0 ? Math.min(Math.floor(init.maxRedirects), MAX_REDIRECTS) : DEFAULT_MAX_REDIRECTS
	const lookup = init.lookup || defaultLookup

	let method = (init.method || "GET").toUpperCase()
	if (!/^[A-Z]+$/.test(method) || method === "CONNECT" || method === "TRACE") {
		throw new SafeFetchError("invalid_request", "Unsupported method.")
	}
	const headers = normalizeHeaders(init.headers)
	let body = encodeBody(init.body, headers)
	if (body && (method === "GET" || method === "HEAD")) throw new SafeFetchError("invalid_request", "GET and HEAD requests can't have a body.")
	if (!headers["accept-encoding"]) headers["accept-encoding"] = "gzip, deflate, br"
	if (!headers["user-agent"]) headers["user-agent"] = "agility-app-sdk"

	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort("timeout"), timeoutMs)
	const onAbort = () => controller.abort("aborted")
	if (init.signal) {
		if (init.signal.aborted) controller.abort("aborted")
		else init.signal.addEventListener("abort", onAbort)
	}
	const signal = controller.signal

	const untilAborted = <T>(promise: Promise<T>): Promise<T> =>
		new Promise<T>((resolve, reject) => {
			if (signal.aborted) return reject(abortError(signal))
			const onStop = () => reject(abortError(signal))
			signal.addEventListener("abort", onStop)
			promise.then(
				(value) => {
					signal.removeEventListener("abort", onStop)
					resolve(value)
				},
				(error) => {
					signal.removeEventListener("abort", onStop)
					reject(error)
				}
			)
		})

	try {
		let url = checkUrl(input)

		for (let hop = 0; ; hop++) {
			const addresses = await untilAborted(resolvePublic(url, lookup))

			const requestHeaders: Record<string, string> = { ...headers }
			if (body) requestHeaders["content-length"] = String(body.byteLength)

			let response
			try {
				response = await untilAborted(sendRequest({ url, addresses, method, headers: requestHeaders, body, signal }))
			} catch (error) {
				if (error instanceof SafeFetchError) throw error
				if (signal.aborted) throw abortError(signal)
				throw new SafeFetchError("network_error", "The request failed.")
			}

			const location = response.headers.location
			if (REDIRECT_STATUSES.indexOf(response.status) !== -1 && typeof location === "string" && location) {
				response.stream.destroy()
				if (hop >= maxRedirects) throw new SafeFetchError("too_many_redirects", "Too many redirects.")

				let next: URL
				try {
					next = new URL(location, url)
				} catch {
					throw new SafeFetchError("invalid_url", "Invalid redirect.")
				}
				next = checkUrl(next)

				// As fetch does: 303, and 301/302 after POST, become a GET without a body.
				if (response.status === 303 ? method !== "HEAD" : (response.status === 301 || response.status === 302) && method === "POST") {
					method = "GET"
					body = null
					delete headers["content-type"]
				}
				if (next.origin !== url.origin) CREDENTIAL_HEADERS.forEach((name) => delete headers[name])
				url = next
				continue
			}

			const nullBody = method === "HEAD" || NULL_BODY_STATUSES.indexOf(response.status) !== -1
			const encoding = String(response.headers["content-encoding"] || "").trim().toLowerCase()
			const decoder = nullBody ? null : decoderFor(encoding)
			const declared = Number(response.headers["content-length"])
			if (!nullBody && !decoder && declared > maxBytes) {
				response.stream.destroy()
				throw new SafeFetchError("too_large", "The response is too large.")
			}

			let bytes: Uint8Array | null = null
			if (nullBody) response.stream.destroy()
			else bytes = await readBody(response.stream, decoder || null, maxBytes, signal)

			let result: Response
			try {
				result = new Response(bytes as any, {
					status: response.status,
					statusText: response.statusText,
					headers: toResponseHeaders(response.headers, !!decoder)
				})
			} catch {
				throw new SafeFetchError("invalid_response", "The server sent an invalid response.")
			}
			Object.defineProperty(result, "url", { value: url.toString() })
			Object.defineProperty(result, "redirected", { value: hop > 0 })
			return result
		}
	} finally {
		clearTimeout(timer)
		init.signal?.removeEventListener("abort", onAbort)
	}
}
