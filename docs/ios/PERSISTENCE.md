# Native persistence

Decision: [ADR 0004](../adr/0004-native-ios-persistence.md).

## Where data lives

| Data                                                     | Location                                                           | Protection                                  |
| -------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| `UserData` v3 document                                   | `Application Support/SuperGongik/store/<base64url(key)>.kv`        | `completeUntilFirstUserAuthentication`      |
| previous generation, pre-restore copy, quarantine copies | same directory, keys from `STORAGE_KEYS`                           | same                                        |
| widget snapshot                                          | App Group `group.app.supergongik.shared/widget-snapshot.json`      | same; dates, formatted leave, generic label |
| UI preferences                                           | `UserDefaults` (app lock, cover, reminder categories, last backup) | not personal records                        |

Keys are the web's: `super-gongik:data:v2`, `…:previous`, `…:pre-restore`,
`super-gongik:quarantine:<timestamp>[:previous]`.

## Guarantees and who provides them

| Guarantee                                    | Provider                                        | Test                                                  |
| -------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------- |
| atomic replace, failed write keeps old value | `FileKeyValueStore` (`Data.write(.atomic)`)     | `FileKeyValueStoreTests.overwriteIsAtomicReplacement` |
| exact round trip of text                     | `FileKeyValueStore`                             | `roundTripsExactText`                                 |
| compare-and-set                              | `FileKeyValueStore` under one lock              | `compareAndSetOnlyWritesOverExpectedValue`            |
| non-UTF-8 bytes are a read error, kept as is | `FileKeyValueStore`                             | `invalidUTF8IsAReadErrorAndBytesAreKept`              |
| a failed read is never "nothing stored"      | bridge (`NativeHost`, `host.ts`)                | `StorageFailureTests`, native-core `host.test.ts`     |
| validation on read and write, migrations     | shared repository (JS)                          | fixtures `backup` (v2 migration), domain Vitest       |
| previous generation kept on save             | shared repository                               | `ModelDecodingTests.storeLifecycle`                   |
| corrupt document quarantined, not reset      | shared repository                               | `ModelDecodingTests.corruptDocument`                  |
| newer schema never overwritten (read-only)   | shared repository                               | `ModelDecodingTests.newerVersion`                     |
| pre-restore copy before REPLACE              | shared store                                    | `BackupInterchangeTests.replaceSafety`                |
| wipe removes records and recovery copies     | shared store `wipeAll` + `purgeAuxiliaryCopies` | domain Vitest; manual simulator check                 |

## Load notices

The banner in `StorageNoticeBanner.swift` shows MIGRATED, RECOVERED,
CORRUPT and NEWER_VERSION from the repository, offers to save the
quarantined original as a file, and cannot be dismissed for
NEWER_VERSION (writing stays disabled until the app is updated).

A storage read error (a file that cannot be read, bytes that are not UTF-8,
a directory that cannot be listed) reaches the shared store as a failure.
The store then opens an empty, read-only document with an error, and the
app shows a startup failure instead of onboarding; nothing is written. A
wipe whose recovery copies cannot be listed reports failure.

## Clean install, upgrade, deletion

- Clean install: empty store, guest onboarding, no network.
- App upgrade: a document with an older `schemaVersion` is migrated by the
  shared chain on first load and saved; the previous generation keeps the
  pre-migration bytes.
- 이 기기의 모든 데이터 지우기 (더보기): typed confirmation, backup export
  offered first, then `wipeAll`. Clears the widget snapshot too.
- Uninstalling the app removes the container (iOS behaviour). A JSON backup
  is the only portable copy while cloud sync is not available.

## Device backups

The store is part of the encrypted iCloud/Finder device backup like any app
data. It is not excluded, so restoring a phone from a device backup restores
the records.

The installation id is the one value that deliberately does not travel with it
(OPERATION LIBERATION 02-B, SG-SYNC-01): a random UUID in a generic-password
Keychain item (service `app.supergongik.installation`, account
`installation-id`) with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` and
no iCloud Keychain sync, so it is never migrated to a new phone and a backup
restores it only onto the device that made it. `KeychainInstallationIdentity`
(SGPersistence) hands it to the core as `__sgHost.installationId()`; the store
binds the document to it, and a document last written by a different
installation continues under a new writer `deviceId`, so two phones never sync
independent histories under one writer
([BACKUP_AND_SYNC.md](../BACKUP_AND_SYNC.md), "Writer lineage"). A missing item
is created; a Keychain that cannot be read (for example before the first
unlock) yields null and no binding for that launch, never a new id. Tests:
`InstallationIdentityTests`, `InstallationBindingTests`.
