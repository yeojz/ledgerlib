# Writing

**In short:** a write adds or replaces text in exactly one file. Before anything is saved, the orchestrator renders the new entry, checks that it reads back as what was asked for, runs every plugin over the journal as it would be, and refuses the write if that leaves an error or if ledger could read the result differently.

`append_transaction`, `replace_transaction`, `declare_account`, `declare_commodity` and `assign_uuids` all go through one function, `writeJournal`. Only an orchestrator built with a store that writes and a `newUuid` has them, which on the shipped surfaces means the [MCP server](../site/commands/mcp-server/writing.md).

Each write changes exactly one address, one part of the focus journal:

- a replace changes the part holding the uuid;
- an append changes the part it names, or else the top part;
- a declaration goes where ledger --pedantic needs it;
- `assign_uuids` changes the part it names, or else the one part missing uuids.

An included part belongs to the journal that includes it, which is why a write may name a part. [Parts](parts.md) shows where each write lands.

## The steps

One orchestrator takes one whole write at a time, from its first read to its store write.

1. **The surface sends a write request**: typed fields, and optionally a part and an expected version.
2. **The orchestrator checks the request**, its fields and the plugins it needs. A tag whose key is `uuid` or `payee` is refused here, because ledger would read it in place of the field of that name.
3. **The orchestrator reads every journal of the set with its parts**, as [reading](reading.md) describes, and gets the text and version of each part.
4. **If the request names a part**, the orchestrator reads it.
   - If the journal reads that part, the store answers its canonical address and text.
   - If nothing is there yet, the orchestrator asks `resolveInclude({ from, path, assumePresent: part })` and reads every journal of the set again with that part assumed present. The store answers the part addresses, with `assumed` when the include line would read it. The part is created only when the journal's include lines would read it exactly once; otherwise the answer is `request/not-a-part`.
5. **The orchestrator runs the set as it is.** The run result cache may answer.
6. **The orchestrator plans the write.** It chooses the reading to change, renders the entry in the journal's styles, costs included, parses it alone to check it reads back as the fields, and makes one edit of that part's text: one insertion or one replaced span. An entry that would not read back is `request/invalid`, unless its amounts alone would not read back either and the journal already has an error, which can be the cause through the styles and decimal mark the amounts are written in, such as a misplaced number format line: then the answer is `journal/has-errors`, with the journal's diagnostics. A note, payee, account, code or date that holds ledger syntax is always the request's to fix. A write of a line longer than 4,096 bytes of UTF-8, its line ending included, or of a commodity or a number longer than 255, is `request/invalid` too, because ledger refuses a whole journal over one.
7. **If the entry is already in the journal**, with the same costs and the same tags in the same order, the orchestrator returns the response with `written`: the part that holds it, and `changed` false. Nothing more happens.
8. **The orchestrator refuses `journal/moved`** if the caller's expected version is not the changed part's.
9. **The orchestrator runs the set with the changed text** at every reading of that address, in every journal of the request. The run of the set as it is, from step 5, is let go first, so a write holds one run result at a time, as a read does. If any journal of the set has an error diagnostic, the answer is `journal/has-errors` and nothing is written.
10. **The landing check**: each new entry is an entry of its own, exactly once, in a reading of the address written. It guards against text that is saved and then not read as the entry meant, for example because it landed inside a comment block or under an entry above it.
11. **The safety refusal**: the orchestrator refuses `journal/unwritable` if a directive ledgerlib does not read, which changes later entries in ledger, comes before the new entry.
12. **The orchestrator asks the store to write**: `write({ address of the part, text, expectedVersion: that part's version read })`.
    - If that address moved since it was read, the store answers `journal/moved`, and the orchestrator plans again from a fresh read, once, if the caller named no version.
    - Otherwise the store answers the new version, and the orchestrator returns the response with `written`: the part's address, its new version, and `changed` true. The orchestrator then reads the part back once. When it gives back the text the write sent, the run of step 9 stays in the run result cache under the version that read gives, with the written part's include lines kept at that version, so the next read of the journal as written is answered without running again; when it gives other text, the next read runs again. A write that moved an include line, such as a declaration above it, or that created a part, is run again on that read, as is any write whose run another request has replaced.

## The safety refusal is conservative

With every built-in plugin loaded, a journal with one of these directives above the new entry is refused earlier, at step 9, as `journal/has-errors`: the directive is an error of its own, such as `core/unclaimed-directive` or `accounts/account-alias`. No config can turn those errors off, since each has a floor of `error`, so the refusal `journal/unwritable` is reached only when a plugin claims such a directive and raises nothing, and it holds then.

`alias`, `apply account`, `apply tag`, `apply fixed`, `apply rate`, `C`, `value`, and a `payee` with an `alias` or `uuid` line are each counted. So are the `alias`, `payee`, `value` and `assert` lines under a declaration. Each is counted whether or not it would touch the new entry: an `apply account` that an `end apply account` has already closed above the entry still counts. [Compatibility with ledger](../site/reference/compatibility.md#a-directive-that-changes-the-entries-after-it-write-after-later-entry-directives) says what ledger does with each.

## When a store does not say what happened

A write answers with the new version, the uuids it used and coded request issues. A store that rejects without saying why is read again to learn whether the text landed.

## Two programs writing one journal

The orchestrator takes one write at a time, and the store makes the last version check of step 12 and the save as one step for the writers it coordinates. In the file store, a write puts its text in a temporary file beside the journal first, then checks the version and renames the file over the journal while it holds the journal's write lock, so the check and the rename of one writer never interleave with another's.

| Who else writes the journal                               | What keeps their edit                                                                                                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| another write in the same process                         | the process's turns, keyed by the journal's real path, so two stores over one folder share them                                 |
| another ledgerlib process on the same machine             | the write lock; the writer that takes it second finds the version moved and answers `journal/moved`                             |
| a ledgerlib process on another machine, on a network disk | the write lock, where the disk creates a file only if none is there; a lock from that machine is taken as stale only by its age |
| an editor, or any program that does not take the lock     | the version check alone; a save between the check and the rename is lost                                                        |

The write lock is a file beside the journal, `.<name>.lock`, holding its owner as JSON: the time it was taken and the owner's identity, which says what kind it is. On Linux the identity is the host name, the boot id from `/proc/sys/kernel/random/boot_id`, the pid namespace from `/proc/self/ns/pid`, the pid, and the time the process started, field 22 of `/proc/self/stat`; elsewhere it is the host name and the pid. A writer writes that record to a hidden temporary file of its own, `.<name>.lock.<uuid>.tmp`, then makes a hard link to it under the lock's name, which the system refuses when the name is taken, so of two processes creating the lock at once exactly one succeeds, and the temporary file is removed either way. Made this way, a lock is never seen empty or half written, so a file of the lock's name that is not a whole owner record is never ledgerlib's. A disk without hard links cannot make the lock, so every write there is refused with `journal/unwritable`, as a create already was. A write that finds it held tries again after a pause that doubles from 1 to 10 milliseconds, for at most two seconds, then answers `journal/moved` saying another program is writing the journal. A lock is held for one version check and one rename, a few milliseconds even for a journal of several megabytes, so two seconds lets dozens of queued writers pass, well inside the MCP server's 30-second limit on a call.

A writer asks after a lock's owner only when the owner is on the same machine as itself: on Linux, the same host name, boot and pid namespace, and elsewhere the same host name. So two processes in one container are on one machine, and two containers are on two machines even when they run on one computer, since each has a pid namespace of its own. An owner on the same machine is gone when nothing runs under its pid, or, on Linux, when the process under its pid started at another time than the one recorded, so a pid given out again is not taken for the owner. A lock with the same host name but another boot id was made before the system last started or by another machine of that host name, which cannot be told apart, so it is judged by its age like any lock from another machine; a lock left from before a restart is usually past the age limit by the time the system is back. A lock whose owner is gone is stale and is taken over at once. A lock whose owner still runs is never taken over, however old: an owner stopped by a signal or on a suspended machine makes other writers wait and be refused, and never loses an edit. A lock whose owner is on another machine is stale once its file is more than a minute old. Outside Linux, a pid the system gives to another program after a crash keeps the lock until that program ends.

Two writers that both find the same stale lock must not both take it over, so taking over holds a second exclusive file, `.<name>.lock.break`, made the same way: the writer holding it removes the lock only when it is still the file judged stale, by its device, inode and text, then lets the breaker go, and both writers go back to creating the lock, which only one does. A file is removed, whether a stale lock, a stale breaker or a writer's own lock when it is done, only after looking at it and then renaming it aside to a name of its own, which takes whatever file is there at once; a file that turns out not to be the one seen is linked back under its name. A breaker is stale by the same rule and is removed the same way. A file of the lock's or the breaker's name whose text is not a whole owner record, an empty one included, is not ledgerlib's: it is never taken as stale or removed, and the write is refused at once with `journal/unwritable`, naming the file.

Two cases remain where two writers could both hold the lock:

- A lock whose owner is on another machine, another boot of the same host name or another pid namespace, which is judged by its age, is taken over while that owner still runs: the owner was stalled for more than a minute between taking the lock and removing it, or the two machines' clocks differ by about a minute, so a fresh lock looks old. This happens only where two machines write one folder on a network disk, or two containers write one shared folder.
- A breaker left by a process that crashed while holding it is removed by two writers at once, and a third makes a lock in the moment one of them links back a file it moved aside. This needs a crash at an exact step and three writers at an exact step after it.

A temporary file a crash leaves while a lock is being made has a name of its own, so it never stops the next lock from being made, and the writer that next takes the lock removes the temporary files of that lock and its breaker that are more than a minute old, matching only the names it makes, `.<name>.lock.<uuid>.tmp` and `.<name>.lock.break.<uuid>.tmp`. A writer whose own temporary file is swept before it is linked, which takes a writer stalled for more than a minute, has made nothing and tries again. Lock and breaker files, like temporary files, are never listed, never matched by an include line, and refused as an address, so they are never read as journal text.

## Following an address on a disk

The file store's read, its write and the include resolution of the file store and the command-line tool's store follow an address with one walk, name by name: each name is looked at without following it, a link is read and its target walked from where the link stands, and each `..` goes up from the real folder reached so far. So a `..` after a name that does not exist, or after a file, stops the walk on every system, whatever the system's own real path call answers there. Read and write then compare that walk with the address read by name, `..` folded first: they must reach the same file, or the address is refused, as an include line is. A missing last name is allowed only to a write, which creates the file; a missing folder is refused. Once the walk has found a path, its names take the letter case the disk stores, from the system's own real path call, which is asked only about that path and only for its spelling, so on a disk that ignores case, as on macOS and Windows, one file has one address however a request or an include line spells it. Linux's real path call does not give back the stored case, so on a Linux folder that ignores case, such as an ext4 folder with casefolding or a CIFS share, an address keeps its typed case and one file can still have two addresses. A file a write creates keeps the name it was given.

## What each check is for

| Check                    | What it settles                                                        |
| ------------------------ | ---------------------------------------------------------------------- |
| the request's fields     | each command's fields are well formed                                  |
| the plan                 | where the entry goes, and where a declaration goes                     |
| the render and read-back | the entry rendered in the journal's styles reads back as the fields    |
| the edit                 | the change is the one edit planned: one insertion or one replaced span |
| the changed parts        | every reading of the changed address gets its new text for the check   |
| the landing check        | the new entry is an entry of its own, exactly once                     |
| the safety refusal       | no directive above the entry changes how ledger reads it               |
