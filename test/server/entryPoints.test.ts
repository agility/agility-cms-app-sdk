// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import * as serverApi from "../../src/server/index"

const SRC = join(__dirname, "../../src")

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name)
		if (statSync(path).isDirectory()) return sourceFiles(path)
		return /\.tsx?$/.test(name) ? [path] : []
	})
}

function imports(file: string): string[] {
	const text = readFileSync(file, "utf8")
	const found: string[] = []
	const pattern = /(?:import|export)[^"']*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|require\(\s*["']([^"']+)["']\s*\)/g
	let match: RegExpExecArray | null
	while ((match = pattern.exec(text))) found.push(match[1] || match[2] || match[3])
	return found
}

const serverFiles = sourceFiles(join(SRC, "server"))
const browserFiles = sourceFiles(SRC).filter((file) => !file.startsWith(join(SRC, "server")))

describe("entry points stay apart", () => {
	it.each(serverFiles.map((file) => [relative(SRC, file), file]))("%s imports only server files and Node built-ins", (_name, file) => {
		for (const specifier of imports(file)) {
			expect(specifier.startsWith("./") || specifier.startsWith("node:"), specifier).toBe(true)
		}
	})

	it.each(browserFiles.map((file) => [relative(SRC, file), file]))("%s imports nothing from the server entry or Node", (_name, file) => {
		for (const specifier of imports(file)) {
			expect(/(^|\/)server(\/|$)/.test(specifier), specifier).toBe(false)
			expect(specifier.startsWith("node:"), specifier).toBe(false)
			expect(["fs", "net", "dns", "http", "https", "zlib", "dns/promises"].indexOf(specifier), specifier).toBe(-1)
		}
	})

	it("exports the server API", () => {
		expect(Object.keys(serverApi).sort()).toEqual(
			[
				"INSTANCE_GUID_HEADER",
				"MANAGEMENT_API_HOSTS",
				"SafeFetchError",
				"accessDeniedResponse",
				"isPublicAddress",
				"managementApiHostForGuid",
				"normalizeInstanceGuid",
				"readAccessCredentials",
				"safeFetch",
				"verifyInstanceAccess",
				"verifyRequestAccess"
			].sort()
		)
	})
})
