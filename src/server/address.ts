/**
 * Which IP addresses an app's server may connect to on a caller's behalf.
 *
 * Pure parsing, no Node modules, so it can be tested and reused anywhere.
 */

/** IPv4 ranges that are not public: private, loopback, link-local (cloud metadata), shared, reserved, multicast. */
const BLOCKED_V4: [number, number][] = [
	[0x00000000, 8], // 0.0.0.0/8 "this network"
	[0x0a000000, 8], // 10.0.0.0/8 private
	[0x64400000, 10], // 100.64.0.0/10 carrier-grade NAT
	[0x7f000000, 8], // 127.0.0.0/8 loopback
	[0xa9fe0000, 16], // 169.254.0.0/16 link-local, cloud metadata
	[0xac100000, 12], // 172.16.0.0/12 private
	[0xc0000000, 24], // 192.0.0.0/24 IETF protocol assignments
	[0xc0000200, 24], // 192.0.2.0/24 documentation
	[0xc0586300, 24], // 192.88.99.0/24 6to4 relay
	[0xc0a80000, 16], // 192.168.0.0/16 private
	[0xc6120000, 15], // 198.18.0.0/15 benchmarking
	[0xc6336400, 24], // 198.51.100.0/24 documentation
	[0xcb007100, 24], // 203.0.113.0/24 documentation
	[0xe0000000, 4], // 224.0.0.0/4 multicast
	[0xf0000000, 4] // 240.0.0.0/4 reserved, broadcast
]

/** Parses a dotted-quad IPv4 address (the canonical form only). */
export function parseIPv4(address: string): number | null {
	const parts = address.split(".")
	if (parts.length !== 4) return null
	let value = 0
	for (const part of parts) {
		if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null
		const octet = Number(part)
		if (octet > 255) return null
		value = value * 256 + octet
	}
	return value
}

/** Parses an IPv6 address into 8 groups of 16 bits. Zone IDs ("%eth0") are refused. */
export function parseIPv6(address: string): number[] | null {
	if (!address || address.indexOf("%") !== -1) return null

	let text = address.toLowerCase()
	const tail: number[] = []

	// An embedded IPv4 tail: "::ffff:127.0.0.1".
	const lastColon = text.lastIndexOf(":")
	if (lastColon !== -1 && text.indexOf(".", lastColon) !== -1) {
		const v4 = parseIPv4(text.slice(lastColon + 1))
		if (v4 === null) return null
		tail.push(Math.floor(v4 / 0x10000), v4 % 0x10000)
		// Keep a trailing "::"; drop a single trailing ":".
		const prefix = text.slice(0, lastColon + 1)
		text = prefix.slice(-2) === "::" ? prefix : prefix.slice(0, -1)
	}

	const halves = text.split("::")
	if (halves.length > 2) return null

	const parseGroups = (part: string): number[] | null => {
		if (part === "") return []
		const groups = part.split(":")
		const out: number[] = []
		for (const group of groups) {
			if (!/^[0-9a-f]{1,4}$/.test(group)) return null
			out.push(parseInt(group, 16))
		}
		return out
	}

	const head = parseGroups(halves[0])
	if (head === null) return null
	const wanted = 8 - tail.length

	if (halves.length === 1) {
		if (head.length !== wanted) return null
		return head.concat(tail)
	}

	const rest = parseGroups(halves[1])
	if (rest === null) return null
	const missing = wanted - head.length - rest.length
	if (missing < 1) return null
	const zeros: number[] = []
	for (let i = 0; i < missing; i++) zeros.push(0)
	return head.concat(zeros, rest, tail)
}

function inV4Range(value: number, [network, prefix]: [number, number]): boolean {
	const size = Math.pow(2, 32 - prefix)
	return Math.floor(value / size) === Math.floor(network / size)
}

function inV6Prefix(groups: number[], prefixGroups: number[], prefix: number): boolean {
	let bits = prefix
	for (let i = 0; i < 8 && bits > 0; i++) {
		const take = Math.min(16, bits)
		const mask = (0xffff << (16 - take)) & 0xffff
		if ((groups[i] & mask) !== ((prefixGroups[i] ?? 0) & mask)) return false
		bits -= take
	}
	return true
}

/** IPv6 prefixes inside 2000::/3 that are still not public. */
const BLOCKED_V6: [number[], number][] = [
	[[0x2001, 0x0000], 23], // IETF protocol assignments, Teredo
	[[0x2001, 0x0db8], 32], // documentation
	[[0x2002], 16], // 6to4, which embeds an IPv4 address
	[[0x3fff, 0x0000], 20] // documentation (RFC 9637)
]

/**
 * True only for a public unicast IP address, given in canonical form (as the URL parser and
 * DNS return them). Private, loopback, link-local, metadata, shared, documentation, multicast
 * and reserved addresses are refused, in IPv4 and IPv6. In IPv6 only global unicast
 * (2000::/3) is accepted, so IPv4-mapped (::ffff:0:0/96), NAT64 (64:ff9b::/96), unique-local
 * (fc00::/7) and link-local (fe80::/10) addresses are refused whatever IPv4 address they carry.
 * Anything that isn't an IP address returns false.
 */
export function isPublicAddress(address: string): boolean {
	if (typeof address !== "string") return false
	const bracketed = address.charAt(0) === "[" && address.charAt(address.length - 1) === "]"
	const host = bracketed ? address.slice(1, -1) : address

	const v4 = bracketed ? null : parseIPv4(host)
	if (v4 !== null) return !BLOCKED_V4.some((range) => inV4Range(v4, range))

	const v6 = parseIPv6(host)
	if (v6 === null) return false
	if (!inV6Prefix(v6, [0x2000], 3)) return false
	return !BLOCKED_V6.some(([prefixGroups, prefix]) => inV6Prefix(v6, prefixGroups, prefix))
}

/** True for a URL host that is an IP literal (IPv4, or IPv6 in brackets). */
export function isIPLiteral(hostname: string): boolean {
	if (parseIPv4(hostname) !== null) return true
	return hostname.charAt(0) === "[" && hostname.charAt(hostname.length - 1) === "]" && parseIPv6(hostname.slice(1, -1)) !== null
}
