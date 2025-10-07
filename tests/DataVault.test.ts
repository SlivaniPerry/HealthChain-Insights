// tests/data-vault.test.ts

import { describe, it, expect, beforeEach } from "vitest";
import { stringAsciiCV, uintCV, bufferCV } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_INVALID_HASH = 101;
const ERR_INVALID_ZKP_PROOF = 102;
const ERR_DATA_ALREADY_EXISTS = 103;
const ERR_USER_NOT_REGISTERED = 104;
const ERR_INVALID_TIMESTAMP = 105;
const ERR_INVALID_METADATA = 107;
const ERR_MAX_DATA_PER_USER = 108;
const ERR_INVALID_CATEGORY = 109;

interface User {
  registered: boolean;
  dataCount: number;
  registrationTime: number;
}

interface Commitment {
  hash: string;
  user: string;
  category: string;
  timestamp: number;
  expiry: number;
  metadata: string;
  revoked: boolean;
  zkpVerified: boolean;
}

type Result<T> = { ok: true; value: T } | { ok: false; value: number };

class DataVaultMock {
  state: {
    nextCommitmentId: number;
    maxDataPerUser: number;
    admin: string;
    users: Map<string, User>;
    commitments: Map<number, Commitment>;
    userCommitments: Map<string, number[]>;
  } = {
    nextCommitmentId: 0,
    maxDataPerUser: 50,
    admin: "ST1ADMIN",
    users: new Map(),
    commitments: new Map(),
    userCommitments: new Map(),
  };
  blockHeight: number = 0;

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      nextCommitmentId: 0,
      maxDataPerUser: 50,
      admin: "ST1ADMIN",
      users: new Map(),
      commitments: new Map(),
      userCommitments: new Map(),
    };
    this.blockHeight = 0;
  }

  registerUser(caller: string): Result<boolean> {
    if (this.state.users.has(caller)) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    this.state.users.set(caller, {
      registered: true,
      dataCount: 0,
      registrationTime: this.blockHeight,
    });
    return { ok: true, value: true };
  }

  storeCommitment(
    caller: string,
    hash: string,
    category: string,
    metadata: string,
    expiry: number,
    zkProof: Uint8Array
  ): Result<number> {
    const userData = this.state.users.get(caller);
    if (!userData?.registered) {
      return { ok: false, value: ERR_USER_NOT_REGISTERED };
    }
    if (hash.length <= 40 || hash.length > 64) {
      return { ok: false, value: ERR_INVALID_HASH };
    }
    if (!["vitals", "symptoms", "labs", "wearables"].includes(category)) {
      return { ok: false, value: ERR_INVALID_CATEGORY };
    }
    if (metadata.length > 100) {
      return { ok: false, value: ERR_INVALID_METADATA };
    }
    if (expiry <= this.blockHeight + 365) {
      return { ok: false, value: ERR_INVALID_TIMESTAMP };
    }
    if (zkProof.length <= 100) {
      return { ok: false, value: ERR_INVALID_ZKP_PROOF };
    }
    if (userData.dataCount >= this.state.maxDataPerUser) {
      return { ok: false, value: ERR_MAX_DATA_PER_USER };
    }
    const nextId = this.state.nextCommitmentId;
    if (this.state.commitments.has(nextId)) {
      return { ok: false, value: ERR_DATA_ALREADY_EXISTS };
    }
    this.state.commitments.set(nextId, {
      hash,
      user: caller,
      category,
      timestamp: this.blockHeight,
      expiry,
      metadata,
      revoked: false,
      zkpVerified: true,
    });
    if (!this.state.userCommitments.has(caller)) {
      this.state.userCommitments.set(caller, []);
    }
    this.state.userCommitments.get(caller)!.push(nextId);
    this.state.users.set(caller, {
      ...userData,
      dataCount: userData.dataCount + 1,
    });
    this.state.nextCommitmentId++;
    return { ok: true, value: nextId };
  }

  revokeCommitment(caller: string, id: number): Result<boolean> {
    const commitment = this.state.commitments.get(id);
    if (!commitment || commitment.user !== caller || commitment.revoked) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    this.state.commitments.set(id, { ...commitment, revoked: true });
    return { ok: true, value: true };
  }

  adminSetMaxData(caller: string, newMax: number): Result<boolean> {
    if (caller !== this.state.admin || newMax <= 0) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    this.state.maxDataPerUser = newMax;
    return { ok: true, value: true };
  }

  getUserDataCount(caller: string): Result<number> {
    const count = this.state.users.get(caller)?.dataCount ?? 0;
    return { ok: true, value: count };
  }

  isDataValid(id: number): boolean {
    const commitment = this.state.commitments.get(id);
    if (!commitment) return false;
    return (
      !commitment.revoked &&
      commitment.timestamp <= this.blockHeight &&
      commitment.expiry > this.blockHeight &&
      commitment.zkpVerified
    );
  }

  getCommitment(id: number): Commitment | null {
    return this.state.commitments.get(id) ?? null;
  }
}

describe("DataVault", () => {
  let contract: DataVaultMock;

  beforeEach(() => {
    contract = new DataVaultMock();
    contract.reset();
  });

  it("registers a user successfully", () => {
    const result = contract.registerUser("ST1USER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const user = contract.state.users.get("ST1USER");
    expect(user?.registered).toBe(true);
    expect(user?.dataCount).toBe(0);
    expect(user?.registrationTime).toBe(0);
  });

  it("rejects duplicate user registration", () => {
    contract.registerUser("ST1USER");
    const result = contract.registerUser("ST1USER");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("stores a commitment successfully", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "heart-rate-data",
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(0);
    const commitment = contract.getCommitment(0);
    expect(commitment?.hash).toBe("1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc");
    expect(commitment?.category).toBe("vitals");
    expect(commitment?.zkpVerified).toBe(true);
    expect(contract.getUserDataCount("ST1USER").value).toBe(1);
  });

  it("rejects storing without registration", () => {
    const zkProof = new Uint8Array(101).fill(1);
    const result = contract.storeCommitment(
      "ST1UNREG",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_USER_NOT_REGISTERED);
  });

  it("rejects invalid hash length", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef12345678",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_HASH);
  });

  it("rejects invalid category", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "invalid",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_CATEGORY);
  });

  it("rejects long metadata", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    const longMeta = "a".repeat(101);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      longMeta,
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_METADATA);
  });

  it("rejects short expiry", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 365,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_TIMESTAMP);
  });

  it("rejects short ZKP proof", () => {
    contract.registerUser("ST1USER");
    const shortProof = new Uint8Array(100);
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      shortProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_ZKP_PROOF);
  });

  it("rejects max data per user", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    for (let i = 0; i < 50; i++) {
      contract.storeCommitment(
        "ST1USER",
        `1234567890abcdef1234567890abcdef1234567890abcdef1234567890${i.toString().padStart(3, "0")}`,
        "vitals",
        "data",
        contract.blockHeight + 366,
        zkProof
      );
    }
    const result = contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_MAX_DATA_PER_USER);
  });

  it("revokes a commitment successfully", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    const result = contract.revokeCommitment("ST1USER", 0);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const commitment = contract.getCommitment(0);
    expect(commitment?.revoked).toBe(true);
  });

  it("rejects revoke by non-owner", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    const result = contract.revokeCommitment("ST2OTHER", 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("admin sets max data successfully", () => {
    const result = contract.adminSetMaxData("ST1ADMIN", 100);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.maxDataPerUser).toBe(100);
  });

  it("rejects admin set by non-admin", () => {
    const result = contract.adminSetMaxData("ST2FAKE", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("returns correct user data count", () => {
    contract.registerUser("ST1USER");
    const zkProof = new Uint8Array(101).fill(1);
    contract.storeCommitment(
      "ST1USER",
      "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc",
      "vitals",
      "data",
      contract.blockHeight + 366,
      zkProof
    );
    const result = contract.getUserDataCount("ST1USER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);
  });
});