# Architecture Diagrams

**Status:** M1, after the foundation smoke test.
**Derived from:** the repository, not from `ARCHITECTURE.md`. See §9 for how each diagram was checked.

---

## 0. What is actually built

You asked for diagrams that match the implementation exactly. Most of the implementation does not exist yet — the repository contains **29 lines of source**, all of them placeholder barrels. Diagrams that showed a working scanner pipeline would be fiction, and someone would act on them.

So every diagram below carries a status, and unbuilt elements are drawn with dashed borders.

| #   | Diagram                     | Status                                                                             |
| --- | --------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Overall system architecture | 🟡 **Partial** — boundary now carries messages; no traversal yet                   |
| 2   | Plugin message flow         | 🟡 **Partial** — full contract, correlation and timeouts built; scan/fix unhandled |
| 3   | Scanner pipeline            | 🟡 **Partial** — traversal and collectors built; analysers are M3                  |
| 4   | Data flow                   | 🔴 **Specified only**                                                              |
| 5   | Build process               | 🟢 **Built** — both bundles emit; verified by `npm run smoke`                      |
| 6   | Folder structure            | 🟢 **Built**                                                                       |
| 7   | Module dependencies         | 🟢 **Built and mechanically enforced**                                             |

**Legend used throughout**

```
solid border   built and verifiable today
dashed border  specified, not yet implemented
red edge       a dependency that is blocked — build fails if attempted
```

---

## 1. Overall system architecture — 🟡 Partial

A Figma plugin is two isolated processes. The directories, the compiler isolation and the lint boundaries are real today; nothing inside them does anything yet.

```mermaid
flowchart TB
    subgraph FIGMA["Figma Editor"]
        direction TB
        subgraph SANDBOX["Sandbox process — QuickJS, no DOM"]
            MAIN["main/<br/>traversal · exclusions · mutations<br/>entitlements · persistence"]
            ANALYSIS["analysis/<br/>rules · analysers · scoring<br/>PURE — no figma, no DOM"]
        end
        subgraph IFRAME["Iframe process — browser, no Figma API"]
            UI["ui/<br/>React · views · components<br/>renders, never computes"]
        end
        API[("Figma Plugin API<br/>figma.*")]
        DOC[("Document<br/>node tree")]
    end

    SHARED["types/ · bridge/ · utils/<br/>environment-agnostic"]

    API <--> DOC
    MAIN <--> API
    MAIN --> ANALYSIS
    MAIN <-. "postMessage<br/>structured clone" .-> UI
    MAIN --> SHARED
    ANALYSIS --> SHARED
    UI --> SHARED

    classDef built stroke-width:2px
    classDef pending stroke-dasharray:5 3
    class MAIN,ANALYSIS,UI,SHARED built
    class API,DOC pending
```

**Real today:** the four boxes exist as directories with their own tsconfig project. The sandbox cannot see the DOM and the iframe cannot see `figma` — both are compile errors, verified in task 1.3.

**Now real:** the `postMessage` arrow. A `ready` → `ping` → `pong` exchange crosses the boundary and is asserted in CI.

**Still not real:** the `figma` API arrows. `main/` calls `showUI` and nothing else — no traversal, no document access.

---

## 2. Plugin message flow — 🟡 Partial

**The whole contract is built** — `DATA_MODEL.md` §8.1. Every message type is declared, every request is correlated by `requestId`, every request produces exactly one response, and a request with no handler answers `error { not-implemented }` rather than nothing. `npm run smoke` verifies the handshake, the round trip, the unimplemented path and rejection of malformed messages; `src/bridge/bridge.test.ts` covers correlation under out-of-order replies, timeouts, handler failure and clone safety over all 22 message types (8 requests, 9 responses, 5 events).

`scan`, `applyFix` and `export` are declared but **unhandled** until M2 and M7. That is the point of declaring them now: the contract stops changing shape while the UI is built against it.

```mermaid
sequenceDiagram
    autonumber
    participant U as User
    participant UI as ui/ (iframe)
    participant B as bridge/
    participant M as main/ (sandbox)
    participant F as figma API

    Note over UI,M: Handshake — built
    UI->>M: uiReady (event, no reply expected)
    M-->>UI: ready { protocolVersion, runtime }
    UI->>M: ping { requestId, sentAt }
    M-->>UI: pong { requestId, sentAt }

    Note over UI,M: Settings and entitlements — built, defaults until M6
    UI->>M: getSettings { requestId }
    M-->>UI: settings { requestId, project, user, canEditProject }

    Note over U,F: Scan — M2, declared but unhandled
    U->>UI: click Scan
    UI->>B: scan { requestId, scope }
    B->>M: postMessage
    loop every 2,000 nodes
        M->>F: traverse chunk
        F-->>M: nodes
        M->>UI: scanProgress (event) { nodesVisited, phase, percent }
    end
    M->>M: analyse(snapshot, projectSettings)
    M->>M: score(issues, eligibleCounts, settings)
    M-->>UI: scanComplete { requestId, summary }

    Note over UI,M: Detail on demand — bounded payload
    U->>UI: expand a group
    UI->>B: requestOccurrences { requestId, issueIds, offset, limit }
    B->>M: postMessage
    M-->>UI: occurrences { requestId, issues, hasMore }

    Note over U,F: Fix — M7
    U->>UI: apply fix
    UI->>M: applyFix { requestId, issueId, nodeIds }
    M->>F: setBoundVariable (batched, single undo — S4)
    M-->>UI: fixApplied { requestId, applied, skipped }

    Note over UI,M: Any request may fail
    M-->>UI: error { requestId, code, message }
```

**Why every request carries a `requestId`.** One channel carries every message in both directions. Without correlation, concurrent requests are settled in arrival order, so an out-of-order reply hands a caller the wrong answer — which is worse than an error, because it looks like success. A request that is never answered rejects on a timeout rather than hanging, because a panel that looks alive and says nothing is the most expensive failure to diagnose.

**Why the payload is split.** A full report with 8,000 issues averaging 12 occurrences is roughly 96,000 denormalised `NodeRef`s — about 12 MB — and structured-cloning that blocks both processes. `DATA_MODEL.md` §8 specifies summary-then-window, and `requestOccurrences` exists in the contract from the first commit so pagination is never retrofitted.

---

## 3. Scanner pipeline — 🟡 Partial

**The traversal and the collectors are built** — M2.1, `src/main/engine/` and `src/main/collectors/`. The analysers that read the snapshot are M3 onwards, so the right-hand half of this diagram remains specified only.

One walk produces one `FileSnapshot`. `ARCHITECTURE.md` §1.2 records that an earlier design gave each scanner its own `scan()`, which the natural implementation turns into seven traversals; that is why the collector knows nothing about rules and why the lint boundary keeps it that way.

The seven-stage exclusion pipeline from `ARCHITECTURE.md` §5, plus the analyser fan-out. None of it is built; M2 and M3 own it.

```mermaid
flowchart TB
    START(["scan(scope)"]) --> S1

    subgraph EXCL["Exclusion pipeline — shapes eligibility AND denominators"]
        direction TB
        S1["1 · Scope<br/>selection / page / file"]
        S2["2 · Page<br/>ignoredPageIds · patterns"]
        S3["3 · Visibility<br/>hidden; but scanned inside components"]
        S4["4 · Lock<br/>default: locked layers ARE scanned"]
        S5["5 · Instance<br/>external internals · deepScanInstances"]
        S6["6 · Name<br/>ignoredNamePatterns"]
        S7["7 · Structural<br/>icon / illustration / logo"]
        S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7
    end

    S7 --> MASK["per-category exemption mask<br/>NOT a binary exclude"]
    MASK --> SNAP["FileSnapshot<br/>flat array + parent index<br/>+ structural signatures"]

    SNAP --> A1["colour"]
    SNAP --> A2["typography"]
    SNAP --> A3["layout"]
    SNAP --> A4["spacing"]
    SNAP --> A5["component"]
    SNAP --> A6["variable"]

    A1 & A2 & A3 & A4 & A5 & A6 --> ISSUES["Issue[]"]
    ISSUES --> GUARD["8 · Rule guards<br/>semantic — do NOT touch denominators"]
    GUARD --> SCORE["score(issues, eligibleCounts, settings)"]
    SCORE --> REPORT(["AuditReport"])

    classDef pending stroke-dasharray:5 3
    class S1,S2,S3,S4,S5,S6,S7,MASK,SNAP,A1,A2,A3,A4,A5,A6,ISSUES,GUARD,SCORE pending
```

**Two things this diagram exists to make unmissable.**

Stage 7 produces a **mask, not a filter**. An icon leaves the layout, spacing and typography denominators while staying eligible for colour, variable and component — because unbound icon fills are among the most valuable findings in the product, and a binary skip would discard every one.

Stage 8 is **outside** the pipeline. Rule guards (`DSA-COL-003`'s library check, `DSA-SPC-003`'s pill exclusion) are semantic and must never touch `eligibleNodes`. Conflating stages 1–7 with stage 8 is how the numerator and denominator quietly stop describing the same population, which invalidates every score.

---

## 4. Data flow — 🔴 Specified only

How one scan's data moves between layers, and which settings each layer is allowed to see.

```mermaid
flowchart LR
    subgraph IMPURE["main/ — impure"]
        direction TB
        TRAV["traversal<br/>chunked, yielding"]
        COLL["collectors<br/>Figma node → plain object"]
        TRAV --> COLL
    end

    subgraph PURE["analysis/ — pure, no figma, no DOM"]
        direction TB
        ANA["analysers"]
        SCO["scoring"]
        REC["recommendations"]
        ANA --> SCO --> REC
    end

    subgraph VIEW["ui/ — renders only"]
        RENDER["views · components"]
    end

    FIGMA[("figma API")] --> TRAV
    COLL --> SNAPSHOT["FileSnapshot<br/>plain, serialisable"]
    SNAPSHOT --> ANA

    PS["ProjectSettings<br/>document plugin data"] --> ANA
    US["UserSettings<br/>clientStorage"] --> TRAV
    ENT["Entitlements"] --> RENDER

    REC --> RPT["AuditReport"]
    RPT --> SUMMARY["summary payload<br/>+ interned strings"]
    SUMMARY --> RENDER
    RENDER -. "requestOccurrences" .-> COLL

    classDef pending stroke-dasharray:5 3
    class TRAV,COLL,ANA,SCO,REC,RENDER,SNAPSHOT,PS,US,ENT,RPT,SUMMARY,FIGMA pending
```

**`UserSettings` reaches `main/` and stops there.** Admitting it into `analysis/` would make analysis non-deterministic across collaborators and break `HEALTH_SCORE.md` §11.8. `deepScanInstances` is score-affecting but user-scoped, so it is resolved as a _collection_ parameter — it changes the snapshot, not the interpretation of one.

**`Entitlements` never reaches `analysis/` either.** That is what mechanically guarantees a free user and a paid user get the same score: the scoring code has no way to know which tier is running.

---

## 5. Build process — 🟢 Built

Both bundles emit. `dist/main.js` is an 864-byte IIFE; `dist/ui.html` is 188 KB raw / 59 KB gzipped with everything inlined. `manifest.json` exists at the repository root.

```mermaid
flowchart TB
    SRC["src/"] --> TSC

    subgraph CHECK["Verification — all green today"]
        direction TB
        BOUND["verify:boundaries<br/>22 cases"]
        TSC["typecheck<br/>tsc --build<br/>5 projects"]
        LINT["lint<br/>eslint ."]
        FMT["format:check"]
        TEST["test<br/>vitest"]
    end

    subgraph BUILD["Bundling — built"]
        direction TB
        VM["vite.main.config.ts"]
        VU["vite.ui.config.ts"]
        INLINE["inline plugin<br/>~50 lines, ours"]
        VU --> INLINE
    end

    SRC --> VM
    SRC --> VU
    VM --> OUTM["dist/main.js<br/>no DOM · 0 runtime deps"]
    INLINE --> OUTU["dist/ui.html<br/>CSS + JS inlined"]
    MAN["manifest.json<br/>documentAccess: dynamic-page<br/>networkAccess: none"] --> OUTMAN["dist/manifest.json"]

    OUTM & OUTU & OUTMAN --> FIGMA(["Figma imports the plugin"])

    BOUND --> TSC --> LINT --> FMT --> TEST --> BUILD

    classDef built stroke-width:2px
    classDef pending stroke-dasharray:5 3
    class BOUND,TSC,LINT,FMT,TEST,SRC,VM,VU,INLINE,OUTM,OUTU,MAN,OUTMAN built
    class FIGMA pending
```

**Boundaries run first in CI, before typecheck.** A boundary that is no longer _enforced_ is a worse failure than one that is _violated_, because it is silent — so the guard is checked before anything that depends on it.

The UI must emit as **one HTML file** with CSS and JS inlined; Figma will not load external assets. We write that inliner ourselves rather than take `vite-plugin-singlefile` and its six transitive packages — `DEPENDENCIES.md` §5.2.

---

## 6. Folder structure — 🟢 Built

Every path below exists in the repository right now.

```mermaid
flowchart TB
    ROOT["design-system-auditor/"]

    ROOT --> SRC["src/"]
    ROOT --> SCRIPTS["scripts/<br/>verify-boundaries.mjs<br/>generate-registry.mjs<br/>smoke-test.mjs<br/>set-plugin-id.mjs"]
    ROOT --> TEST["test/<br/>fixtures/ · fixtures.ts<br/>property.ts · scoring-stub.ts"]
    ROOT --> GH[".github/workflows/<br/>ci.yml"]
    ROOT --> TSCONF["tsconfig.*.json ×6"]
    ROOT --> CONF["eslint.config.js<br/>.prettierrc.json<br/>package.json"]
    ROOT --> DOCS["20 specification documents"]

    SRC --> T["types/<br/>DATA_MODEL.md → M1 t5"]
    SRC --> B["bridge/<br/>message contract → M1 t6"]
    SRC --> U["utils/<br/>colour · scale → M3"]
    SRC --> A["analysis/<br/>rules · analysers · scoring → M3"]
    SRC --> M["main/<br/>engine · collectors · exclusions → M2"]
    SRC --> UIF["ui/<br/>views · components → M4"]

    classDef built stroke-width:2px
    class ROOT,SRC,SCRIPTS,TEST,GH,TSCONF,CONF,DOCS,T,B,U,A,M,UIF built
```

`types/` and `bridge/` are populated as of W5 and W6. `analysis/` and `utils/` still hold a placeholder barrel naming the specification they will implement and the milestone that fills it — M2 onwards.

**`test/` holds only what spans layers**: the fixture loader, the property runner, and the stub scorer that W7's invariant tests exercise. Anything that doubles a single layer lives with that layer instead — `src/main/figma-double.ts` is beside `main/` because the compiler projects are the architectural boundary, and `main/` has `rootDir: ./src`, so a helper outside it is not importable without weakening that.

---

## 7. Module dependencies — 🟢 Built and mechanically enforced

**This is the diagram that matches the implementation exactly.** Every edge is derived from `tsconfig.*.json` references and `eslint.config.js`, and every one is verified by `npm run verify:boundaries`.

```mermaid
flowchart BT
    SHARED["types/ · bridge/ · utils/<br/>tsconfig.shared.json<br/>no DOM · no figma"]
    ANALYSIS["analysis/<br/>tsconfig.analysis.json<br/>no DOM · no figma"]
    MAIN["main/<br/>tsconfig.main.json<br/>figma · no DOM"]
    UI["ui/<br/>tsconfig.ui.json<br/>DOM + React · no figma"]

    ANALYSIS -->|allowed| SHARED
    MAIN -->|allowed| SHARED
    MAIN -->|allowed| ANALYSIS
    UI -->|allowed| SHARED

    UI -.->|"BLOCKED · TS6307 + eslint"| ANALYSIS
    UI -.->|"BLOCKED"| MAIN
    ANALYSIS -.->|"BLOCKED · TS6307 + eslint"| MAIN
    ANALYSIS -.->|"BLOCKED"| UI
    SHARED -.->|"BLOCKED · dependencies point inwards"| ANALYSIS

    linkStyle 4,5,6,7,8 stroke:#E5484D,stroke-width:2px
    classDef built stroke-width:2px
    class SHARED,ANALYSIS,MAIN,UI built
```

Note that `analysis/` may import `types/` and `utils/` but **not `bridge/`** — the bridge is a transport concern, and the pure layer has no business knowing it is being transported. Enforced by lint rather than by tsconfig, since all three live in one project.

### Package-level restrictions

```mermaid
flowchart LR
    subgraph BLOCKED_IMPORTS["Blocked npm imports — build fails"]
        direction TB
        R1["analysis/ ⛔ react · react-dom"]
        R2["analysis/ ⛔ @figma/* including import type"]
        R3["shared ⛔ react · @figma/*"]
        R4["main/ ⛔ react · react-dom"]
        R5["ui/ ⛔ @figma/* including import type"]
        R6["ui/ ⛔ utils/colour · utils/scale"]
    end

    subgraph BLOCKED_GLOBALS["Blocked globals"]
        direction TB
        G1["analysis/ ⛔ figma document window fetch localStorage"]
        G2["shared ⛔ figma document window"]
        G3["main/ ⛔ document window"]
        G4["ui/ ⛔ figma"]
    end
```

**`@typescript-eslint/no-restricted-imports`, not the core rule.** The core rule cannot see `import type`, and a type-only Figma import into `analysis/` erases at compile time — it would pass silently and the layer would stop being portable. Both type-only cases are in the verification suite.

**`ui/ ⛔ utils/colour`** is the mechanisable half of "the UI must never implement business rules". Colour normalisation and scale predicates are domain logic; a component renders the values the report supplies. The unenforceable half — someone hand-writing a ΔE calculation inside a component — stays a review concern.

---

## 8. Two-mechanism enforcement

Neither mechanism alone is sufficient, which is why both exist.

```mermaid
flowchart TB
    V["A developer writes a boundary violation"]

    V --> Q1{"Is it a global?<br/>figma · document"}
    Q1 -->|yes| TSC1["tsconfig: lib and types<br/>TS2304 / TS2584"]
    Q1 -->|no| Q2{"Cross-layer path import?<br/>../analysis/x"}
    Q2 -->|yes| TSC2["tsconfig: reference DAG<br/>TS6307"]
    Q2 -->|no| Q3{"npm package?<br/>react · @figma/*"}
    Q3 -->|yes| ESL1["eslint: no-restricted-imports"]
    Q3 -->|no| Q4{"Type-only import?<br/>import type"}
    Q4 -->|yes| ESL2["eslint: TS-aware variant<br/>tsconfig CANNOT catch this"]
    Q4 -->|no| REVIEW["Not mechanisable<br/>code review"]

    TSC1 & TSC2 & ESL1 & ESL2 --> FAIL(["Build fails"])

    META["Someone weakens the rules"] --> GUARD["verify:boundaries<br/>22 cases, runs first in CI"]
    GUARD --> FAIL

    classDef built stroke-width:2px
    class TSC1,TSC2,ESL1,ESL2,GUARD,FAIL built
```

The `META` path is the one that matters in practice. Nobody deliberately imports React into the pure layer; someone deletes a config block at 6pm to make CI green. Tamper-tested — switching the `analysis/` import rule off yields 17/22 and exits 1.

---

## 9. How these diagrams were verified

Derived from the repository, not transcribed from prose.

| Diagram                 | Source of truth                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| 6 · Folder structure    | `find src -type f`                                                                          |
| 7 · Module dependencies | `references` in each `tsconfig.*.json`, plus `eslint.config.js` layer blocks                |
| 7 · Blocked edges       | `npm run verify:boundaries` — 22/22                                                         |
| 5 · Build process       | `package.json` scripts and `.github/workflows/ci.yml` steps; missing files confirmed absent |
| 8 · Enforcement         | Error codes observed in tasks 1.3 and 1.4 probes                                            |
| 1 · Overall             | Directories and tsconfig isolation verified; arrows marked unbuilt                          |
| 2, 3, 4                 | `ARCHITECTURE.md`, `DATA_MODEL.md`, `IGNORE_HEURISTICS.md` — **no implementation exists**   |

**Re-check after every milestone.** Diagrams 2–4 become verifiable at M2–M4; their status badges must change at the same time as the code, or this document becomes the most confidently wrong thing in the repository.
