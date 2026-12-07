/**
 * Czysta logika hurtowego generowania — bez zależności od React/DOM,
 * żeby dało się odpalić sanity-checkiem w node.
 */

// Czy stać usera na N generacji (1 produkt = 1 kredyt).
export function canAffordBulk(
    count: number,
    creditsAvailable: number,
    boostCredits: number
): boolean {
    return count > 0 && count <= creditsAvailable + boostCredits;
}

// Odpala taski z limitem współbieżności. Taski NIE rzucają (łapią błąd same,
// aktualizując swój stan) — jeden błędny wiersz nie ubija reszty.
export async function runWithConcurrency<T>(
    tasks: Array<() => Promise<T>>,
    limit: number
): Promise<void> {
    let cursor = 0;
    async function worker(): Promise<void> {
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
