# Vouch offline admission design

Status: proposed implementation contract; offline admission remains disabled.

- Use a dedicated asymmetric signing key (Ed25519), never JWT or HMAC secrets on devices. Pin trusted public keys and support key IDs and rotation.
- Issue short-lived signed event manifests only to currently authorized staff. Bind manifest to event, device, staff assignment, validity window and version. Include only eligible ticket identifiers or credential hashes; minimize personal data.
- Verify manifest signature, event scope, expiry, credential membership and local duplicate state before any provisional offline admission. Fail closed on missing or expired manifests.
- Persist provisional scan records transactionally in encrypted device storage with unique scan IDs, event ID, manifest version, device identity and capture time. Do not treat device time as authoritative.
- Offline admission is provisional: independent disconnected devices cannot guarantee global duplicate prevention. Organizers must explicitly enable offline mode and accept this risk; prefer connected gates.
- Reconcile using an authenticated, idempotent batch endpoint with per-record outcomes, atomic ticket claims, conflict records and supervisor review. Never overwrite a confirmed admission. Preserve audit history.
- Existing /vouch/sync uses current server time and lacks a durable client scan ID contract; it must not be treated as complete offline reconciliation.
- Test expired manifests, revoked staff, wrong event, duplicate scans on one and multiple devices, clock skew, lost responses, repeated batches and device storage failure before enabling offline admission.
