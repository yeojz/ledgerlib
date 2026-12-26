# Journal stores

A journal store is where an orchestrator's journals live. The orchestrator compares the addresses a store gives and never reads one as a path, so the store alone says what an address means.

What a store must do has a package of its own, `@ledgerlib/store`: the store types, `JournalStoreError` and its codes, the include path grammar, the version token, the memory store and, from `@ledgerlib/store/contract`, the cases every store must pass. It imports no other package, not even the core, so a store written for a host of its own depends on it alone.

## Usage

`createMemoryStore`, from `@ledgerlib/store`, holds journals as text, keyed by address, and keeps what a write saves in memory. The examples on [Reading](reading.md) and [Writing](writing.md) use it.

`createFileStore` in `@ledgerlib/fs-node` keeps journals as files in a folder on disk: it takes the folder and the file extensions to list, and an address is a file's path within the folder. It is the store the MCP server writes through. Here the folder holds one journal, `home.journal`:

<<< ./examples/home.journal{text}

This program reads it through a file store:

<<< ./examples/file-store.ts

It prints:

<<< ./examples/file-store.out.txt

A store of your own is an object with four functions, which the `JournalSource` and `JournalStore` types describe:

- `read(address)` gives the journal's text, its version and its canonical address, the one spelling the store gives that journal.
- `list()` gives the addresses the store holds, in sorted order.
- `resolveInclude(include)` gives the parts an include line reads, from the part that holds it. `includeTargetOf` and `matchIncludeNames` give the grammar and the order every store ledgerlib provides follows.
- `write(write)` saves a journal's text and gives its new version. A store without it can be read but not written, and an orchestrator built over it has the reads only.

`runStoreContract`, from `@ledgerlib/store/contract`, runs the cases every store must pass against a store you build, and answers the cases it failed. This store counts its reads and leaves the rest to the memory store:

<<< ./examples/own-store.ts

It prints:

<<< ./examples/own-store.out.txt

A host outside JavaScript, such as a Rust or WebAssembly program that runs the orchestrator, can give its store as plain functions that each take one JSON text and answer one. A few lines on the JavaScript side make a store of them: each call crosses as JSON, and a refusal the host answers with becomes a rejection named `JournalStoreError` with its code. The orchestrator recognises a refusal by its name and code rather than by its class, so the host needs no copy of the class. This host keeps its journals in a map and reads no include line:

<<< ./examples/host-store.ts

It prints the balance of the journal it holds, then the issue for one it does not:

<<< ./examples/host-store.out.txt

## Troubleshooting

- A store's `read` rejects with a `JournalStoreError` when it can say why, with the code `journal/missing` when nothing is there, `journal/address-refused`, `journal/unreadable` or `store/failed`. The orchestrator shows the error's message as written, and reports any other rejection as `store/failed` in its own words.
- A store's `write` rejects with a `JournalStoreError` when it wrote nothing and can say why, with `journal/moved` when the journal is no longer at the version the write expected, or another of its codes. Any other rejection leaves the outcome unknown, so the orchestrator reads the journal again to find out whether the text was saved.
- Each failure `runStoreContract` answers names its `case` and a `message` saying what the store did instead.
- A refusal from a store of your own is reported as `store/failed` in the orchestrator's words when its rejection lacks the name `JournalStoreError`, or carries a code outside the list above. A host that answers in JSON gives the code as text, so check its spelling.
