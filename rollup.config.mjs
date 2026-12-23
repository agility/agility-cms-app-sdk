import resolve from "@rollup/plugin-node-resolve"
import commonjs from "@rollup/plugin-commonjs"
import typescript from "@rollup/plugin-typescript"
import { terser } from "rollup-plugin-terser"
import external from "rollup-plugin-peer-deps-external"
import dts from "rollup-plugin-dts"

export default [
    {
        input: "src/index.ts",
        output: [
            {
                file: "dist/cjs/index.js",
                format: "cjs",
                sourcemap: true,
                name: "agility-app-sdk",
            },
            {
                file: "dist/esm/index.js",
                format: "esm",
                sourcemap: true,
            },
        ],
        plugins: [
            external(),
            resolve(),
            commonjs(),
            typescript({ tsconfig: "./tsconfig.json" }),
            terser({ compress: true }),
        ],
        external: ["react", "react-dom"]
    },
    {
        input: "dist/esm/types/index.d.ts",
        output: [{ file: "dist/index.d.ts", format: "esm" }],
        plugins: [dts()],
        external: ["react", "react-dom"]
    },
    // @agility/app-sdk/server: Node.js only, nothing from React or the browser entry.
    {
        input: "src/server/index.ts",
        output: [
            {
                file: "dist/cjs/server.js",
                format: "cjs",
                sourcemap: true,
            },
            {
                file: "dist/esm/server.mjs",
                format: "esm",
                sourcemap: true,
            },
        ],
        plugins: [
            typescript({ tsconfig: "./tsconfig.server.json" }),
            terser({ compress: true }),
        ],
        external: [/^node:/]
    },
    {
        input: "dist/esm/types/server/index.d.ts",
        output: [
            { file: "dist/server.d.ts", format: "esm" },
            { file: "dist/server.d.mts", format: "esm" },
        ],
        plugins: [dts()],
        external: [/^node:/]
    },
]

