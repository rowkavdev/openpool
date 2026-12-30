import {defineConfig,globalIgnores} from "eslint/config"
import web from "eslint-config-next/core-web-vitals"
import ts from "eslint-config-next/typescript"
export default defineConfig([...web,...ts,globalIgnores(["public/**","generated/**","test-results/**","playwright-report/**"]),{
  // The self-contained tools currently need document navigation to tear down their event handlers.
  rules:{"@next/next/no-html-link-for-pages":"off"}
}])
