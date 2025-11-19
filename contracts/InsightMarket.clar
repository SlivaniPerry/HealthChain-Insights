;; contracts/insight-market.clar
(define-non-fungible-token health-insight uint)

(define-data-var last-insight-id uint u0)
(define-data-var platform-fee-basis-points uint u500) ;; 5.00%
(define-data-var fee-to (optional principal) (some tx-sender))

(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-INSIGHT-NOT-FOUND u101)
(define-constant ERR-ALREADY-LISTED u102)
(define-constant ERR-NOT-LISTED u103)
(define-constant ERR-INSUFFICIENT-PAYMENT u104)
(define-constant ERR-INVALID-PRICE u105)
(define-constant ERR-INVALID-FEE u106)
(define-constant ERR-TRANSFER-FAILED u107)

(define-map listings
  uint
  {
    price: uint,
    seller: principal,
    algorithm-id: uint,
    royalty-recipient: (optional principal),
    royalty-basis-points: uint
  }
)

(define-map insight-metadata
  uint
  {
    title: (string-utf8 120),
    description: (string-utf8 500),
    data-hash: (string-ascii 64),
    created-at: uint,
    creator: principal
  }
)

(define-read-only (get-last-insight-id)
  (ok (var-get last-insight-id))
)

(define-read-only (get-listing (insight-id uint))
  (map-get? listings insight-id)
)

(define-read-only (get-insight-metadata (insight-id uint))
  (map-get? insight-metadata insight-id)
)

(define-read-only (get-nft-owner (insight-id uint))
  (nft-get-owner? health-insight insight-id)
)

(define-public (mint-insight
  (title (string-utf8 120))
  (description (string-utf8 500))
  (data-hash (string-ascii 64))
  (algorithm-id uint)
)
  (let (
    (insight-id (+ (var-get last-insight-id) u1))
  )
    (try! (nft-mint? health-insight insight-id tx-sender))
    (map-set insight-metadata insight-id
      {
        title: title,
        description: description,
        data-hash: data-hash,
        created-at: block-height,
        creator: tx-sender
      }
    )
    (var-set last-insight-id insight-id)
    (print {event: "insight-minted", id: insight-id, creator: tx-sender})
    (ok insight-id)
  )
)

(define-public (list-insight
  (insight-id uint)
  (price uint)
  (royalty-recipient (optional principal))
  (royalty-bp uint)
)
  (let (
    (owner (unwrap! (nft-get-owner? health-insight insight-id) (err ERR-INSIGHT-NOT-FOUND)))
  )
    (asserts! (is-eq owner tx-sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (> price u0) (err ERR-INVALID-PRICE))
    (asserts! (is-none (map-get? listings insight-id)) (err ERR-ALREADY-LISTED))
    (asserts! (<= royalty-bp u1000) (err ERR-INVALID-FEE))
    (map-set listings insight-id
      {
        price: price,
        seller: tx-sender,
        algorithm-id: u0,
        royalty-recipient: royalty-recipient,
        royalty-basis-points: royalty-bp
      }
    )
    (ok true)
  )
)

(define-public (unlist-insight (insight-id uint))
  (let (
    (listing (unwrap! (map-get? listings insight-id) (err ERR-NOT-LISTED)))
  )
    (asserts! (is-eq (get seller listing) tx-sender) (err ERR-NOT-AUTHORIZED))
    (map-delete listings insight-id)
    (ok true)
  )
)

(define-public (buy-insight (insight-id uint))
  (let (
    (listing (unwrap! (map-get? listings insight-id) (err ERR-NOT-LISTED)))
    (price (get price listing))
    (seller (get seller listing))
    (royalty-bp (get royalty-basis-points listing))
    (royalty-recipient (get royalty-recipient listing))
    (platform-fee (/ (* price (var-get platform-fee-basis-points)) u10000))
    (royalty-amount (/ (* price royalty-bp) u10000))
    (seller-amount (- (- price platform-fee) royalty-amount))
  )
    (asserts! (>= (stx-get-balance tx-sender) price) (err ERR-INSUFFICIENT-PAYMENT))
    (try! (stx-transfer? platform-fee tx-sender (unwrap! (var-get fee-to) (err ERR-NOT-AUTHORIZED))))
    (if (is-some royalty-recipient)
      (try! (stx-transfer? royalty-amount tx-sender (unwrap! royalty-recipient (err ERR-TRANSFER-FAILED))))
      royalty-amount
    )
    (try! (stx-transfer? seller-amount tx-sender seller))
    (try! (nft-transfer? health-insight insight-id seller tx-sender))
    (map-delete listings insight-id)
    (print {event: "insight-sold", id: insight-id, buyer: tx-sender, price: price})
    (ok true)
  )
)

(define-public (update-platform-fee (new-fee-bp uint))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get fee-to) (err ERR-NOT-AUTHORIZED))) (err ERR-NOT-AUTHORIZED))
    (asserts! (<= new-fee-bp u1000) (err ERR-INVALID-FEE))
    (var-set platform-fee-basis-points new-fee-bp)
    (ok true)
  )
)

(define-public (update-fee-recipient (new-recipient principal))
  (begin
    (asserts! (is-eq tx-sender (unwrap! (var-get fee-to) (err ERR-NOT-AUTHORIZED))) (err ERR-NOT-AUTHORIZED))
    (var-set fee-to (some new-recipient))
    (ok true)
  )
)

(define-public (update-listing-price (insight-id uint) (new-price uint))
  (let (
    (listing (unwrap! (map-get? listings insight-id) (err ERR-NOT-LISTED)))
  )
    (asserts! (is-eq (get seller listing) tx-sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (> new-price u0) (err ERR-INVALID-PRICE))
    (map-set listings insight-id (merge listing {price: new-price}))
    (ok true)
  )
)