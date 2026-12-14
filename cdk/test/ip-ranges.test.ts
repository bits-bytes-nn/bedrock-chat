import { restrictsAddresses } from "../lib/utils/ip-ranges";

const ALL_V6 = [
  "0000:0000:0000:0000:0000:0000:0000:0000/1",
  "8000:0000:0000:0000:0000:0000:0000:0000/1",
];

describe("restrictsAddresses", () => {
  test("lists that cover every address restrict nothing", () => {
    expect(restrictsAddresses(["0.0.0.0/1", "128.0.0.0/1"], ALL_V6)).toBe(false);
    expect(restrictsAddresses(["0.0.0.0/0"], ["::/0"])).toBe(false);
    // Overlaps, order and case do not matter.
    expect(
      restrictsAddresses(["128.0.0.0/1", "0.0.0.0/0", "10.0.0.0/8"], ["8000::/1", "::/1"])
    ).toBe(false);
    expect(restrictsAddresses(["0.0.0.0/0"], ["::/1", "FFFF::/1"])).toBe(false);
  });

  test("no list at all is an error, not an open door", () => {
    expect(() => restrictsAddresses([], [])).toThrow(/One or more allowed IP ranges/);
    expect(() => restrictsAddresses([""], [" "])).toThrow(/One or more allowed IP ranges/);
  });

  test("a gap or a missing family restricts", () => {
    expect(restrictsAddresses(["0.0.0.0/1"], ALL_V6)).toBe(true);
    expect(restrictsAddresses(["0.0.0.0/0"], [])).toBe(true);
    expect(restrictsAddresses(["192.168.0.0/16"], ["::/0"])).toBe(true);
    expect(restrictsAddresses(["0.0.0.0/0"], ["2001:db8::/32"])).toBe(true);
  });

  test.each([
    "0.0.0.0/",
    "::/",
    "0.0.0.0/ 0",
    "0.0.0.0/0e0",
    "0.0.0.0",
    "256.0.0.0/8",
    "0.0.0.0/33",
    "zz::/0",
    "1::2::3/64",
    "12345::/16",
    "::/129",
    "fe80::1%eth0/64",
  ])("rejects %p", (range) => {
    const v6 = range.includes(":");
    expect(() =>
      restrictsAddresses(v6 ? ["0.0.0.0/0"] : [range], v6 ? [range] : ["::/0"])
    ).toThrow(/Invalid IP address range/);
  });
});
