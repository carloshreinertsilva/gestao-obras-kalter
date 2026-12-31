import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { bytesDoHex } from "./arquivoKaltinho";

describe("bytesDoHex", () => {
  it("converte o bytea do banco (\\x + hexadecimal)", () => {
    expect(Array.from(bytesDoHex("\\x504b0304ff00"))).toEqual([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]);
  });
  it("aceita sem o prefixo e vazio", () => {
    expect(Array.from(bytesDoHex("0a"))).toEqual([10]);
    expect(bytesDoHex("\\x").length).toBe(0);
  });
  it("recusa texto que não é hexadecimal", () => {
    expect(() => bytesDoHex("\\xzz")).toThrow();
    expect(() => bytesDoHex("\\xabc")).toThrow();
  });
});
