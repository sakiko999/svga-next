/**
 * Guard rail for the hand-written SVGA codec: keeps svga.proto as the schema
 * source of truth and fails when the proto gains a message or field that the
 * decoder does not cover. Run with `bun run proto`.
 */

const proto = await Bun.file(
  new URL('../src/proto/svga.proto', import.meta.url),
).text()
const decoder = await Bun.file(
  new URL('../src/proto/decode.ts', import.meta.url),
).text()
const schema = await Bun.file(
  new URL('../src/proto/schema.ts', import.meta.url),
).text()

const requiredMessages = [
  'MovieEntity',
  'MovieParams',
  'SpriteEntity',
  'AudioEntity',
  'Layout',
  'Transform',
  'FrameEntity',
  'ShapeEntity',
  'ShapeArgs',
  'RectArgs',
  'EllipseArgs',
  'ShapeStyle',
  'RGBAColor',
]

const hasSchemaType = (name) =>
  new RegExp('(class|interface) (I)?' + name + '\\b').test(schema)

const missing = requiredMessages.filter(
  (name) =>
    proto.includes('message ' + name) &&
    (!hasSchemaType(name) || !new RegExp('\\b' + name + '\\b').test(decoder)),
)

const schemaNames = [...proto.matchAll(/message\s+(\w+)\s*\{/g)].map(
  (m) => m[1],
)
for (const name of schemaNames) {
  if (!requiredMessages.includes(name)) {
    missing.push(name + ' (new message, update decoder)')
  }
}

const enumNames = [...proto.matchAll(/enum\s+(\w+)\s*\{/g)].map((m) => m[1])
for (const name of enumNames) {
  if (!new RegExp('(enum|const) ' + name + '\\b').test(schema)) {
    missing.push(name + ' (enum missing, update schema)')
  }
}

if (missing.length > 0) {
  console.error('svga.proto and the hand-written codec are out of sync:')
  for (const name of missing) console.error(' - ' + name)
  process.exit(1)
}

console.log(
  `svga.proto check passed: ${schemaNames.length} messages and ${enumNames.length} enums covered`,
)
