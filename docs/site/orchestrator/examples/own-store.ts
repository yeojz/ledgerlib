import { createMemoryStore, type JournalStore } from "@ledgerlib/store";
import { runStoreContract } from "@ledgerlib/store/contract";

// A store that counts the journals it reads, built over the memory store.
function createCountingStore(
  journals: Readonly<Record<string, string>>,
): JournalStore & { reads: () => number } {
  const inner = createMemoryStore(journals);
  let reads = 0;
  return {
    ...inner,
    read: (address) => {
      reads += 1;
      return inner.read(address);
    },
    reads: () => reads,
  };
}

const failures = await runStoreContract({ createStore: createCountingStore });
console.log(failures.length === 0 ? "The store meets the contract." : JSON.stringify(failures));
