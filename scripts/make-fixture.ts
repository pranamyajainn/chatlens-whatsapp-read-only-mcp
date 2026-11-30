// Usage: bun scripts/make-fixture.ts <home-dir> [personal|business] [missing_column|not_sqlite|no_access|not_linked]
import { type Broken, makeFixture, type Variant } from "../src/fixture";

const [home, variant = "personal", broken] = process.argv.slice(2);
if (!home) {
  console.error("usage: bun scripts/make-fixture.ts <home-dir> [personal|business] [broken-variant]");
  process.exit(2);
}
const info = makeFixture(home, { variant: variant as Variant, broken: broken as Broken | undefined });
console.log(`fixture written: ${info.folder}`);
