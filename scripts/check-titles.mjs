import { readFile } from "node:fs/promises"

// A setting's title is written in three places: plugin.json, whose titles `/config` shows; hooks/titles.ts, for
// replies to name a setting by; and the README's list of settings. Fails where one says another than plugin.json.
const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8")
const { userConfig } = JSON.parse(await read(".claude-plugin/plugin.json"))
const named = [...(await read("hooks/titles.ts")).matchAll(/^ {2}(\w+): "(.+)",$/gm)]
const readme = await read("README.md")

const problems = named.length === 0 ? ["hooks/titles.ts: no title found"] : []
for (const [, key, title] of named) {
  if (userConfig[key]?.title !== title) problems.push(`hooks/titles.ts: ${key} is "${title}", but plugin.json says "${userConfig[key]?.title}"`)
}
for (const [key, { title }] of Object.entries(userConfig)) {
  const row = `| ${title}（\`${key}\`） |`
  if (!readme.includes(row)) problems.push(`README.md: the list of settings has no row starting ${row}`)
}
if (problems.length > 0) {
  console.error(problems.join("\n"))
  process.exitCode = 1
}
