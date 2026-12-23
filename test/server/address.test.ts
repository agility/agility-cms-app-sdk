// @vitest-environment node
import { describe, expect, it } from "vitest"
import { isPublicAddress, parseIPv6 } from "../../src/server/address"

describe("isPublicAddress", () => {
	it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "192.0.3.1", "2606:4700:4700::1111", "2a00:1450:4001:80b::200e", "[2606:4700::1]"])(
		"accepts %s",
		(address) => {
			expect(isPublicAddress(address)).toBe(true)
		}
	)

	it.each([
		// IPv4: this network, private, shared, loopback, link-local / metadata, reserved, multicast, broadcast
		"0.0.0.0",
		"0.1.2.3",
		"10.0.0.1",
		"10.255.255.255",
		"100.64.0.1",
		"100.127.255.255",
		"127.0.0.1",
		"127.255.255.254",
		"169.254.169.254",
		"172.16.0.1",
		"172.31.255.255",
		"192.0.0.8",
		"192.0.2.1",
		"192.88.99.1",
		"192.168.1.1",
		"198.18.0.1",
		"198.19.255.255",
		"198.51.100.7",
		"203.0.113.9",
		"224.0.0.1",
		"239.255.255.250",
		"240.0.0.1",
		"255.255.255.255",
		// IPv6: unspecified, loopback, mapped and compatible IPv4, NAT64, unique-local, link-local, site-local, multicast
		"::",
		"::1",
		"[::1]",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:169.254.169.254",
		"::ffff:8.8.8.8",
		"::127.0.0.1",
		"0:0:0:0:0:ffff:a9fe:a9fe",
		"64:ff9b::a9fe:a9fe",
		"64:ff9b::8.8.8.8",
		"fc00::1",
		"fd12:3456::1",
		"fe80::1",
		"fe80::1%en0",
		"fec0::1",
		"ff02::1",
		// IPv6 inside 2000::/3 that is still special: Teredo, documentation, 6to4
		"2001::1",
		"2001:0:4136:e378::1",
		"2001:db8::1",
		"2002:7f00:1::",
		"2002:a9fe:a9fe::1",
		"3fff::1",
		// Not addresses, or not canonical
		"",
		"localhost",
		"example.com",
		"2130706433",
		"0x7f000001",
		"0177.0.0.1",
		"127.1",
		"127.0.0.1.",
		"01.2.3.4",
		"256.1.1.1",
		"1.2.3",
		" 8.8.8.8",
		"8.8.8.8 ",
		"1:2:3:4:5:6:7:8:9",
		"1::2::3",
		"[8.8.8.8]",
		"::ffff:999.0.0.1"
	])("refuses %j", (address) => {
		expect(isPublicAddress(address)).toBe(false)
	})

	it("refuses values that aren't strings", () => {
		expect(isPublicAddress(undefined as any)).toBe(false)
		expect(isPublicAddress(2130706433 as any)).toBe(false)
	})
})

describe("parseIPv6", () => {
	it("expands the forms the URL parser and DNS produce", () => {
		expect(parseIPv6("::1")).toEqual([0, 0, 0, 0, 0, 0, 0, 1])
		expect(parseIPv6("::ffff:127.0.0.1")).toEqual([0, 0, 0, 0, 0, 0xffff, 0x7f00, 1])
		expect(parseIPv6("1:2:3:4:5:6:1.2.3.4")).toEqual([1, 2, 3, 4, 5, 6, 0x102, 0x304])
		expect(parseIPv6("2606:4700::1111")).toEqual([0x2606, 0x4700, 0, 0, 0, 0, 0, 0x1111])
		expect(parseIPv6("1:2:3:4:5:6:7::")).toEqual([1, 2, 3, 4, 5, 6, 7, 0])
	})

	it.each([":1::", "1:::2", "1:2:3:4:5:6:7:8:1.2.3.4", "12345::", "g::1", "::1.2.3"])("refuses %s", (address) => {
		expect(parseIPv6(address)).toBeNull()
	})
})
