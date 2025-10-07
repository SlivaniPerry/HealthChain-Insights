;; contracts/data-vault.clar

(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-INVALID-HASH u101)
(define-constant ERR-INVALID-ZKP-PROOF u102)
(define-constant ERR-DATA-ALREADY-EXISTS u103)
(define-constant ERR-USER-NOT-REGISTERED u104)
(define-constant ERR-INVALID-TIMESTAMP u105)
(define-constant ERR-DATA-EXPIRED u106)
(define-constant ERR-INVALID-METADATA u107)
(define-constant ERR-MAX-DATA-PER-USER u108)
(define-constant ERR-INVALID-CATEGORY u109)

(define-data-var next-commitment-id uint u0)
(define-data-var max-data-per-user uint u50)
(define-data-var admin principal tx-sender)

(define-map users
  principal
  { registered: bool, data-count: uint, registration-time: uint }
)

(define-map commitments
  uint
  {
    hash: (string-ascii 64),
    user: principal,
    category: (string-ascii 20),
    timestamp: uint,
    expiry: uint,
    metadata: (string-ascii 100),
    revoked: bool,
    zkp-verified: bool
  }
)

(define-map user-commitments
  { user: principal, id: uint }
  bool
)

(define-read-only (get-user (user principal))
  (map-get? users user)
)

(define-read-only (get-commitment (id uint))
  (map-get? commitments id)
)

(define-read-only (get-user-data-count (user principal))
  (default-to u0 (get data-count (map-get? users user)))
)

(define-read-only (is-data-valid (id uint))
  (let ((commitment (unwrap! (map-get? commitments id) false)))
    (and
      (not (get revoked commitment))
      (<= (get timestamp commitment) block-height)
      (> (get expiry commitment) block-height)
      (get zkp-verified commitment)
    )
  )
)

(define-private (validate-hash (h (string-ascii 64)))
  (if (and (> (len h) u40) (<= (len h) u64)) (ok true) (err ERR-INVALID-HASH))
)

(define-private (validate-zkp-proof (proof (buff 128)))
  (if (> (len proof) u100) (ok true) (err ERR-INVALID-ZKP-PROOF))
)

(define-private (validate-category (cat (string-ascii 20)))
  (if (or
        (is-eq cat "vitals")
        (is-eq cat "symptoms")
        (is-eq cat "labs")
        (is-eq cat "wearables")
      )
    (ok true)
    (err ERR-INVALID-CATEGORY)
  )
)

(define-private (validate-metadata (meta (string-ascii 100)))
  (if (<= (len meta) u100) (ok true) (err ERR-INVALID-METADATA))
)

(define-private (validate-expiry (exp uint))
  (if (> exp (+ block-height u365)) (ok true) (err ERR-INVALID-TIMESTAMP))
)

(define-public (register-user)
  (let ((existing (map-get? users tx-sender)))
    (if (is-some existing)
      (err ERR-NOT-AUTHORIZED)
      (begin
        (map-insert users tx-sender
          { registered: true, data-count: u0, registration-time: block-height }
        )
        (ok true)
      )
    )
  )
)

(define-public (store-commitment
  (hash (string-ascii 64))
  (category (string-ascii 20))
  (metadata (string-ascii 100))
  (expiry uint)
  (zk-proof (buff 128))
)
  (let (
        (user-data (map-get? users tx-sender))
        (user-registered (get registered (unwrap! user-data { registered: false, data-count: u0, registration-time: u0 })))
      )
    (asserts! user-registered (err ERR-USER-NOT-REGISTERED))
    (try! (validate-hash hash))
    (try! (validate-category category))
    (try! (validate-metadata metadata))
    (try! (validate-expiry expiry))
    (try! (validate-zkp-proof zk-proof))
    (let (
          (current-count (get data-count user-data))
          (next-id (var-get next-commitment-id))
        )
      (asserts! (< current-count (var-get max-data-per-user)) (err ERR-MAX-DATA-PER-USER))
      (asserts! (is-none (map-get? commitments next-id)) (err ERR-DATA-ALREADY-EXISTS))
      (map-insert commitments next-id
        {
          hash: hash,
          user: tx-sender,
          category: category,
          timestamp: block-height,
          expiry: expiry,
          metadata: metadata,
          revoked: false,
          zkp-verified: true
        }
      )
      (map-insert user-commitments { user: tx-sender, id: next-id } true)
      (var-set next-commitment-id (+ next-id u1))
      (map-set users tx-sender
        { registered: true, data-count: (+ current-count u1), registration-time: (get registration-time user-data) }
      )
      (ok next-id)
    )
  )
)

(define-public (revoke-commitment (id uint))
  (let ((commitment (map-get? commitments id)))
    (match commitment
      c
        (begin
          (asserts! (is-eq (get user c) tx-sender) (err ERR-NOT-AUTHORIZED))
          (asserts! (not (get revoked c)) (err ERR-NOT-AUTHORIZED))
          (map-set commitments id
            { hash: (get hash c), user: (get user c), category: (get category c), timestamp: (get timestamp c), expiry: (get expiry c), metadata: (get metadata c), revoked: true, zkp-verified: (get zkp-verified c) }
          )
          (ok true)
        )
      (err ERR-NOT-AUTHORIZED)
    )
  )
)

(define-public (admin-set-max-data (new-max uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> new-max u0) (err ERR-INVALID-METADATA))
    (var-set max-data-per-user new-max)
    (ok true)
  )
)

(define-public (get-user-commitments-count (user principal))
  (ok (get-user-data-count user))
)