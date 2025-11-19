import { describe, it, expect, beforeEach } from "vitest";
import { stringUtf8CV, asciiCV, uintCV, someCV, noneCV, principalCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INSIGHT_NOT_FOUND = 101;
const ERR_ALREADY_LISTED = 102;
const ERR_NOT_LISTED = 103;
const ERR_INSUFFICIENT_PAYMENT = 104;
const ERR_INVALID_PRICE = 105;
const ERR_INVALID_FEE = 106;
const ERR_TRANSFER_FAILED = 107;

interface Listing {
  price: bigint;
  seller: string;
  algorithmId: bigint;
  royaltyRecipient: string | null;
  royaltyBasisPoints: bigint;
}

interface InsightMetadata {
  title: string;
  description: string;
  dataHash: string;
  createdAt: bigint;
  creator: string;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class InsightMarketMock {
  state: {
    lastInsightId: bigint;
    platformFeeBasisPoints: bigint;
    feeTo: string | null;
    listings: Map<bigint, Listing>;
    insightMetadata: Map<bigint, InsightMetadata>;
    nftOwners: Map<bigint, string>;
  } = {
    lastInsightId: 0n,
    platformFeeBasisPoints: 500n,
    feeTo: null,
    listings: new Map(),
    insightMetadata: new Map(),
    nftOwners: new Map(),
  };
  blockHeight: bigint = 0n;
  caller: string = "ST1TEST";
  stxBalances: Map<string, bigint> = new Map([
    ["ST1TEST", 100000000n],
    ["ST2BUYER", 100000000n],
    ["ST3ROYALTY", 0n],
    ["ST4FEE", 0n],
  ]);
  stxTransfers: Array<{ amount: bigint; from: string; to: string }> = [];
  events: Array<{ event: string; data: any }> = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      lastInsightId: 0n,
      platformFeeBasisPoints: 500n,
      feeTo: this.caller,
      listings: new Map(),
      insightMetadata: new Map(),
      nftOwners: new Map(),
    };
    this.blockHeight = 0n;
    this.caller = "ST1TEST";
    this.stxBalances = new Map([
      ["ST1TEST", 100000000n],
      ["ST2BUYER", 100000000n],
      ["ST3ROYALTY", 0n],
      ["ST4FEE", 0n],
    ]);
    this.stxTransfers = [];
    this.events = [];
  }

  getLastInsightId(): Result<bigint> {
    return { ok: true, value: this.state.lastInsightId };
  }

  getListing(insightId: bigint): Listing | null {
    return this.state.listings.get(insightId) || null;
  }

  getInsightMetadata(insightId: bigint): InsightMetadata | null {
    return this.state.insightMetadata.get(insightId) || null;
  }

  getNftOwner(insightId: bigint): string | null {
    return this.state.nftOwners.get(insightId) || null;
  }

  mintInsight(
    title: string,
    description: string,
    dataHash: string,
    algorithmId: bigint
  ): Result<bigint> {
    const insightId = this.state.lastInsightId + 1n;
    this.state.nftOwners.set(insightId, this.caller);
    this.state.insightMetadata.set(insightId, {
      title,
      description,
      dataHash,
      createdAt: this.blockHeight,
      creator: this.caller,
    });
    this.state.lastInsightId = insightId;
    this.events.push({ event: "insight-minted", data: { id: insightId, creator: this.caller } });
    return { ok: true, value: insightId };
  }

  listInsight(
    insightId: bigint,
    price: bigint,
    royaltyRecipient: string | null,
    royaltyBp: bigint
  ): Result<boolean> {
    const owner = this.state.nftOwners.get(insightId);
    if (!owner) return { ok: false, value: ERR_INSIGHT_NOT_FOUND };
    if (owner !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (price <= 0n) return { ok: false, value: ERR_INVALID_PRICE };
    if (this.state.listings.has(insightId)) return { ok: false, value: ERR_ALREADY_LISTED };
    if (royaltyBp > 1000n) return { ok: false, value: ERR_INVALID_FEE };
    this.state.listings.set(insightId, {
      price,
      seller: this.caller,
      algorithmId: 0n,
      royaltyRecipient,
      royaltyBasisPoints: royaltyBp,
    });
    return { ok: true, value: true };
  }

  unlistInsight(insightId: bigint): Result<boolean> {
    const listing = this.state.listings.get(insightId);
    if (!listing) return { ok: false, value: ERR_NOT_LISTED };
    if (listing.seller !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.listings.delete(insightId);
    return { ok: true, value: true };
  }

  buyInsight(insightId: bigint): Result<boolean> {
    const listing = this.state.listings.get(insightId);
    if (!listing) return { ok: false, value: ERR_NOT_LISTED };
    const price = listing.price;
    const buyerBalance = this.stxBalances.get(this.caller) || 0n;
    if (buyerBalance < price) return { ok: false, value: ERR_INSUFFICIENT_PAYMENT };
    const platformFee = (price * this.state.platformFeeBasisPoints) / 10000n;
    const royaltyAmount = (price * listing.royaltyBasisPoints) / 10000n;
    const sellerAmount = price - platformFee - royaltyAmount;
    const feeTo = this.state.feeTo;
    if (!feeTo) return { ok: false, value: ERR_NOT_AUTHORIZED };

    this.stxTransfers.push({ amount: platformFee, from: this.caller, to: feeTo });
    this.stxBalances.set(this.caller, buyerBalance - platformFee);
    this.stxBalances.set(feeTo, (this.stxBalances.get(feeTo) || 0n) + platformFee);

    if (listing.royaltyRecipient) {
      this.stxTransfers.push({ amount: royaltyAmount, from: this.caller, to: listing.royaltyRecipient });
      this.stxBalances.set(this.caller, (this.stxBalances.get(this.caller) || 0n) - royaltyAmount);
      this.stxBalances.set(listing.royaltyRecipient, (this.stxBalances.get(listing.royaltyRecipient) || 0n) + royaltyAmount);
    }

    this.stxTransfers.push({ amount: sellerAmount, from: this.caller, to: listing.seller });
    this.stxBalances.set(this.caller, (this.stxBalances.get(this.caller) || 0n) - sellerAmount);
    this.stxBalances.set(listing.seller, (this.stxBalances.get(listing.seller) || 0n) + sellerAmount);

    this.state.nftOwners.set(insightId, this.caller);
    this.state.listings.delete(insightId);
    this.events.push({ event: "insight-sold", data: { id: insightId, buyer: this.caller, price } });
    return { ok: true, value: true };
  }

  updatePlatformFee(newFeeBp: bigint): Result<boolean> {
    if (this.caller !== this.state.feeTo) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newFeeBp > 1000n) return { ok: false, value: ERR_INVALID_FEE };
    this.state.platformFeeBasisPoints = newFeeBp;
    return { ok: true, value: true };
  }

  updateFeeRecipient(newRecipient: string): Result<boolean> {
    if (this.caller !== this.state.feeTo) return { ok: false, value: ERR_NOT_AUTHORIZED };
    this.state.feeTo = newRecipient;
    return { ok: true, value: true };
  }

  updateListingPrice(insightId: bigint, newPrice: bigint): Result<boolean> {
    const listing = this.state.listings.get(insightId);
    if (!listing) return { ok: false, value: ERR_NOT_LISTED };
    if (listing.seller !== this.caller) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (newPrice <= 0n) return { ok: false, value: ERR_INVALID_PRICE };
    this.state.listings.set(insightId, { ...listing, price: newPrice });
    return { ok: true, value: true };
  }
}

describe("InsightMarketMock", () => {
  let contract: InsightMarketMock;

  beforeEach(() => {
    contract = new InsightMarketMock();
    contract.reset();
  });

  it("mints an insight successfully", () => {
    const result = contract.mintInsight(
      "Diabetes Risk Heatmap",
      "Aggregate risk map",
      "ipfs://Qm...hash",
      1n
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1n);

    const metadata = contract.getInsightMetadata(1n);
    expect(metadata?.title).toBe("Diabetes Risk Heatmap");
    expect(metadata?.description).toBe("Aggregate risk map");
    expect(metadata?.dataHash).toBe("ipfs://Qm...hash");
    expect(metadata?.creator).toBe("ST1TEST");

    const owner = contract.getNftOwner(1n);
    expect(owner).toBe("ST1TEST");

    expect(contract.events).toEqual([
      { event: "insight-minted", data: { id: 1n, creator: "ST1TEST" } },
    ]);
  });

  it("lists an insight successfully", () => {
    contract.mintInsight("Test Insight", "desc", "hash", 0n);
    const result = contract.listInsight(1n, 50000000n, "ST3ROYALTY", 1000n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const listing = contract.getListing(1n);
    expect(listing?.price).toBe(50000000n);
    expect(listing?.seller).toBe("ST1TEST");
    expect(listing?.royaltyRecipient).toBe("ST3ROYALTY");
    expect(listing?.royaltyBasisPoints).toBe(1000n);
  });

  it("rejects listing if not owner", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.caller = "ST2BUYER";
    const result = contract.listInsight(1n, 1000000n, null, 0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects listing with invalid price", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    const result = contract.listInsight(1n, 0n, null, 0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_PRICE);
  });

  it("rejects listing if already listed", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 1000000n, null, 0n);
    const result = contract.listInsight(1n, 2000000n, null, 0n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_ALREADY_LISTED);
  });

  it("buys an insight successfully with fees", () => {
    contract.state.feeTo = "ST4FEE";
    contract.mintInsight("Outbreak Alert", "Model", "ipfs://QmOut", 3n);
    contract.listInsight(1n, 100000000n, "ST3ROYALTY", 750n);
    contract.state.platformFeeBasisPoints = 250n;
    contract.caller = "ST2BUYER";
    const result = contract.buyInsight(1n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);

    const owner = contract.getNftOwner(1n);
    expect(owner).toBe("ST2BUYER");

    expect(contract.getListing(1n)).toBeNull();

    expect(contract.stxTransfers).toEqual([
      { amount: 2500000n, from: "ST2BUYER", to: "ST4FEE" },
      { amount: 7500000n, from: "ST2BUYER", to: "ST3ROYALTY" },
      { amount: 90000000n, from: "ST2BUYER", to: "ST1TEST" },
    ]);

    expect(contract.stxBalances.get("ST4FEE")).toBe(2500000n);
    expect(contract.stxBalances.get("ST3ROYALTY")).toBe(7500000n);
    expect(contract.stxBalances.get("ST1TEST")).toBe(190000000n);
    expect(contract.stxBalances.get("ST2BUYER")).toBe(0n);

    expect(contract.events[1]).toEqual({
      event: "insight-sold",
      data: { id: 1n, buyer: "ST2BUYER", price: 100000000n },
    });
  });

  it("rejects buy if not listed", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.caller = "ST2BUYER";
    const result = contract.buyInsight(1n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_LISTED);
  });

  it("rejects buy if insufficient balance", () => {
    contract.state.feeTo = "ST4FEE";
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 200000000n, null, 0n);
    contract.caller = "ST2BUYER";
    const result = contract.buyInsight(1n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INSUFFICIENT_PAYMENT);
  });

  it("unlists an insight successfully", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 1000000n, null, 0n);
    const result = contract.unlistInsight(1n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getListing(1n)).toBeNull();
  });

  it("rejects unlist if not seller", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 1000000n, null, 0n);
    contract.caller = "ST2BUYER";
    const result = contract.unlistInsight(1n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("updates platform fee successfully", () => {
    contract.state.feeTo = "ST1TEST";
    const result = contract.updatePlatformFee(1000n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.platformFeeBasisPoints).toBe(1000n);
  });

  it("rejects update platform fee if not authorized", () => {
    contract.state.feeTo = "ST4FEE";
    const result = contract.updatePlatformFee(1000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("updates fee recipient successfully", () => {
    contract.state.feeTo = "ST1TEST";
    const result = contract.updateFeeRecipient("ST4FEE");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.feeTo).toBe("ST4FEE");
  });

  it("updates listing price successfully", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 1000000n, null, 0n);
    const result = contract.updateListingPrice(1n, 2000000n);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const listing = contract.getListing(1n);
    expect(listing?.price).toBe(2000000n);
  });

  it("rejects update listing price if not seller", () => {
    contract.mintInsight("Test", "desc", "hash", 0n);
    contract.listInsight(1n, 1000000n, null, 0n);
    contract.caller = "ST2BUYER";
    const result = contract.updateListingPrice(1n, 2000000n);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });
});