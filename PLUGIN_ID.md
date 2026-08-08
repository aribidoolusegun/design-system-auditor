# Plugin ID

**The short version:** a Figma plugin ID cannot be generated. Figma issues it. Until it does, private plugin data is unavailable and the plugin is built to cope with that rather than crash.

---

## 1. Why this document exists

`getPluginData` and `setPluginData` are namespaced by plugin ID. Without one they throw:

```
Cannot get private plugin data in a plugin without an ID.
Make sure your plugin manifest has a valid "id" field.
```

There is no way to satisfy that from a build machine. An invented value is either rejected on import — leaving `figma.pluginId` undefined while the manifest claims otherwise, which is **worse than declaring nothing** — or accepted and then replaced at publish, silently orphaning everything written under it.

An earlier attempt put `"id": "design-system-auditor-dev"` in the manifest. It did not work, and `scripts/set-plugin-id.mjs` now refuses to write anything of that shape.

---

## 2. What depends on it

|                                                    | Needs a plugin ID |
| -------------------------------------------------- | :---------------: |
| Plugin startup, bridge, UI                         |        ❌         |
| Window size persistence (`clientStorage`)          |        ❌         |
| S3 · variable binding                              |        ❌         |
| S4 · undo batching                                 |        ❌         |
| S3/S4 fixture cleanup                              |        ❌         |
| **S6 · plugin data ceiling**                       |        ✅         |
| **Persistent suppressions** — `DATA_MODEL.md` §5.2 |   ✅ **at M6**    |

Only S6 is blocked today. Everything else runs, and S6 reports what is missing instead of throwing.

**Fixture cleanup deliberately uses node names, not plugin data.** Cleanup must not be able to fail; coupling it to an API that can refuse is how S3 started leaking frames again.

---

## 3. Getting a real ID — about a minute, no publishing

1. Figma desktop → **Plugins → Development → New plugin…**
2. Name it anything; choose any template; save it somewhere temporary
3. Open the `manifest.json` Figma generated and copy the `"id"` — a long numeric string
4. In this repository:

```bash
npm run set-plugin-id 1234567890123456789
npm run build
```

5. Reimport `manifest.json` in Figma
6. Delete the throwaway plugin — the ID stays valid

The script validates the shape and refuses anything that is not a numeric string, so the failure above cannot recur silently.

---

## 4. Should the ID be committed?

**Yes, once you have a real one.** The manifest is committed and the plugin needs it. Two rules follow.

**The ID from step 3 is not the published ID.** Figma assigns a new one at publish. Anything written under the development ID becomes unreadable — the typings are explicit: _"Data will become inaccessible if your plugin ID changes."_

**Once published, never edit it.** Changing the ID silently orphans every suppression every customer has recorded. `DATA_MODEL.md` §5.2 carries the same warning where the storage decision lives.

---

## 5. How the code copes without one

`src/main/pluginId.ts` exposes `hasPluginId()`. It checks `figma.pluginId` and then confirms with a real read, because a manifest can declare an `id` that Figma does not accept — the field can be populated while the API still refuses.

Nothing calls private plugin data without checking first. S6 returns a section explaining what is missing and how to fix it, which keeps the spike honest: it still measures private plugin data, and when it cannot, it says why rather than failing silently or crashing.
