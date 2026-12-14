# Security Specification — MINATO AI STUDIO Firestore

## 1. Data Invariants
1. Every document in `/users/{userId}`, `/users/{userId}/conversations/{conversationId}`, `/users/{userId}/conversations/{conversationId}/messages/{messageId}`, and `/users/{userId}/providers/{providerId}` belongs strictly to `userId` (`ownerId == request.auth.uid == userId`).
2. Only authenticated users with a verified email (`request.auth.token.email_verified == true`) can read or write their own documents.
3. No cross-user reads or list queries are permitted anywhere (zero blanket `isSignedIn()` reads).
4. All document IDs (`userId`, `conversationId`, `messageId`, `providerId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
5. `createdAt` and `ownerId` are immutable once created; all `createdAt`/`updatedAt` timestamps must equal `request.time`.
6. Messages can only be created when their parent conversation exists (or is atomically created in the same batch via `existsAfter`).
7. All strings and arrays have strict `.size()` bounds; `attachments` on messages is bounded to `<= 10` compact metadata maps.

## 2. The "Dirty Dozen" Adversarial Payloads (All MUST fail with PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` reading `/users/u1/conversations/c1` -> DENIED.
2. **Unverified email spoofing**: `auth = { uid: 'u1', token: { email: 'u1@example.com', email_verified: false } }` writing `/users/u1` -> DENIED.
3. **Cross-user profile/PII access**: `auth.uid = 'u2'` reading `/users/u1` -> DENIED.
4. **Cross-user list scraping**: `auth.uid = 'u2'` listing `/users/u1/conversations` -> DENIED.
5. **Identity spoofing on create**: `auth.uid = 'u1'` writing `/users/u1/conversations/c1` with `{ ownerId: 'u2', ... }` -> DENIED.
6. **Shadow field injection**: Writing `/users/u1/conversations/c1` with extra field `isAdmin: true` -> DENIED (`keys().hasOnly(...)`).
7. **Oversized path ID poisoning**: Creating doc with `conversationId` of 200+ characters or invalid characters (`../etc`) -> DENIED (`isValidId`).
8. **Timestamp forgery**: Creating `/users/u1/conversations/c1` with client-supplied `createdAt != request.time` -> DENIED.
9. **Immutable field tampering on update**: Updating `createdAt` or `ownerId` on `/users/u1/conversations/c1` -> DENIED.
10. **Orphaned message write**: Creating `/users/u1/conversations/nonexistent/messages/m1` when parent conversation does not exist -> DENIED (`existsAfter`).
11. **Oversized attachment array**: Creating message with 15 attachments or invalid non-map attachment element -> DENIED.
12. **Provider priority / type poisoning**: Creating `/users/u1/providers/p1` with `type: 'arbitrary'` or `priority: -50` or `url` over 500 chars -> DENIED.
