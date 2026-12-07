// Sanity dla bulk-runner. Uruchom: node lib/bulk-runner.check.mjs
// Powiela logikę z bulk-runner.ts (node nie czyta .ts bez transpilacji) —
// trzyma kontrakt, nie importuje. Jak zmienisz runner, zmień tu też.
import assert from "node:assert";

function canAffordBulk(count, creditsAvailable, boostCredits) {
    return count > 0 && count <= creditsAvailable + boostCredits;
}

async function runWithConcurrency(tasks, limit) {
    let cursor = 0;
    async function worker() {
        while (cursor < tasks.length) {
            const index = cursor++;
            await tasks[index]();
        }
    }
    const workers = Array.from(
        { length: Math.min(limit, tasks.length) },
        () => worker()
    );
    await Promise.all(workers);
}

// --- credit-guard ---
assert.equal(canAffordBulk(5, 5, 0), true, "dokładnie na styk");
assert.equal(canAffordBulk(6, 5, 0), false, "o jeden za dużo");
assert.equal(canAffordBulk(8, 5, 3), true, "available + boost pokrywa");
assert.equal(canAffordBulk(9, 5, 3), false, "ponad available + boost");
assert.equal(canAffordBulk(0, 5, 0), false, "zero produktów = nic do zrobienia");

// --- throttle: nigdy więcej niż `limit` naraz ---
let active = 0;
let peak = 0;
const order = [];
const makeTask = (id) => async () => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 5));
    order.push(id);
    active--;
};
const tasks = [1, 2, 3, 4, 5, 6, 7].map(makeTask);
await runWithConcurrency(tasks, 3);
assert.ok(peak <= 3, `peak concurrency ${peak} > 3`);
assert.equal(order.length, 7, "wszystkie taski dokończone");

// --- throttle: błąd jednego taska nie ubija reszty ---
const done = [];
const mixed = [
    async () => { done.push("a"); },
    async () => { throw new Error("boom"); }, // ten rzuca...
    async () => { done.push("c"); },
];
// runner zakłada, że taski łapią własne błędy; tu symulujemy wrapper z komponentu
const safe = mixed.map((t) => async () => {
    try { await t(); } catch { done.push("err-caught"); }
});
await runWithConcurrency(safe, 2);
assert.deepEqual(done.sort(), ["a", "c", "err-caught"], "błąd złapany, reszta OK");

console.log("bulk-runner.check: OK");
