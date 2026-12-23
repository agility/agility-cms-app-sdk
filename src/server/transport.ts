/**
 * One HTTP request, connected only to addresses that were already checked.
 *
 * Node's http/https are used instead of fetch so the socket goes to the address the caller
 * checked: the host name is never resolved a second time, so a DNS answer that changes
 * between the check and the request (DNS rebinding) can't send it somewhere else. TLS still
 * verifies the certificate against the host name.
 *
 * SERVER ONLY. Internal to safeFetch.
 */

import * as http from "node:http"
import * as https from "node:https"

export interface PinnedAddress {
	address: string
	family: 4 | 6
}

export interface TransportRequest {
	url: URL
	/** The checked addresses for url.hostname. The socket connects only to these. */
	addresses: PinnedAddress[]
	method: string
	headers: Record<string, string>
	body: Uint8Array | null
	signal: AbortSignal
}

export interface TransportResponse {
	status: number
	statusText: string
	headers: http.IncomingHttpHeaders
	stream: http.IncomingMessage
}

export function sendRequest(request: TransportRequest): Promise<TransportResponse> {
	return new Promise((resolve, reject) => {
		const { url, addresses } = request
		const client = url.protocol === "https:" ? https : http
		const hostname = url.hostname.charAt(0) === "[" ? url.hostname.slice(1, -1) : url.hostname

		const pinnedLookup = (_name: string, options: any, callback?: any) => {
			const done = typeof options === "function" ? options : callback
			const all = typeof options === "object" && options !== null && options.all
			if (all) done(null, addresses.map(({ address, family }) => ({ address, family })))
			else done(null, addresses[0].address, addresses[0].family)
		}

		const req = client.request(
			{
				protocol: url.protocol,
				hostname,
				port: url.port || undefined,
				path: `${url.pathname}${url.search}`,
				method: request.method,
				headers: request.headers,
				agent: false,
				lookup: pinnedLookup as any,
				signal: request.signal
			},
			(res) => {
				resolve({ status: res.statusCode || 0, statusText: res.statusMessage || "", headers: res.headers, stream: res })
			}
		)
		req.on("error", reject)
		if (request.body && request.body.byteLength) req.end(Buffer.from(request.body))
		else req.end()
	})
}
