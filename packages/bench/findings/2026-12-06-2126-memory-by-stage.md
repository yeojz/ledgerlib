# Memory by stage

This note records how much memory ledgerlib keeps and how long each stage takes when it reads the mixed journal at 1,000, 10,000 and 100,000 transactions. It measures the code at this file's commit and is a baseline for the first public release. It measures ledgerlib alone; the comparison with ledger and hledger is in the note on speed and memory against ledger and hledger.

## Reproduce

From the repository root, with the dependencies installed:

```sh
pnpm --filter @ledgerlib/bench memory --sizes 1000,10000,100000 --workload mixed --mode retained --samples 5
```

The command builds the bench and the packages it imports, then starts a fresh Node.js process for every stage, size and sample. Each of the 15 stage and size pairs was measured in 5 processes.

## Environment

| Fact       | Value                                             |
| ---------- | ------------------------------------------------- |
| CPU        | Intel(R) Xeon(R) Processor @ 2.30GHz, 4 CPUs      |
| Memory     | 15.7 GiB                                          |
| OS         | Ubuntu 24.04.5 LTS, Linux kernel 6.18, x64        |
| Node.js    | v24.22.3, default heap limit 8,384 MiB            |
| pnpm       | 12.11.2                                           |
| Collection | forced before and after each stage, `--expose-gc` |

The machine was a container with no other benchmark or build running during the measurement.

## The journals

The mixed workload is the bench's seeded generator at seed `20240601`. Every name, ticker and amount in it is invented. Each size has a main journal and a price journal:

| Transactions | Journal |      Bytes | SHA-256                                                            |
| -----------: | ------- | ---------: | ------------------------------------------------------------------ |
|        1,000 | main    |    133,498 | `83afa3e1a82e37f6dac00dd393a7e6409b3b9f039ad99ce1769504d75e86f53b` |
|        1,000 | prices  |     20,500 | `88f9f8932c043efe2fadaf9ca4183abb43d64f3445c61d015aceb67a3ae0ebdd` |
|       10,000 | main    |  1,314,794 | `89575f5c995dc796a729b4b0ffa9d43ca234d4b62c234a96e74dbb64e4776fe1` |
|       10,000 | prices  |    205,027 | `febfb1c2759c62d95bb59e15561baf390e6cfc0dd5098ac6dfd0a48a2b4786de` |
|      100,000 | main    | 13,134,725 | `bab226588a5d4fd37bc026dc8bf368c8aaea2b3794a137d3a3f52bb29cb4c14d` |
|      100,000 | prices  |  2,050,000 | `72a0878fe877fdf4dde636326d1fc44bcb342aeeec086518635687b0f6ce32ee` |

## Results

Each cell is the median of 5 processes. The spread is the range of the 5 divided by the median. The duration is the selected stage alone. Heap is `heapUsed` after a forced collection, with the stage's result still reachable. External holds the parsed tables, which are typed arrays outside the heap. RSS is the resident set at the same checkpoint. A stage includes the work of the stages before it, so compare each stage with `baseline` at the same size.

| Transactions | Stage      | Duration, ms | Spread | Heap, MiB | Spread | External, MiB | RSS, MiB | Spread |
| -----------: | ---------- | -----------: | -----: | --------: | -----: | ------------: | -------: | -----: |
|        1,000 | `baseline` |          0.3 |    24% |       6.5 |     0% |           2.1 |     54.6 |     2% |
|        1,000 | `parse`    |         44.4 |    30% |       7.0 |     3% |           3.2 |     73.5 |     5% |
|        1,000 | `host`     |         40.7 |    48% |       8.2 |     0% |           2.8 |     76.4 |    17% |
|        1,000 | `rows`     |         19.3 |    52% |      10.2 |     1% |           2.7 |     84.2 |    18% |
|        1,000 | `register` |         44.5 |    47% |       9.9 |     0% |           2.7 |     90.5 |    13% |
|       10,000 | `baseline` |          1.8 |    17% |       7.8 |     0% |           2.1 |     55.9 |     1% |
|       10,000 | `parse`    |        134.9 |    20% |       8.4 |     0% |          13.4 |     87.2 |     5% |
|       10,000 | `host`     |         85.9 |    27% |      11.2 |     0% |           8.0 |     96.9 |     3% |
|       10,000 | `rows`     |        118.5 |    22% |      33.8 |     0% |           8.0 |    146.7 |     3% |
|       10,000 | `register` |        424.3 |    24% |      26.1 |     0% |           8.0 |    244.0 |     1% |
|      100,000 | `baseline` |         20.1 |    14% |      20.8 |     0% |           2.1 |     70.5 |     0% |
|      100,000 | `parse`    |        597.0 |    32% |      21.4 |     0% |          68.4 |    174.9 |     1% |
|      100,000 | `host`     |        378.1 |    33% |      39.6 |     0% |          60.8 |    274.4 |     2% |
|      100,000 | `rows`     |        855.7 |    27% |     275.1 |     0% |          60.8 |    564.5 |     0% |
|      100,000 | `register` |      2,929.6 |    17% |     187.9 |     0% |          60.8 |  1,217.5 |     3% |

The heap figures repeat within 3% at every size, so they are stable enough to compare between revisions. The resident set varies by up to 18% at 1,000 transactions and by 5% or less at the larger sizes. The durations vary by up to 52% between processes on this machine, so a timing difference smaller than that is not a finding.

Parsing 100,000 transactions keeps about 0.6 MiB of heap over the baseline and puts 66 MiB of tables outside the heap, about 700 bytes a transaction. The plugin host adds 18 MiB of heap. The register stages hold most of the memory. At 100,000 transactions the register rows keep 254 MiB of heap over the baseline. The rendered register keeps 167 MiB over the baseline, and the process is at 1,218 MiB resident after it.
