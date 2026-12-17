import { stdin } from "bun";
import { deepStrictEqual } from "node:assert";
import { History, manifest, connection } from "../../src/veyr/protocol";
const { rows, expected, order } = await stdin.json();
deepStrictEqual(order, manifest.order);
const history = new History(100);
for (const [i, r] of rows.entries()) {
  deepStrictEqual(history.extract(connection.parse(r)), { kind: "protocol", ...expected[i] });
}
console.warn(rows.length, "rows ×", order.length, "features passed");
