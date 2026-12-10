// 只做一件事：把 docs-pyflow/.env 里的键值灌进 process.env。
// 上游 hel 用 @melt-js/libs-core 的 package-env.cjs 干这事，pyflow 没有那个包，也不该为它引依赖。
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const envFile = resolve(here, '.env')

if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const matched = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (matched && !process.env[matched[1]]) {
      process.env[matched[1]] = matched[2]
    }
  }
}
