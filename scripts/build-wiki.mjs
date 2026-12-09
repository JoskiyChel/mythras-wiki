import { spawnSync } from "node:child_process"
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument, stringify } from "yaml"

const root = fileURLToPath(new URL("../", import.meta.url))
const source = join(root, "content")
const resolvedWorkDirectory = await realpath(tmpdir())
const staging = await mkdtemp(join(resolvedWorkDirectory, "wiki-content-"))
const media = new Set([".avif", ".gif", ".jpeg", ".jpg", ".pdf", ".png", ".svg", ".webp"])
const changes = { pages: 0, folderNotes: 0, assets: 0 }

function withPermalink(markdown, folder) {
  const permalink = `${folder.split(sep).join("/")}/index`
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)^---[ \t]*\r?$/m)
  if (!frontmatter || frontmatter.index !== 0) {
    return `---\n${stringify({ permalink })}---\n\n${markdown}`
  }
  const metadata = parseDocument(frontmatter[1])
  if (metadata.errors.length > 0) throw metadata.errors[0]
  metadata.set("permalink", permalink)
  return `---\n${metadata.toString()}---${markdown.slice(frontmatter[0].length)}`
}

async function prepare(folder = "") {
  const entries = await readdir(join(source, folder), { withFileTypes: true })
  const names = new Set(entries.map((entry) => entry.name.toLowerCase()))
  await mkdir(join(staging, folder), { recursive: true })
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      await prepare(path)
      continue
    }
    if (!entry.isFile()) continue
    const extension = extname(entry.name).toLowerCase()
    if (extension === ".md") {
      const markdown = (await readFile(join(source, path), "utf8"))
        .replace(/^\uFEFF/, "")
        .replace(/(\[\[)Тест\/Core rules\//g, "$1")
      if (/^[ \t]*(?:>[ \t]*)*`{3,}dataview(?:js)?[ \t]*\r?$/im.test(markdown)) {
        throw new Error(`Dataview was not compiled in ${path}. Re-export the note from Quartz Syncer.`)
      }
      const isFolderNote =
        folder !== "" &&
        entry.name === `${basename(folder)}.md` &&
        !names.has("index.md")
      await writeFile(join(staging, path), isFolderNote ? withPermalink(markdown, folder) : markdown)
      changes.pages++
      if (isFolderNote) changes.folderNotes++
    } else if (media.has(extension)) {
      await cp(join(source, path), join(staging, path))
      changes.assets++
    }
  }
}

try {
  await readFile(join(source, "index.md"))
  await prepare()
  console.log(`Prepared ${changes.pages} pages, ${changes.folderNotes} folder notes, ${changes.assets} media files.`)
  const build = spawnSync(process.execPath, ["quartz/bootstrap-cli.mjs", "build", "-d", staging], {
    cwd: root,
    stdio: "inherit",
  })
  if (build.error) throw build.error
  await readFile(join(root, "public", "index.html"))
  process.exitCode = build.status ?? 1
} finally {
  const target = await realpath(staging)
  const child = relative(resolvedWorkDirectory, target)
  if (dirname(target) === resolvedWorkDirectory && !isAbsolute(child) && child.startsWith("wiki-content-")) {
    await rm(target, { recursive: true, force: true })
  }
}
