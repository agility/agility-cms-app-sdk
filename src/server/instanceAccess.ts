/**
 * The instance access check for an app's own server.
 *
 * The app's iframe sends the signed-in user's Management API token and the instance guid.
 * Before the server reads or writes anything for that instance it asks the Management API,
 * with that token, for something only members of the instance can see. A valid Agility
 * login alone is never enough, and the Management API host is worked out from the guid
 * here, never taken from the request.
 *
 * SERVER ONLY. Uses only web-standard globals (fetch, AbortController, Response).
 */

/** The Management API host for each guid suffix. Any other suffix is refused. */
export const MANAGEMENT_API_HOSTS: Readonly<Record<string, string>> = Object.freeze({
	d: "mgmt-dev.aglty.io",
	u: "mgmt.aglty.io",
	us2: "mgmt-usa2.aglty.io",
	c: "mgmt-ca.aglty.io",
	e: "mgmt-eu.aglty.io",
	a: "mgmt-aus.aglty.io"
})

/** The header the iframe sends the instance guid in. */
export const INSTANCE_GUID_HEADER = "x-agility-guid"

const DEFAULT_TIMEOUT_MS = 10000

/** "<id>-<region>": letters and digits, one dash, a known region suffix. */
const GUID_PATTERN = /^([a-z0-9]{1,36})-([a-z0-9]{1,3})$/

/** RFC 6750 b64token: what a bearer token may contain. No spaces, no line breaks. */
const TOKEN_PATTERN = /^[A-Za-z0-9\-._~+/]+=*$/
const MAX_TOKEN_LENGTH = 8192

export interface InstanceAccessGranted {
	ok: true
	/** The guid, in canonical (lower-case) form. Use this one from here on, including in storage keys. */
	guid: string
	/** The Management API host for this instance, e.g. "mgmt-ca.aglty.io". */
	host: string
	/** `https://<host>`, ready for the Management SDK's `options.baseUrl`. */
	baseUrl: string
}

export interface InstanceAccessDenied {
	ok: false
	/**
	 * 400: the guid or token is missing or malformed.
	 * 401: the Management API did not accept the token.
	 * 403: the token is valid but does not open this instance.
	 * 502: the instance could not be checked (timeout, network error, unexpected answer). Fail closed.
	 */
	status: 400 | 401 | 403 | 502
	/** A short reason that is safe to send back to the caller. Never contains the token. */
	reason: string
}

export type InstanceAccessResult = InstanceAccessGranted | InstanceAccessDenied

export interface VerifyInstanceAccessOptions {
	/** The instance guid, as the iframe got it from the SDK (`instance.guid`). */
	guid: unknown
	/** The user's Management API token, without the "Bearer " prefix. */
	token: unknown
	/** A fetch to use instead of the global one (tests, instrumentation). */
	fetch?: typeof fetch
	/** How long to wait for the Management API, in milliseconds. Default 10000. */
	timeoutMs?: number
	/** Aborts the check; an aborted check is denied with 502. */
	signal?: AbortSignal
}

function deny(status: InstanceAccessDenied["status"], reason: string): InstanceAccessDenied {
	return { ok: false, status, reason }
}

/**
 * The canonical form of a guid, or null if it isn't a well-formed guid with a known region
 * suffix. Upper case is accepted and lowered; whitespace, extra dashes, path characters and
 * encodings are refused.
 */
export function normalizeInstanceGuid(guid: unknown): string | null {
	if (typeof guid !== "string" || guid.length > 40) return null
	const lower = guid.toLowerCase()
	const match = GUID_PATTERN.exec(lower)
	if (!match || !Object.prototype.hasOwnProperty.call(MANAGEMENT_API_HOSTS, match[2])) return null
	return lower
}

/**
 * The Management API host for a guid, from its suffix: `-d` dev, `-u` US, `-us2` US 2,
 * `-c` Canada, `-e` Europe, `-a` Australia. Null for anything else; never a default.
 */
export function managementApiHostForGuid(guid: unknown): string | null {
	const canonical = normalizeInstanceGuid(guid)
	if (!canonical) return null
	return MANAGEMENT_API_HOSTS[canonical.slice(canonical.lastIndexOf("-") + 1)]
}

/**
 * Checks that the token opens the instance: `GET https://<host>/api/v1/instance/<guid>/locales`
 * with the token, where the host comes from the guid. Only a 2xx answer grants access.
 *
 * Never throws. Fails closed: a timeout, network error, redirect or any unexpected answer is
 * denied. Proves membership of the instance, not a role: check permissions yourself for
 * admin-only actions. Nothing is cached and nothing is logged.
 */
export async function verifyInstanceAccess(options: VerifyInstanceAccessOptions): Promise<InstanceAccessResult> {
	try {
		const { guid, token } = options || ({} as VerifyInstanceAccessOptions)

		if (guid === undefined || guid === null || guid === "") return deny(400, "Missing instance guid.")
		if (token === undefined || token === null || token === "") return deny(400, "Missing token.")

		const canonical = normalizeInstanceGuid(guid)
		if (!canonical) return deny(400, "Invalid instance guid.")
		if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.test(token)) {
			return deny(400, "Invalid token.")
		}

		const host = managementApiHostForGuid(canonical) as string
		const fetchImpl = options.fetch || (typeof fetch === "function" ? fetch : undefined)
		if (!fetchImpl) return deny(502, "The instance could not be checked.")

		const timeoutMs =
			typeof options.timeoutMs === "number" && options.timeoutMs > 0 ? Math.min(options.timeoutMs, 2147483647) : DEFAULT_TIMEOUT_MS
		const controller = new AbortController()
		const timer = setTimeout(() => controller.abort(), timeoutMs)
		const onAbort = () => controller.abort()
		if (options.signal) {
			if (options.signal.aborted) controller.abort()
			else options.signal.addEventListener("abort", onAbort)
		}

		let status: number
		try {
			const response = await Promise.race([
				fetchImpl(`https://${host}/api/v1/instance/${canonical}/locales`, {
					method: "GET",
					headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
					redirect: "manual",
					cache: "no-store",
					signal: controller.signal
				}),
				// A fetch that ignores the signal still can't hold the check open.
				new Promise<never>((_, reject) => {
					controller.signal.addEventListener("abort", () => reject(new Error("aborted")))
					if (controller.signal.aborted) reject(new Error("aborted"))
				})
			])
			status = response.status
			try {
				await response.body?.cancel()
			} catch {
				// The answer is already known.
			}
		} catch {
			return deny(502, "The instance could not be checked.")
		} finally {
			clearTimeout(timer)
			options.signal?.removeEventListener("abort", onAbort)
		}

		if (status >= 200 && status < 300) {
			return { ok: true, guid: canonical, host, baseUrl: `https://${host}` }
		}
		if (status === 401) return deny(401, "The token is not valid.")
		if (status === 403 || status === 404) return deny(403, "The token does not open this instance.")
		return deny(502, "The instance could not be checked.")
	} catch {
		return deny(502, "The instance could not be checked.")
	}
}

/** A standard Request, or a Node / Next.js pages-router request with a plain headers object. */
export type RequestLike =
	| { headers: { get(name: string): string | null } }
	| { headers: Record<string, string | string[] | undefined> }

function readHeader(request: RequestLike, name: string): string | null {
	const headers = request && (request as any).headers
	if (!headers) return null
	if (typeof headers.get === "function") {
		const value = headers.get(name)
		return typeof value === "string" ? value : null
	}
	const value = headers[name] ?? headers[name.toLowerCase()]
	// A repeated header is ambiguous, so it counts as missing.
	return typeof value === "string" ? value : null
}

export interface AccessCredentials {
	guid: string | null
	token: string | null
}

/**
 * Reads the token from `Authorization: Bearer <token>` and the guid from the `X-Agility-Guid`
 * header. Headers only: never the query string (it ends up in logs) and never the body. If
 * the guid is in your route's path instead, pass it to `verifyInstanceAccess` yourself.
 * Values are returned as sent (only surrounding spaces trimmed); `verifyInstanceAccess`
 * validates them.
 */
export function readAccessCredentials(request: RequestLike): AccessCredentials {
	const authorization = readHeader(request, "authorization")
	const match = authorization ? /^Bearer[ ]+(.+)$/i.exec(authorization.trim()) : null
	const guid = readHeader(request, INSTANCE_GUID_HEADER)
	return {
		token: match ? match[1] : null,
		guid: guid !== null && guid.trim() !== "" ? guid.trim() : null
	}
}

/**
 * `readAccessCredentials` then `verifyInstanceAccess`. Pass `guid` to take it from somewhere
 * other than the header (a route parameter, say); the token always comes from the header.
 */
export function verifyRequestAccess(
	request: RequestLike,
	options: Omit<VerifyInstanceAccessOptions, "guid" | "token"> & { guid?: string } = {}
): Promise<InstanceAccessResult> {
	const credentials = readAccessCredentials(request)
	return verifyInstanceAccess({
		...options,
		token: credentials.token,
		guid: options.guid !== undefined ? options.guid : credentials.guid
	})
}

/**
 * The JSON answer for a denied check: `{ error: reason }` with the right status,
 * `Cache-Control: no-store`, and `WWW-Authenticate: Bearer` on a 401.
 */
export function accessDeniedResponse(denied: InstanceAccessDenied): Response {
	const headers: Record<string, string> = {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "private, no-store"
	}
	if (denied.status === 401) headers["WWW-Authenticate"] = 'Bearer error="invalid_token"'
	return new Response(JSON.stringify({ error: denied.reason }), { status: denied.status, headers })
}
